import { useSyncExternalStore } from "react";

import { useCommandPaletteStore } from "../commandPaletteStore";
import { useOwnerWindow } from "../lib/ownerWindow";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../rightPanelLayout";

// Element fullscreen grows the viewport to the screen. Switching layout then would remount
// the panel, and removing the fullscreen element (e.g. a video) makes the browser exit fullscreen.
// Mounting a sheet behind the command palette would also take focus and make the palette inert.
// Thread pop-outs follow their own size while the main window's palette is open.
const lastLayout = new WeakMap<Window, boolean>();

function readSheetLayout(view: Window) {
  if (view.document.fullscreenElement) return lastLayout.get(view) ?? false;
  if (view === window && useCommandPaletteStore.getState().open && lastLayout.has(view)) {
    return lastLayout.get(view)!;
  }
  const sheetLayout = view.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches;
  lastLayout.set(view, sheetLayout);
  return sheetLayout;
}

function getServerSnapshot() {
  return false;
}

export function useRightPanelSheetLayout(): boolean {
  const view = useOwnerWindow();
  const subscribe = (callback: () => void) => {
    const mql = view.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
    const unsubscribe =
      view === window
        ? useCommandPaletteStore.subscribe((next, previous) => {
            if (previous.open && !next.open) callback();
          })
        : undefined;
    mql.addEventListener("change", callback);
    view.document.addEventListener("fullscreenchange", callback);
    return () => {
      unsubscribe?.();
      mql.removeEventListener("change", callback);
      view.document.removeEventListener("fullscreenchange", callback);
    };
  };
  return useSyncExternalStore(subscribe, () => readSheetLayout(view), getServerSnapshot);
}
