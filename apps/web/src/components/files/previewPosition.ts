import type { Editor } from "@pierre/diffs/edit";
import { createContext } from "react";

/** Names the open workspace file per environment and thread, so viewers outlive remounts. */
export const PreviewPositionKey = createContext<string | null>(null);

export function previewPositionKey(
  ...parts: readonly [environmentId: string, threadId: string, cwd: string, path: string]
): string {
  return JSON.stringify(parts);
}

/** Reading positions outlive the preview, which unmounts when the file or thread changes. */
export function createPositionMemory<T>(limit = 100) {
  const positions = new Map<string, T>();
  return {
    get: (key: string | null) => (key === null ? undefined : positions.get(key)),
    set(key: string | null, position: T) {
      if (key === null) return;
      positions.delete(key);
      positions.set(key, position);
      const oldest = positions.keys().next();
      if (positions.size > limit && !oldest.done) positions.delete(oldest.value);
    },
  };
}

const fileCarets = createPositionMemory<{
  requestId: number;
  point: { line: number; character: number };
  scrollLeft: number;
}>();

export function rememberFileCaret<L>(
  key: string | null,
  requestId: number,
  editor: Editor<"file", L, undefined>,
) {
  if (key === null) return;
  const { selections, view } = editor.getViewState();
  const primary = selections?.at(-1);
  if (!primary) return;
  // Keep only the active end. Restoring a range could make the next keystroke replace text.
  fileCarets.set(key, {
    requestId,
    point: primary.direction === -1 ? primary.start : primary.end,
    scrollLeft: view?.scrollLeft ?? 0,
  });
}

export function restoreFileCaret<L>(
  key: string | null,
  requestId: number,
  editor: Editor<"file", L, undefined>,
) {
  const saved = fileCarets.get(key);
  if (!saved || saved.requestId !== requestId) return;
  const point = editor.getEditState()?.document.normalizePosition(saved.point);
  if (!point) return;
  // Vertical scroll belongs to the file virtualizer. Restoring a tab should not take focus.
  editor.setViewState({
    selections: [{ start: point, end: point, direction: 0 }],
    view: { scrollLeft: saved.scrollLeft },
  });
}

/** Wrap changes row heights and resets horizontal scroll. Leave readers who scrolled away alone. */
export function keepCaretVisibleOnWrap<L>(host: HTMLElement, editor: Editor<"file", L, undefined>) {
  const viewport = host.querySelector(".file-preview-virtualizer");
  const root = viewport?.querySelector("diffs-container")?.shadowRoot;
  if (!viewport || !root?.activeElement?.hasAttribute("data-content")) return;
  const mark = root.querySelector("[data-selection-range]") ?? root.querySelector("[data-caret]");
  if (!mark) return;
  const bounds = viewport.getBoundingClientRect();
  const rect = mark.getBoundingClientRect();
  if (
    rect.bottom <= bounds.top ||
    rect.top >= bounds.bottom ||
    rect.right <= bounds.left ||
    rect.left >= bounds.right
  )
    return;

  // Ask Pierre to reveal the current selection after reflow, preserving direction and extra cursors.
  host.ownerDocument.defaultView?.requestAnimationFrame(() => {
    if (!root.activeElement?.hasAttribute("data-content") || !editor.getEditState()) return;
    const selections = editor.getViewState().selections;
    if (!selections?.length) return;
    editor.setSelections(
      selections.map(({ start, end, direction }) => ({
        start,
        end,
        direction: direction === -1 ? "backward" : direction === 1 ? "forward" : "none",
      })),
    );
  });
}
