import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ThreadId,
  type ClientSettings,
  type DesktopPreviewBridge,
  type PreviewSessionSnapshot,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../test/render";

const mocks = vi.hoisted(() => ({
  getClientSettings: vi.fn<() => Promise<ClientSettings | null>>(),
  setClientSettings: vi.fn<(settings: ClientSettings) => Promise<void>>(),
  createTab: vi.fn<DesktopPreviewBridge["createTab"]>(),
  closeTab: vi.fn<DesktopPreviewBridge["closeTab"]>(),
  registerWebview: vi.fn<DesktopPreviewBridge["registerWebview"]>(),
  getPreviewConfig: vi.fn<DesktopPreviewBridge["getPreviewConfig"]>(),
}));

vi.mock(import("~/env"), async (original) => ({ ...(await original()), isElectron: true }));

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));

vi.mock(import("~/localApi"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    ensureLocalApi: () => ({ ...actual.ensureLocalApi(), persistence: mocks as never }),
  };
});

// The Electron desktop bridge; a browser has none.
vi.mock(import("~/components/preview/previewBridge"), async (original) => ({
  ...(await original()),
  previewBridge: {
    createTab: mocks.createTab,
    closeTab: mocks.closeTab,
    registerWebview: mocks.registerWebview,
    getPreviewConfig: mocks.getPreviewConfig,
    onStateChange: () => () => {},
  } as never,
}));

vi.mock(import("~/components/preview/usePreviewBridge"), async (original) => ({
  ...(await original()),
  usePreviewBridge: () => undefined,
}));

import {
  __resetClientSettingsPersistenceForTests,
  ensureClientSettingsHydrated,
  persistClientSettingsUpdate,
} from "~/hooks/useSettings";
import {
  applyPreviewServerEvent,
  reconcilePreviewServerSessions,
  resetPreviewStateForTests,
} from "~/previewStateStore";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { acquireBrowserSurface } from "./browserSurfaceStore";
import { ElectronBrowserHost } from "./ElectronBrowserHost";

const threadRef = scopeThreadRef(
  EnvironmentId.make("host-webview-order"),
  ThreadId.make("thread-webview-order"),
);

const snapshot = (tabId: string, updatedAt: string): PreviewSessionSnapshot => ({
  threadId: threadRef.threadId,
  tabId,
  navStatus: { _tag: "Success", url: `https://example.com/${tabId}`, title: tabId },
  canGoBack: false,
  canGoForward: false,
  updatedAt,
});

function setup(): Disposable {
  __resetClientSettingsPersistenceForTests();
  mocks.getClientSettings.mockReset().mockResolvedValue(DEFAULT_CLIENT_SETTINGS);
  mocks.setClientSettings.mockReset().mockResolvedValue(undefined);
  mocks.createTab.mockReset().mockResolvedValue(undefined);
  mocks.closeTab.mockReset().mockResolvedValue(undefined);
  mocks.registerWebview.mockReset().mockResolvedValue(undefined);
  mocks.getPreviewConfig.mockReset().mockResolvedValue({
    partition: "persist:t3-preview-default",
    webPreferences: "contextIsolation=yes",
    preloadUrl: null,
  });
  return {
    [Symbol.dispose]() {
      resetPreviewStateForTests();
      __resetClientSettingsPersistenceForTests();
    },
  };
}

async function renderHost() {
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(
    await render(
      <AppAtomRegistryProvider>
        <ElectronBrowserHost />
      </AppAtomRegistryProvider>,
    ),
  );
  // Unmounting releases each tab on a close timer; run it now so it never fires in a later test.
  stack.defer(async () => {
    using _timers = fakeTimers();
    await screen.unmount();
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(() => ensureClientSettingsHydrated());
  const environment = stack.move();
  return { container: screen.container, [Symbol.asyncDispose]: () => environment.disposeAsync() };
}

describe("ElectronBrowserHost", () => {
  it("releases only idle guests after ten minutes and restores them without closing tabs", async () => {
    using _state = setup();
    const time = "2026-01-01T00:00:01.000Z";
    const sessions = ["visible", "edited", "playing", "idle", "requested"].map((id) =>
      snapshot(id, time),
    );
    reconcilePreviewServerSessions(threadRef, { sessions, serverEpoch: "server-a", revision: 1 });
    using _timers = fakeTimers();
    await using screen = await renderHost();
    const guest = (id: string) =>
      screen.container.querySelector(`webview[data-preview-server-tab="${id}"]`);
    const visible = acquireBrowserSurface(guest("visible")!.getAttribute("data-preview-tab")!);
    const hidden = acquireBrowserSurface(guest("idle")!.getAttribute("data-preview-tab")!);
    const rect = { x: 0, y: 0, width: 800, height: 600 };
    try {
      await act(async () => {
        visible.present(rect, true);
        guest("edited")!.dispatchEvent(
          Object.assign(new Event("ipc-message"), { channel: "preview:edited" }),
        );
        guest("playing")!.dispatchEvent(new Event("media-started-playing"));
      });
      await act(() => vi.advanceTimersByTimeAsync(599_999));
      expect(guest("idle")).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(guest("idle")).toBeNull();
      expect(guest("requested")).toBeNull();
      for (const id of ["visible", "edited", "playing"]) expect(guest(id)).not.toBeNull();
      expect(mocks.closeTab).not.toHaveBeenCalled();
      await act(async () => {
        hidden.present(rect, true);
        applyPreviewServerEvent(threadRef, {
          type: "resized",
          threadId: threadRef.threadId,
          tabId: "requested",
          createdAt: time,
          snapshot: snapshot("requested", time),
          serverEpoch: "server-a",
          revision: 2,
        });
      });
      expect(guest("idle")?.getAttribute("src")).toBe("https://example.com/idle");
      expect(guest("idle")?.getAttribute("partition")).toBe("persist:t3-preview-default");
      expect(guest("requested")).not.toBeNull();
      expect(mocks.createTab).toHaveBeenCalledTimes(5);
      await act(async () => {
        guest("playing")!.dispatchEvent(new Event("media-paused"));
        hidden.present(rect, false);
      });
      await act(() => vi.advanceTimersByTimeAsync(600_000));
      expect(guest("playing")).toBeNull();
      expect(guest("idle")).toBeNull();
      expect(guest("visible")).not.toBeNull();
    } finally {
      visible.release();
      hidden.release();
    }
  });

  it("never moves a tab's webview when the server reorders tabs by last update", async () => {
    using _state = setup();
    reconcilePreviewServerSessions(threadRef, {
      sessions: [
        snapshot("tab_7", "2026-01-01T00:00:01.000Z"),
        snapshot("tab_8", "2026-01-01T00:00:02.000Z"),
      ],
      serverEpoch: "server-a",
      revision: 1,
    });
    await using screen = await renderHost();

    const host = screen.container.querySelector("[data-electron-browser-host]")!;
    const webviews = () => [...host.querySelectorAll("webview")];
    const before = webviews();
    expect(before.map((node) => node.getAttribute("data-preview-server-tab")).toSorted()).toEqual([
      "tab_7",
      "tab_8",
    ]);

    // Electron destroys a webview's guest when its element leaves the DOM, so a reorder that
    // detaches and re-inserts the element blanks the tab.
    const detached: Node[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) detached.push(...record.removedNodes);
    });
    observer.observe(host, { childList: true, subtree: true });

    await act(async () => {
      reconcilePreviewServerSessions(threadRef, {
        sessions: [
          snapshot("tab_8", "2026-01-01T00:00:02.000Z"),
          snapshot("tab_7", "2026-01-01T00:00:03.000Z"),
        ],
        serverEpoch: "server-a",
        revision: 2,
      });
    });
    observer.takeRecords().forEach((record) => detached.push(...record.removedNodes));
    observer.disconnect();

    expect(detached).toEqual([]);
    const after = webviews();
    expect(after).toHaveLength(2);
    expect(after.every((node, index) => node.isSameNode(before[index]!))).toBe(true);
  });
  it("applies the browser appearance to live local tabs without replacing the guest", async () => {
    using _state = setup();
    const setColorScheme = vi.fn(async () => {});
    using stack = new DisposableStack();
    vi.stubGlobal("desktopBridge", { getWindowZoomFactor: () => 1, preview: { setColorScheme } });
    stack.defer(() => vi.unstubAllGlobals());
    reconcilePreviewServerSessions(threadRef, {
      sessions: [snapshot("tab_test", "2026-01-01T00:00:01.000Z")],
      serverEpoch: "server-a",
      revision: 1,
    });
    await using screen = await renderHost();
    const guest = screen.container.querySelector("webview");
    expect(guest).not.toBeNull();
    for (const scheme of ["light", "dark", "system"] as const) {
      await act(async () => {
        await persistClientSettingsUpdate(
          (current) => ({ ...current, browserDefaultAppearance: scheme }),
          async () => {},
        );
      });
      await vi.waitFor(() =>
        expect(setColorScheme).toHaveBeenLastCalledWith(expect.any(String), scheme),
      );
      expect(screen.container.querySelector("webview")).toBe(guest);
    }
    expect(mocks.createTab).toHaveBeenCalledTimes(1);
  });
});
