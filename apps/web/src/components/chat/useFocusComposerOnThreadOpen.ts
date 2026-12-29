import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { restoreFocusOnThreadEnter } from "../../lib/terminalFocus";

/** Restores thread focus as soon as the composer mounts. */
export function useFocusComposerOnThreadOpen(
  threadRef: ScopedThreadRef | null,
  root: HTMLElement | null,
  enabled: boolean,
  terminalOpen: boolean,
  focusComposer: () => void,
) {
  // Switching from touch to mouse changes whether the composer can take focus.
  // Apply that policy on the next entry without stealing focus from the current control.
  const focusOnEntry = useEffectEvent(focusComposer);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores DOM focus on thread entry and after the drawer opens or closes
  useEffect(() => {
    if (!threadRef || !enabled || !root) return;
    // A sidebar search stays open while browsing titles. Message hits focus their find bar
    // before this effect runs, so Enter should keep stepping through matches.
    const active = root.ownerDocument.activeElement;
    return restoreFocusOnThreadEnter(threadRef, {
      root,
      preserveFocus:
        active?.matches(
          '[data-sidebar-row] input, [data-draft-project-trigger], input[aria-controls="sidebar-thread-search-results"], [data-thread-find-bar] input',
        ) ?? false,
      focusComposer: () => focusOnEntry(),
    });
  }, [
    threadRef,
    root,
    enabled,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Drawer visibility changes also restore focus after explicit open/close actions.
    terminalOpen,
  ]);
}
