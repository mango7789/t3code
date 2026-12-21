import { useAtomValue } from "@effect/atom-react";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { resolveShortcutCommand } from "~/keybindings";
import type { EditorSelection } from "@pierre/diffs/edit";
import { useGT } from "gt-react";
import { MessageCircleIcon, QuoteIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  type SelectionToolbarPlacement,
  isSelectionRectVisible,
  observeSelectionActions,
  positionSelectionToolbar,
} from "~/lib/selectionActions";

import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";

export interface FileLineSelectionRange {
  readonly startLine: number;
  readonly endLine: number;
}

export type FileSelectionPlacement = SelectionToolbarPlacement;

export interface ResolvedFileSelection<Range = FileLineSelectionRange> {
  readonly range: Range;
  readonly placement: FileSelectionPlacement;
  readonly tooLong?: boolean;
}

/** Whether any Pierre editor selection covers a non-empty character span. */
export function hasNonCollapsedEditorSelection(
  selections: ReadonlyArray<Pick<EditorSelection, "start" | "end">> | undefined,
): boolean {
  return (
    selections?.some(
      (selection) =>
        selection.start.line !== selection.end.line ||
        selection.start.character !== selection.end.character,
    ) ?? false
  );
}

/** Converts non-collapsed Pierre editor selections into a 1-based inclusive line span. */
export function resolveEditorSelectedLineRange(
  selections: ReadonlyArray<Pick<EditorSelection, "start" | "end">> | undefined,
  lineCount: number,
): FileLineSelectionRange | null {
  if (!selections || selections.length === 0 || lineCount <= 0) return null;
  let minLine = Number.POSITIVE_INFINITY;
  let maxLine = 0;

  for (const selection of selections) {
    const startIsAfter =
      selection.start.line > selection.end.line ||
      (selection.start.line === selection.end.line &&
        selection.start.character > selection.end.character);
    const start = startIsAfter ? selection.end : selection.start;
    const end = startIsAfter ? selection.start : selection.end;
    if (start.line === end.line && start.character === end.character) continue;

    const startLine = Math.max(1, Math.min(lineCount, start.line + 1));
    // A range ending at column 0 of a later line covers through the previous line's break.
    const rawEndLine = end.line > start.line && end.character === 0 ? end.line : end.line + 1;
    const endLine = Math.max(startLine, Math.min(lineCount, rawEndLine));
    minLine = Math.min(minLine, startLine);
    maxLine = Math.max(maxLine, endLine);
  }

  return maxLine >= minLine ? { startLine: minLine, endLine: maxLine } : null;
}

export function resolveVisibleSelectionPlacement(
  bounds: DOMRect,
  rects: ReadonlyArray<DOMRect>,
): FileSelectionPlacement | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const clips = [bounds];
  for (const rect of rects) {
    if (!isSelectionRectVisible(rect, clips)) continue;
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  return left === Infinity ? null : { bounds, selection: { left, top, right, bottom } };
}

export function resolveMountedLineSelectionPlacement(
  shadowRoot: ShadowRoot,
  bounds: DOMRect,
  range: FileLineSelectionRange,
): FileSelectionPlacement | null {
  const lineRects: DOMRect[] = [];
  for (const row of shadowRoot.querySelectorAll<HTMLElement>("[data-line]")) {
    const lineNumber = Number(row.dataset.line);
    if (lineNumber >= range.startLine && lineNumber <= range.endLine) {
      lineRects.push(row.getBoundingClientRect());
    }
  }
  return resolveVisibleSelectionPlacement(bounds, lineRects);
}

interface ActiveFileSelection<Range> {
  readonly container: HTMLElement;
  readonly resetKey: string | number | undefined;
  readonly value: ResolvedFileSelection<Range>;
}

export function FileSelectionToolbar<Range = FileLineSelectionRange>({
  container,
  disabled = false,
  resetKey,
  watchKeyboard = false,
  toolbarElementRef,
  resolveSelection,
  onQuote,
  onComment,
}: {
  readonly container: HTMLElement | null;
  readonly disabled?: boolean;
  readonly resetKey?: string | number;
  readonly watchKeyboard?: boolean;
  readonly toolbarElementRef?: RefObject<HTMLDivElement | null>;
  readonly resolveSelection: () => ResolvedFileSelection<Range> | null;
  readonly onQuote: (range: Range) => void;
  readonly onComment?: (range: Range) => void;
}) {
  const [activeSelection, setActiveSelection] = useState<ActiveFileSelection<Range> | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const quoteButton = useRef<HTMLButtonElement>(null);
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    const button = quoteButton.current;
    if (!button || button.disabled || event.isComposing || event.defaultPrevented || !container)
      return;
    if (
      !event.composedPath().includes(container) &&
      !toolbarRef.current?.contains(event.target as Node)
    )
      return;
    if (
      resolveShortcutCommand(event, keybindings, {
        context: { previewFocus: true, rightPanelOpen: true, previewOpen: true },
      }) === "chat.citeSelection"
    ) {
      event.preventDefault();
      event.stopPropagation();
      button.click();
    } else if (
      event.key === "Tab" &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !toolbarRef.current?.contains(event.target as Node)
    ) {
      event.preventDefault();
      event.stopPropagation();
      button.focus({ preventScroll: true });
    }
  });
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();

  const isStale =
    activeSelection !== null &&
    (disabled ||
      container === null ||
      activeSelection.container !== container ||
      activeSelection.resetKey !== resetKey);
  if (isStale) {
    setActiveSelection(null);
  }
  const selection = isStale ? null : (activeSelection?.value ?? null);

  const readSelection = useEffectEvent(() => resolveSelection());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    positionSelectionToolbar(toolbar, selection.placement, view);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes pointer, scroll, keyboard, and selection events on the file surface DOM
  useEffect(() => {
    if (!container || disabled) return;
    const clear = () => setActiveSelection(null);
    const update = () => {
      // Find lives in the editor's shadow root, or beside the file in read-only previews.
      const focused = container.ownerDocument.activeElement;
      if (
        focused?.matches("[data-search-panel]") ||
        focused?.shadowRoot?.activeElement?.matches("[data-search-panel]")
      ) {
        clear();
        return;
      }
      const next = readSelection();
      setActiveSelection(next ? { container, resetKey, value: next } : null);
    };
    const actions = observeSelectionActions({
      element: container,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;

    // Pierre's editable surface handles Shift+Arrow, Select All, and Escape internally without firing selectionchange.
    const onKeySelection = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (toolbarRef.current?.contains(event.target as Node)) return;
      if (event.key === "Escape") {
        actions.cancel();
        clear();
        return;
      }
      actions.selectionChanged();
    };
    if (watchKeyboard) {
      container.addEventListener("keydown", onKeySelection);
      container.addEventListener("keyup", onKeySelection);
    }
    view.document.addEventListener("keydown", onShortcut, true);
    return () => {
      view.document.removeEventListener("keydown", onShortcut, true);
      if (watchKeyboard) {
        container.removeEventListener("keydown", onKeySelection);
        container.removeEventListener("keyup", onKeySelection);
      }
      actions.dispose();
      actionsRef.current = null;
    };
  }, [container, disabled, resetKey, view, watchKeyboard]);

  if (!selection || disabled) return null;

  const dismiss = () => {
    actionsRef.current?.cancel();
    setActiveSelection(null);
  };

  const setToolbarRef = (node: HTMLDivElement | null) => {
    toolbarRef.current = node;
    if (toolbarElementRef) toolbarElementRef.current = node;
  };

  const applySelection = (action: (range: Range) => void) => {
    // A keystroke can change the selection before the pending refresh replaces this snapshot.
    const resolved = resolveSelection();
    const range = resolved?.tooLong ? undefined : resolved?.range;
    dismiss();
    if (range) action(range);
  };

  return createPortal(
    <div
      ref={setToolbarRef}
      role="toolbar"
      aria-label={gt`Selection actions`}
      data-file-selection-toolbar=""
      className="fixed z-50 flex w-max flex-wrap rounded-md border border-border bg-popover p-px text-popover-foreground shadow-md"
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <Button
        type="button"
        size="xs"
        variant="ghost"
        ref={quoteButton}
        disabled={selection.tooLong}
        data-assistant-cite-action={selection.tooLong ? "disabled" : "enabled"}
        aria-label={
          selection.tooLong ? gt`Selection is too long to cite` : gt`Quote selection in composer`
        }
        onClick={() => applySelection(onQuote)}
      >
        <QuoteIcon aria-hidden="true" />
        {selection.tooLong
          ? gt`Shorten selection`
          : gt({ context: "verb, button that quotes the selected text" })`Cite`}
      </Button>
      {onComment ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={selection.tooLong}
          aria-label={gt`Comment on selection`}
          onClick={() => applySelection(onComment)}
        >
          <MessageCircleIcon aria-hidden="true" />
          {gt({ context: "verb, adds a comment on selected code" })`Comment`}
        </Button>
      ) : null}
    </div>,
    portalContainer ?? view.document.body,
  );
}
