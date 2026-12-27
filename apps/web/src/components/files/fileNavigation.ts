import type { ScopedThreadRef } from "@t3tools/contracts";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { createContext, use, useState } from "react";
import { isMacPlatform } from "~/lib/utils";

export interface FileLocation {
  path: string;
  line: number;
  character: number;
}

export const RecordLineJump = createContext<((line: number, fromLine?: number) => void) | null>(
  null,
);

export class FileNavigation {
  #back: FileLocation[] = [];
  #forward: FileLocation[] = [];
  #current: FileLocation | undefined;
  #pending: FileLocation | undefined;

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
    if (from.path === to.path && from.line === to.line) return;
    this.#back.push(from);
    if (this.#back.length > 100) this.#back.shift();
    this.#forward = [];
    this.#current = to;
  }

  move(direction: "back" | "forward", from: FileLocation) {
    const back = direction === "back";
    const target = (back ? this.#back : this.#forward).pop();
    if (!target) return;
    (back ? this.#forward : this.#back).push(
      this.#current?.path === from.path ? this.#current : from,
    );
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
