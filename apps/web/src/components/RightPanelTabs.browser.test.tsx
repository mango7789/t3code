import "~/index.css";

import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import type { RightPanelSurface } from "~/rightPanelStore";
import { act, render, stubGlobal } from "../../test/render";
import { RightPanelTabs, type RightPanelTabsProps } from "./RightPanelTabs";
import { subscribePreviewAction } from "./preview/previewActionBus";

const navigateHistory = vi.hoisted(() => vi.fn());
const showContextMenu = vi.hoisted(() => vi.fn());
vi.mock("../navigationHistory", () => ({ canNavigateHistory: () => true, navigateHistory }));
vi.mock(import("../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: () => ({ contextMenu: { show: showContextMenu } }) as never,
}));

const SIDE_CHAT_TITLE = "مراجعة صفحة الإعدادات قبل إطلاق النسخة الجديدة (v2)";
vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadShell: ((ref: { readonly threadId: string } | null) =>
    ref?.threadId === "side-chat-1"
      ? { title: SIDE_CHAT_TITLE, lineage: { sideChat: true }, runtime: null }
      : null) as never,
}));

const BROWSER_SURFACE: RightPanelSurface = {
  id: "browser:tab-1",
  kind: "preview",
  resourceId: "tab-1",
};
const DIFF_SURFACE: RightPanelSurface = { id: "diff", kind: "diff" };
const FILE_SURFACE: RightPanelSurface = {
  id: "file:src/main.ts",
  kind: "file",
  relativePath: "src/main.ts",
  revealLine: null,
  revealRequestId: 1,
};

function panel(
  activeSurface: RightPanelSurface,
  surfaces: RightPanelSurface[] = [BROWSER_SURFACE, DIFF_SURFACE],
  overrides: Partial<RightPanelTabsProps> = {},
) {
  const noop = () => {};
  const props: RightPanelTabsProps = {
    mode: "inline",
    keybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: true,
      isWeb: true,
      isDesktop: false,
    }),
    surfaces,
    environmentId: EnvironmentId.make("environment-local"),
    activeSurfaceId: activeSurface.id,
    pendingSurfaceIds: new Set(),
    previewSessions: {},
    desktopByTabId: {},
    terminalLabelsById: new Map(),
    onActivate: noop,
    onCloseSurface: noop,
    onCloseSelectedSurfaces: noop,
    onCloseOtherSurfaces: noop,
    onCloseSurfacesToRight: noop,
    onCloseAllSurfaces: noop,
    onCopyFilePath: noop,
    onAddBrowser: noop,
    onAddBrowserInProfile: noop,
    onAddDiff: noop,
    onAddFiles: noop,
    onAddPullRequest: noop,
    onAddPullRequests: noop,
    browserAvailable: true,
    diffAvailable: true,
    filesAvailable: true,
    pullRequestAvailable: true,
    pullRequestsAvailable: true,
    children: (
      <div data-testid="surface-content">
        {/* Stands in for ServerBrowserSurface, whose page canvas handles thumb buttons itself. */}
        <canvas data-testid="page-canvas" onMouseUp={(event) => event.preventDefault()} />
        <InputGroup>
          <InputGroupInput aria-label="Address" />
          <InputGroupAddon data-testid="address-addon" align="inline-end" />
        </InputGroup>
      </div>
    ),
  };
  return <RightPanelTabs {...props} {...overrides} />;
}

// Chromium focuses on an uncancelled mousedown and runs history back/forward on an
// uncancelled button 3/4 mouseup.
function releaseThumbButton(
  target: Element,
  button: 3 | 4,
): { focusMoved: boolean; routerMoved: boolean } {
  const focused = document.activeElement;
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button });
  const up = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button });
  target.dispatchEvent(down);
  target.dispatchEvent(up);
  return {
    focusMoved: !down.defaultPrevented || document.activeElement !== focused,
    routerMoved: !up.defaultPrevented,
  };
}

const STAYS_PUT = { focusMoved: false, routerMoved: false };

describe("right panel thumb buttons", () => {
  it("go back and forward in the active browser tab instead of the app router", async () => {
    const actions: string[] = [];
    using _subscription = { [Symbol.dispose]: subscribePreviewAction((a) => actions.push(a)) };
    await using screen = await render(panel(BROWSER_SURFACE));
    const tabStrip = screen.container.querySelector("[data-right-panel-tabbar]")!;
    const content = screen.getByTestId("surface-content").element();

    expect(releaseThumbButton(tabStrip, 3)).toEqual(STAYS_PUT);
    expect(releaseThumbButton(content, 4)).toEqual(STAYS_PUT);
    // The address addon focuses its input on press; a thumb press must leave focus alone.
    expect(releaseThumbButton(screen.getByTestId("address-addon").element(), 3)).toEqual(STAYS_PUT);
    expect(actions).toEqual(["back", "forward", "back"]);

    // The page canvas already went back in the tab; the panel must not go back a second time.
    releaseThumbButton(screen.getByTestId("page-canvas").element(), 3);
    expect(actions).toEqual(["back", "forward", "back"]);
  });
});

async function pressModT() {
  const event = new KeyboardEvent("keydown", {
    key: "t",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => {
    document.body.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

describe("add surface launcher", () => {
  it("opens a browser tab directly from the browser group and keeps the launcher available", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const onAddBrowser = vi.fn();
    await using screen = await render(
      panel(BROWSER_SURFACE, undefined, {
        keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
        onAddBrowser,
        previewSessions: {
          "tab-1": {
            threadId: "thread-1",
            tabId: "tab-1",
            navStatus: {
              _tag: "Loading",
              url: "https://example.com/",
              title: "A long tab name ".repeat(6),
            },
            canGoBack: false,
            canGoForward: false,
            updatedAt: "2026-01-01T00:00:00.000Z",
            runtime: "server",
            reveal: false,
          },
        },
      }),
    );
    const add = screen.getByRole("button", { name: "Open browser", exact: true });
    const tab = screen.container.querySelector("[data-active-tab=true]")!;
    expect(tab.closest("[data-panel-tab-row]")).toBe(add.element().closest("[data-panel-tab-row]"));
    expect(tab.closest("[data-right-panel-tabbar]")).toBeNull();
    expect(
      add.element().getBoundingClientRect().left - tab.getBoundingClientRect().right,
    ).toBeLessThanOrEqual(6);
    await userEvent.click(add);
    expect(await pressModT()).toBe(true);
    expect(onAddBrowser).toHaveBeenCalledTimes(2);
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tab actions" }).query()).toBeNull();
    await userEvent.click(add, { button: "right" });
    await expect.element(page.getByRole("menuitem", { name: /A long tab name/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");
  });

  it("keeps menu focus and surface shortcuts working when Mod+T is pressed again while the Add menu is open", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const onAddFiles = vi.fn();
    await using _screen = await render(
      <RightPanelTabs
        {...(panel(DIFF_SURFACE).props as RightPanelTabsProps)}
        open
        surfaces={[]}
        activeSurfaceId={null}
        keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
        onAddFiles={onAddFiles}
      >
        {null}
      </RightPanelTabs>,
    );

    expect(await pressModT()).toBe(true);
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    expect(await pressModT()).toBe(true);
    await expect.element(menu).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    await userEvent.keyboard("f");
    await vi.waitFor(() => {
      expect(onAddFiles).toHaveBeenCalledTimes(1);
    });
    await expect.element(menu).not.toBeInTheDocument();
  });
});

it("opens the clicked background browser tab in Chrome without activating it", async () => {
  const openInChrome = vi.fn(async () => true);
  using _bridge = stubGlobal("desktopBridge", { openInChrome, onMenuAction: () => () => {} });
  const onActivate = vi.fn();
  const other: RightPanelSurface = { id: "browser:tab-2", kind: "preview", resourceId: "tab-2" };
  const url = "https://example.com/path?foo=1&bar=2#section";
  const snapshot = {
    threadId: "thread-1",
    tabId: "tab-1",
    navStatus: { _tag: "Loading", url, title: "Other page" },
    canGoBack: false,
    canGoForward: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    runtime: "server",
    reveal: false,
  } as const;
  await using screen = await render(
    panel(other, [BROWSER_SURFACE, other], {
      onActivate,
      previewSessions: {
        "tab-1": snapshot,
        "tab-2": {
          ...snapshot,
          tabId: "tab-2",
          navStatus: { _tag: "Loading", url: "https://example.org/", title: "Active page" },
        },
      },
    }),
  );
  showContextMenu.mockResolvedValueOnce("open-in-chrome");
  await userEvent.click(screen.getByText("Other page"), { button: "right" });
  expect(openInChrome).toHaveBeenCalledExactlyOnceWith(url);
  expect(onActivate).not.toHaveBeenCalled();
});

describe("preview file tab context menu", () => {
  it("offers Keep open on preview file tabs and omits it on kept file tabs", async () => {
    showContextMenu.mockReset();
    const previewFile: RightPanelSurface = {
      id: "file:src/preview.ts",
      kind: "file",
      relativePath: "src/preview.ts",
      revealLine: null,
      revealRequestId: 1,
      tabMode: "preview",
    };
    const keptFile: RightPanelSurface = {
      id: "file:src/kept.ts",
      kind: "file",
      relativePath: "src/kept.ts",
      revealLine: null,
      revealRequestId: 2,
    };
    const onKeepFile = vi.fn();
    await using screen = await render(
      <RightPanelTabs
        {...(panel(previewFile).props as RightPanelTabsProps)}
        surfaces={[previewFile, keptFile]}
        activeSurfaceId={previewFile.id}
        onKeepFile={onKeepFile}
      >
        {null}
      </RightPanelTabs>,
    );

    showContextMenu.mockResolvedValueOnce("keep-open");
    await act(async () => {
      screen
        .getByRole("button", { name: "preview.ts" })
        .element()
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => {
      expect(onKeepFile).toHaveBeenCalledWith("src/preview.ts");
    });
    const previewItems = showContextMenu.mock.calls[0]?.[0] as Array<{ id: string; label: string }>;
    expect(previewItems).toContainEqual({ id: "keep-open", label: "Keep open" });

    showContextMenu.mockResolvedValueOnce(null);
    await act(async () => {
      screen
        .getByRole("button", { name: "kept.ts" })
        .element()
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => {
      expect(showContextMenu).toHaveBeenCalledTimes(2);
    });
    const keptItems = showContextMenu.mock.calls[1]?.[0] as Array<{ id: string; label: string }>;
    expect(keptItems.some((item) => item.id === "keep-open")).toBe(false);
  });
});

describe("side chat tab", () => {
  it("lays a right-to-left title out right to left in its tooltip", async () => {
    const sideChat: RightPanelSurface = {
      id: "thread:side-chat-1",
      kind: "thread",
      threadId: ThreadId.make("side-chat-1"),
    };
    await using screen = await render(panel(sideChat, [sideChat, DIFF_SURFACE]));
    await screen.getByText(SIDE_CHAT_TITLE, { exact: true }).hover();
    await vi.waitFor(() => {
      expect(page.getByText(SIDE_CHAT_TITLE, { exact: true }).all()).toHaveLength(2);
    });
    const tooltipTitle = page.getByText(SIDE_CHAT_TITLE, { exact: true }).last();
    await expect.element(tooltipTitle).toBeVisible();
    expect(tooltipTitle.element().closest("button")).toBeNull();
    expect(tooltipTitle.element().getAttribute("dir")).toBe("rtl");
  });
});

// regression: #19079
it("switches groups without including hidden tabs in bulk close", async () => {
  const onActivate = vi.fn();
  const onCloseSelectedSurfaces = vi.fn();
  await using screen = await render(
    panel(FILE_SURFACE, [BROWSER_SURFACE, FILE_SURFACE, DIFF_SURFACE], {
      onActivate,
      onCloseSelectedSurfaces,
    }),
  );
  const tabs = screen.container.querySelectorAll("[data-active-tab]");
  expect(tabs).toHaveLength(1);
  expect(screen.container.querySelector('[data-panel-groups] [aria-label="Diff"]')).toBeTruthy();
  expect(screen.container.querySelector('[aria-label="Close Diff"]')).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Diff", exact: true }));
  expect(onActivate).toHaveBeenCalledWith(DIFF_SURFACE);
  await userEvent.click(screen.getByRole("button", { name: "Browser", exact: true }));
  expect(onActivate).toHaveBeenCalledWith(BROWSER_SURFACE);
  showContextMenu.mockResolvedValueOnce("close-all");
  await act(async () => {
    screen
      .getByRole("button", { name: "main.ts", exact: true })
      .element()
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(() => expect(onCloseSelectedSurfaces).toHaveBeenCalledWith([FILE_SURFACE]));
});

it("shrinks tabs before scrolling and updates overflow at a fixed panel width", async () => {
  const files = Array.from({ length: 12 }, (_, i): RightPanelSurface => ({
    ...FILE_SURFACE,
    id: `file:SourceFilePreview${i}.ts`,
    relativePath: `SourceFilePreview${i}.ts`,
  }));
  const view = (count: number) => (
    <div style={{ width: 640 }}>
      {panel(files[0]!, [DIFF_SURFACE, ...files.slice(0, count)], { mode: "sheet" })}
    </div>
  );
  await using screen = await render(view(3));
  const viewport = screen.container.querySelector(
    "[data-right-panel-tab-list] [data-slot=scroll-area-viewport]",
  )!;
  const arrows = () => screen.container.querySelector('[aria-label="Scroll panel tabs"]');
  expect(arrows()).toBeNull();
  expect(viewport.scrollWidth).toBe(viewport.clientWidth);
  await screen.rerender(view(12));
  await vi.waitFor(() => expect(arrows()).toBeTruthy());
  await screen.rerender(view(3));
  await vi.waitFor(() => expect(arrows()).toBeNull());
});

it("closes only the current group from the tab actions menu, keeping Diff", async () => {
  const other = { ...FILE_SURFACE, id: "file:extra.ts", relativePath: "extra.ts" } as const;
  const onCloseSelectedSurfaces = vi.fn();
  await using screen = await render(
    panel(FILE_SURFACE, [DIFF_SURFACE, FILE_SURFACE, BROWSER_SURFACE, other], {
      onCloseSelectedSurfaces,
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Add panel surface", exact: true }), {
    button: "right",
  });
  await userEvent.click(page.getByRole("menuitem", { name: "Close others", exact: true }));
  expect(onCloseSelectedSurfaces).toHaveBeenLastCalledWith([other]);
  await userEvent.click(screen.getByRole("button", { name: "Add panel surface", exact: true }), {
    button: "right",
  });
  await userEvent.click(page.getByRole("menuitem", { name: "Close all", exact: true }));
  expect(onCloseSelectedSurfaces).toHaveBeenLastCalledWith([FILE_SURFACE, other]);
});

it("closes the tab even when the pointer moves past the drag threshold", async () => {
  const onCloseSurface = vi.fn();
  const onMoveSurfaces = vi.fn();
  await using screen = await render(
    panel(FILE_SURFACE, [FILE_SURFACE], { onCloseSurface, onMoveSurfaces }),
  );
  const close = screen.getByRole("button", { name: "Close main.ts" }).element();
  const pointer = (type: string, clientX: number) =>
    close.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerType: "mouse",
        buttons: type === "pointerup" ? 0 : 1,
        clientX,
      }),
    );
  await act(() => {
    pointer("pointerdown", 100);
    pointer("pointermove", 20);
    pointer("pointerup", 20);
    close.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  expect(onMoveSurfaces).not.toHaveBeenCalled();
  expect(onCloseSurface).toHaveBeenCalledExactlyOnceWith(FILE_SURFACE);
});
