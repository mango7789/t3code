import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { closeTab, createTab, stopBrowserRecording } = vi.hoisted(() => ({
  closeTab: vi.fn<(tabId: string) => Promise<void>>(async () => undefined),
  createTab: vi.fn<() => Promise<void>>(),
  stopBrowserRecording: vi.fn(async () => null),
}));

vi.mock("~/components/preview/previewBridge", () => ({
  previewBridge: { closeTab, createTab },
}));

vi.mock("./browserRecording", () => ({
  stopBrowserRecording,
}));

import { acquireBrowserSurface, useBrowserSurfaceStore } from "./browserSurfaceStore";
import { acquireDesktopTab } from "./desktopTabLifetime";
import { __setClientSettingsForTests } from "~/hooks/useSettings";

describe("desktopTabLifetime", () => {
  beforeEach(() => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    closeTab.mockClear();
    createTab.mockClear();
    stopBrowserRecording.mockClear();
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("waits for an in-flight close before recreating a reacquired tab", async () => {
    vi.useFakeTimers();
    let resolveClose: (() => void) | undefined;
    createTab.mockResolvedValue(undefined);
    closeTab.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveClose = resolve;
      }),
    );

    const tabId = "tab_close_reacquire";
    const initial = acquireDesktopTab(tabId);
    await initial.ready;
    const slot = acquireBrowserSurface(tabId);
    const rect = { x: 0, y: 0, width: 800, height: 600 };
    slot.present(rect, true);
    slot.release();
    expect(useBrowserSurfaceStore.getState().byTabId[tabId]?.rect).toEqual(rect);
    initial.release();
    await vi.advanceTimersByTimeAsync(0);

    expect(closeTab).toHaveBeenCalledWith(tabId);
    expect(useBrowserSurfaceStore.getState().byTabId[tabId]).toBeUndefined();

    const reacquired = acquireDesktopTab(tabId);
    const reopened = acquireBrowserSurface(tabId);
    reopened.present(rect, true);
    initial.release();
    expect(createTab).toHaveBeenCalledTimes(1);

    resolveClose?.();
    await reacquired.ready;
    await vi.advanceTimersByTimeAsync(0);
    expect(createTab).toHaveBeenCalledTimes(2);
    expect(useBrowserSurfaceStore.getState().byTabId[tabId]?.visible).toBe(true);
    reopened.release();
    reacquired.release();
    await vi.advanceTimersByTimeAsync(0);
  });
});
