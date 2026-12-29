import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { createContext, use, useState } from "react";
import { isMacPlatform } from "~/lib/utils";

export interface FileLocation {
  path: string;
  line: number;
  character: number;
}

export const RecordLineJump = createContext<
  ((line: number, fromLine?: number, character?: number) => void) | null
>(null);

export class FileNavigation {
  #back: FileLocation[] = [];
  #forward: FileLocation[] = [];
  #current: FileLocation | undefined;
  #pending: FileLocation | undefined;

  /** Capture the outgoing caret before a quick-open or link reveal replaces its editor. */
  trackReveals(ref: ScopedThreadRef, path: string, location: () => FileLocation | undefined) {
    return useRightPanelStore.subscribe((next, previous) => {
      const to = selectActiveRightPanelSurface(next.byThreadKey, ref);
      if (to?.kind !== "file" || to.revealColumn === undefined || to.revealLine === null) return;
      const from = selectActiveRightPanelSurface(previous.byThreadKey, ref);
      if (from?.kind !== "file" || from.relativePath !== path || from === to) return;
      // Merely activating a tab reuses its old request. Back and forward use open() below.
      const existing = selectThreadRightPanelState(previous.byThreadKey, ref).surfaces.find(
        (tab) => tab.id === to.id,
      );
      if (existing?.kind === "file" && existing.revealRequestId === to.revealRequestId) return;
      // A second jump can arrive before the first editor attaches. History
      // requests carry their column here, explicit reveals carry it on the tab.
      const pending = this.takePending(path, from.revealLine);
      const origin = location() ??
        pending ?? {
          path,
          line: from.revealLine ?? 1,
          character: (from.revealColumn ?? 1) - 1,
        };
      this.jump(origin, {
        path: to.relativePath,
        line: to.revealLine,
        character: to.revealColumn - 1,
      });
    });
  }

  open(threadRef: ScopedThreadRef, target: FileLocation, sshText?: string) {
    this.#pending = target;
    const store = useRightPanelStore.getState();
    const existing =
      target.path.startsWith("ssh://") &&
      selectThreadRightPanelState(store.byThreadKey, threadRef).surfaces.find(
        (tab) => tab.kind === "file" && tab.relativePath === target.path,
      );
    store.openFile(
      threadRef,
      target.path,
      target.line,
      "kept",
      sshText ?? (existing && existing.kind === "file" ? existing.sshText : undefined),
    );
  }

  takePending(path: string | null, line: number | null) {
    const pending = this.#pending;
    if (!pending || path !== pending.path || line !== pending.line) return;
    this.#pending = undefined;
    return pending;
  }

  jump(from: FileLocation, to: FileLocation) {
    if (from.path === to.path && from.line === to.line && from.character === to.character) return;
    this.#back.push(from);
    if (this.#back.length > 100) this.#back.shift();
    this.#forward = [];
    this.#current = to;
  }

  move(direction: "back" | "forward", from: FileLocation, source: "editor" | "reader" = "reader") {
    const back = direction === "back";
    const target = (back ? this.#back : this.#forward).pop();
    if (!target) return;
    // Readers report a visible row. Only an editor knows where the caret moved after a jump.
    const origin = source === "reader" && this.#current?.path === from.path ? this.#current : from;
    (back ? this.#forward : this.#back).push(origin);
    this.#current = target;
    return target;
  }
}

export const FileNavigationContext = createContext<FileNavigation | null>(null);

export function useFileNavigation() {
  const shared = use(FileNavigationContext);
  const [local] = useState(() => new FileNavigation());
  return shared ?? local;
}

export function fileHistoryDirection(event: KeyboardEvent, platform: string) {
  if (event.metaKey || event.isComposing) return;
  const minus = event.code === "Minus" || event.key === "-" || event.key === "_";
  if (isMacPlatform(platform)) {
    if (minus && event.ctrlKey && !event.altKey) return event.shiftKey ? "forward" : "back";
  } else {
    if (minus && event.ctrlKey && /linux/i.test(platform)) {
      if (event.altKey && !event.shiftKey) return "back";
      if (!event.altKey && event.shiftKey) return "forward";
    }
    if (event.altKey && !event.ctrlKey && !event.shiftKey) {
      if (event.key === "ArrowLeft") return "back";
      if (event.key === "ArrowRight") return "forward";
    }
  }
}
