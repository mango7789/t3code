import { WordHighlights } from "./useFileLineReveal";
import { includeLanguage } from "./sourceDecorations";
import { ReadingCaret } from "./ReadingCaret";
import { SourceTools } from "./SourceTools";
import { useFileFolding } from "./fileFolding";
import type { CodeViewItem, File as FileInstance, FileDiff, PostRenderPhase } from "@pierre/diffs";
import type { FileOptions } from "@pierre/diffs/react";
import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import { StyledDiffCodeView } from "~/components/diffs/StyledDiffCodeView";
import { useClientSettings } from "~/hooks/useSettings";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { useDiffThemeName } from "~/lib/diffRendering";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";

import { FILE_LINK_REVEAL_UNSAFE_CSS, isScopedSelectAllEvent } from "./fileSurfaceChrome";
import { useSourceSelectionMenu } from "./FileSelectionToolbar";
import { SourceSelection } from "./sourceSelection";

export interface ReadOnlySourceQuoteSelection {
  readonly startLine: number;
  readonly endLine: number;
  readonly contents: string;
}

function isEditableElement(node: EventTarget) {
  return (
    isElementOfAnyWindow(node) &&
    (node.matches("input, textarea") || (node as HTMLElement).isContentEditable)
  );
}

function isEditableTarget(event: Event) {
  return event.composedPath().some(isEditableElement);
}

function isEditableOrSearchTarget(event: Event) {
  return event
    .composedPath()
    .some(
      (node) =>
        isEditableElement(node) ||
        (isElementOfAnyWindow(node) && node.matches("[data-search-panel]")),
    );
}

// The diff surface fades a file in as it mounts; a preview appears at once, as the editable view does.
const READ_ONLY_SOURCE_UNSAFE_CSS = `${FILE_LINK_REVEAL_UNSAFE_CSS}
[data-file] {
  transition: none;
}
/* Read-only rows paint their own tint underneath the indent guides. */
[data-line] {
  background-color: var(--diffs-line-bg);
}
`;

export default function ReadOnlySourcePreview(props: {
  readonly name: string;
  readonly text: string;
  readonly mirror?: boolean;
  readonly cacheKey?: string;
  readonly onPostRender?: FileOptions<unknown, undefined>["onPostRender"];
  /** A preview's own wrap toggle; omitted follows the word wrap setting. */
  readonly wordWrap?: boolean;
  readonly pointerEventsOnScroll?: boolean;
  /** Files with more lines than this render without highlighting; omitted keeps Pierre's limit. */
  readonly tokenizeMaxLength?: number;
  readonly onQuoteSelection?: (selection: ReadOnlySourceQuoteSelection) => void;
}) {
  const resolvedTheme = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(resolvedTheme);
  const defaultWordWrap = useClientSettings((settings) => settings.wordWrap);
  const wordWrap = props.wordWrap ?? defaultWordWrap;
  const { text, onPostRender, onQuoteSelection } = props;
  const wrapper = useRef<HTMLDivElement>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(null);
  const [words] = useState(() => new WordHighlights());
  const [selection] = useState(() => new SourceSelection());
  // CodeView only re-renders a reused item when its version changes; bump it as streaming or
  // refreshed files update text without remounting and losing scroll position.
  const [sourceRevision, setSourceRevision] = useState({
    text: props.text,
    cacheKey: props.cacheKey,
    version: 0,
  });
  if (sourceRevision.text !== props.text || sourceRevision.cacheKey !== props.cacheKey) {
    setSourceRevision({
      text: props.text,
      cacheKey: props.cacheKey,
      version: sourceRevision.version + 1,
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the document's selection, which only it reports
  useEffect(() => {
    const root = () => wrapper.current?.querySelector("diffs-container")?.shadowRoot;
    const sync = () => {
      const shadowRoot = root();
      if (shadowRoot) selection.sync(shadowRoot, text);
      words.update(shadowRoot, selection.selectedWord());
    };
    // A drag that autoscrolls is usually released outside the preview.
    const release = () => {
      const shadowRoot = root();
      if (shadowRoot) selection.release(shadowRoot, text);
      words.update(shadowRoot, selection.selectedWord());
    };
    // The preview's own document: a thread pop-out is another one.
    const doc = wrapper.current?.ownerDocument ?? document;
    const view = doc.defaultView ?? window;
    doc.addEventListener("selectionchange", sync);
    view.addEventListener("pointerup", release, true);
    view.addEventListener("pointercancel", release, true);
    return () => {
      words.clear();
      doc.removeEventListener("selectionchange", sync);
      view.removeEventListener("pointerup", release, true);
      view.removeEventListener("pointercancel", release, true);
    };
  }, [selection, text, words]);
  const copySelection = (event: ClipboardEvent<HTMLDivElement>) => {
    if (isEditableOrSearchTarget(event.nativeEvent)) return;
    const root =
      (isElementOfAnyWindow(event.target)
        ? event.target.closest("diffs-container")?.shadowRoot
        : undefined) ?? wrapper.current?.querySelector("diffs-container")?.shadowRoot;
    const copied = root ? selection.copy(root, text) : undefined;
    if (copied === undefined) return;
    event.clipboardData.setData("text/plain", copied);
    event.preventDefault();
  };
  const selectAllSource = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isScopedSelectAllEvent(event) || isEditableTarget(event.nativeEvent)) return;
    event.preventDefault();
    const root = wrapper.current?.querySelector("diffs-container")?.shadowRoot;
    const pre = root?.querySelector("pre");
    if (!root || !pre || pre.childNodes.length === 0) return;
    root.ownerDocument.getSelection()?.selectAllChildren(pre);
    selection.sync(root, text);
  };
  const { folding, renderFolds } = useFileFolding();
  const drawSelection = (
    node: HTMLElement,
    instance: FileInstance<unknown, undefined> | FileDiff<unknown, undefined>,
    phase: PostRenderPhase,
  ) => {
    if (phase !== "unmount" && node.shadowRoot) selection.render(node.shadowRoot, text);
    if (phase === "unmount") words.clear();
    else words.update(node.shadowRoot, selection.selectedWord(), true);
    if ("file" in instance) {
      if (phase !== "unmount") renderFolds(node, instance);
      return onPostRender?.(node, instance, phase);
    }
  };
  const items: CodeViewItem<unknown>[] = [
    {
      id: "source",
      type: "file",
      version: sourceRevision.version,
      file: {
        name: props.name,
        contents: props.text,
        ...includeLanguage(props.name, props.text),
        ...(props.cacheKey ? { cacheKey: props.cacheKey } : {}),
      },
    },
  ];
  const openSelectionMenu = useSourceSelectionMenu();
  const showSelectionMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const root = scrollContainer?.querySelector("diffs-container")?.shadowRoot;
    if (!root || !onQuoteSelection) return;
    const range = selection.selectedLineRange(root, text);
    if (!range) return;
    const copy = selection.copy(root, text) ?? root.ownerDocument.getSelection()?.toString();
    openSelectionMenu(event, range, copy, () => {
      onQuoteSelection({ ...range, contents: text });
      selection.clear();
      root.ownerDocument.getSelection()?.removeAllRanges();
    });
  };
  return (
    <div
      ref={wrapper}
      className="contents"
      aria-keyshortcuts="Space Shift+Space"
      onContextMenuCapture={showSelectionMenu}
      onCopy={copySelection}
      onKeyDown={selectAllSource}
      onPointerDown={(event) => {
        if (isElementOfAnyWindow(event.target) && event.target.closest("[data-search-panel]")) {
          return;
        }
        selection.press(event.button !== 0 || event.shiftKey);
      }}
      // Scrolling unmounts rows, and a selection made in the same task has not been reported yet.
      onScrollCapture={(event) => {
        const root = event.currentTarget.querySelector("diffs-container")?.shadowRoot;
        if (root) selection.sync(root, text);
      }}
    >
      <div
        // Not keyed on the text: a file that grows or finishes downloading keeps its scroll position.
        key={`${props.name}:${resolvedTheme}`}
        className="relative flex min-h-0 min-w-0 flex-1"
      >
        <StyledDiffCodeView<unknown>
          // Mounts after the diff worker pool is ready, which can be after this component commits.
          containerRef={setScrollContainer}
          className="file-preview-virtualizer min-h-0 flex-1 overflow-auto"
          items={items}
          unsafeCSSExtra={READ_ONLY_SOURCE_UNSAFE_CSS}
          options={{
            disableFileHeader: true,
            pointerEventsOnScroll: props.pointerEventsOnScroll ?? false,
            overflow: wordWrap ? "wrap" : "scroll",
            theme: diffThemeName,
            preferredHighlighter: PREFERRED_HIGHLIGHTER,
            ...(props.tokenizeMaxLength === undefined
              ? {}
              : { tokenizeMaxLength: props.tokenizeMaxLength }),
            themeType: resolvedTheme,
            onPostRender: drawSelection,
          }}
        />
        <ReadingCaret container={scrollContainer} />
        <SourceTools
          mirror={props.mirror}
          fileName={props.name}
          theme={resolvedTheme}
          folding={folding}
          container={scrollContainer}
        />
      </div>
    </div>
  );
}
