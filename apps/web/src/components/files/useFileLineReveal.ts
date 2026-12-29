import type { ProjectContentMatch } from "@t3tools/contracts";
import { VirtualizedFile, type File as FileInstance, type PostRenderPhase } from "@pierre/diffs";
import { useState } from "react";
import type { FileFolding } from "./fileFolding";
import { FILE_LINK_REVEAL_ATTRIBUTE } from "./fileSurfaceChrome";
import { createPositionMemory } from "./previewPosition";
import { resolveFileLineScrollTop } from "./fileLineReveal";

export type FilePostRender = <LAnnotation>(
  fileContainer: HTMLElement,
  instance: FileInstance<LAnnotation, undefined>,
  phase: PostRenderPhase,
  folding?: FileFolding,
) => void;

/** Clamps to the file's last line; null while a file still loading has not reached the line. */
export function resolveRevealLine(
  contents: string | undefined,
  line: number | null,
  complete = true,
) {
  if (line === null || contents === undefined) return null;
  // A loading file's trailing line break ends its last line; the next one has not arrived.
  const trim = complete ? 0 : contents.endsWith("\r\n") ? 2 : /[\r\n]$/.test(contents) ? 1 : 0;
  const end = contents.length - trim;
  let lineCount = 1;
  for (let index = 0; index < end && lineCount < line; index += 1) {
    const character = contents.charCodeAt(index);
    if (character === 10) {
      lineCount += 1;
    } else if (character === 13) {
      lineCount += 1;
      if (contents.charCodeAt(index + 1) === 10) index += 1;
    }
  }
  return lineCount >= line ? Math.max(1, line) : complete ? lineCount : null;
}

function updateFileLinkReveal(
  state: FileRevealState,
  fileContainer: HTMLElement,
  line: number | null,
) {
  const root = fileContainer.shadowRoot ?? fileContainer;
  const previous = state.markedRow;
  if (
    previous &&
    line !== null &&
    previous.dataset.line === String(line) &&
    previous.hasAttribute(FILE_LINK_REVEAL_ATTRIBUTE) &&
    root.contains(previous)
  )
    return;
  previous?.removeAttribute(FILE_LINK_REVEAL_ATTRIBUTE);
  state.markedRow = line === null ? null : root.querySelector<HTMLElement>(`[data-line="${line}"]`);
  state.markedRow?.setAttribute(FILE_LINK_REVEAL_ATTRIBUTE, "");
}

function registerTextMatches(
  row: HTMLElement,
  hits: readonly { start: number; end: number }[],
  highlight: Highlight,
  registered: [Highlight, StaticRange][],
) {
  const view = row.ownerDocument.defaultView!;
  // Highlight individual text runs so a match can cross syntax tokens without changing the editor DOM.
  const walker = row.ownerDocument.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let index = 0;
  for (let node = walker.nextNode(); node && index < hits.length; node = walker.nextNode()) {
    const end = offset + (node.nodeValue?.length ?? 0);
    while (index < hits.length) {
      const hit = hits[index]!;
      if (hit.start >= end) break;
      const startOffset = Math.max(0, hit.start - offset);
      const endOffset = Math.min(end, hit.end) - offset;
      if (endOffset > startOffset) {
        const range = new view.StaticRange({
          startContainer: node,
          startOffset,
          endContainer: node,
          endOffset,
        });
        highlight.add(range);
        registered.push([highlight, range]);
      }
      if (hit.end > end) break;
      index++;
    }
    offset = end;
  }
}

type RowRanges = [Highlight, StaticRange][];

// A virtualized render often replaces only a few rows. StaticRange is tied to the original
// text nodes, so retokenizing a row also invalidates it even if its text hasn't changed.
class MountedHighlights {
  #root: ShadowRoot | HTMLElement | null = null;
  #rows = new Map<HTMLElement, RowRanges>();
  #dirty = new WeakSet<HTMLElement>();
  #observer: MutationObserver | null = null;

  #invalidate = (records: MutationRecord[]) => {
    for (const { target } of records) {
      const element =
        target.nodeType === Node.ELEMENT_NODE ? (target as Element) : target.parentElement;
      const row = element?.closest<HTMLElement>("[data-line]");
      if (row) this.#dirty.add(row);
    }
  };

  clear() {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#root = null;
    for (const ranges of this.#rows.values())
      for (const [highlight, range] of ranges) highlight.delete(range);
    this.#rows.clear();
  }

  paint(root: ShadowRoot | HTMLElement, draw: (row: HTMLElement, ranges: RowRanges) => void) {
    if (root !== this.#root) {
      this.clear();
      this.#root = root;
      this.#observer = new MutationObserver(this.#invalidate);
      this.#observer.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ["data-line"],
      });
    } else if (this.#observer) this.#invalidate(this.#observer.takeRecords());

    for (const [row, ranges] of this.#rows) {
      if (root.contains(row) && row.hasAttribute("data-line") && !this.#dirty.has(row)) continue;
      for (const [highlight, range] of ranges) highlight.delete(range);
      this.#rows.delete(row);
    }
    for (const row of root.querySelectorAll<HTMLElement>("[data-line]")) {
      if (this.#rows.has(row)) continue;
      this.#dirty.delete(row);
      const ranges: RowRanges = [];
      draw(row, ranges);
      this.#rows.set(row, ranges);
    }
  }
}

export class WordHighlights {
  #mounted = new MountedHighlights();
  #word = "";

  clear() {
    this.#mounted.clear();
    this.#word = "";
  }

  update(root: ShadowRoot | null | undefined, text = "", redraw = false) {
    const word = text.length <= 256 && /^[\p{L}\p{N}\p{M}_$]+$/u.test(text) ? text : "";
    if (!redraw && word === this.#word) return;
    const view = root?.ownerDocument.defaultView;
    if (!root || !word || !view?.CSS.highlights || !view.Highlight) {
      if (this.#word) this.clear();
      return;
    }
    if (this.#word !== word) this.clear();
    this.#word = word;
    const key = "t3-selected-word";
    const highlight = view.CSS.highlights.get(key) ?? new view.Highlight();
    if (!view.CSS.highlights.has(key)) view.CSS.highlights.set(key, highlight);
    this.#mounted.paint(root, (row, ranges) => {
      const line = row.textContent;
      if (!line?.includes(word)) return;
      const hits = [];
      for (const match of line.matchAll(/[\p{L}\p{N}\p{M}_$]+/gu)) {
        if (match[0] === word) hits.push({ start: match.index, end: match.index + word.length });
      }
      registerTextMatches(row, hits, highlight, ranges);
    });
  }
}

function indexMatches(matches: readonly ProjectContentMatch[]) {
  const byLine = new Map<number, ProjectContentMatch[]>();
  for (const match of matches) {
    const row = byLine.get(match.lineNumber);
    if (row) row.push(match);
    else byLine.set(match.lineNumber, [match]);
  }
  return byLine;
}

function highlightResults(
  mounted: MountedHighlights,
  container: HTMLElement,
  matches: ReadonlyMap<number, readonly ProjectContentMatch[]>,
  current: number | null,
) {
  const view = container.ownerDocument.defaultView;
  if (!view?.CSS.highlights || !view.Highlight) return;
  const root = container.shadowRoot ?? container;
  mounted.paint(root, (row, registered) => {
    const line = Number(row.dataset.line);
    const hits = matches.get(line);
    if (!hits) return;
    const text = row.textContent;
    const key = line === current ? "t3-project-active" : "t3-project-match";
    let highlight = view.CSS.highlights.get(key);
    if (!highlight) {
      highlight = new view.Highlight();
      highlight.priority = 1;
      view.CSS.highlights.set(key, highlight);
    }
    for (const match of hits) {
      if (text?.startsWith(match.lineContent))
        registerTextMatches(row, match.matchRanges, highlight, registered);
    }
  });
}

const REVEAL_MAX_ATTEMPTS = 30;
/** Hold the reveal target against late focus/restoration scroll resets. */
const REVEAL_GUARD_FRAMES = 20;
const REVEAL_GUARD_TOLERANCE_PX = 2;

interface FileRevealState {
  dismissed?: boolean;
  markedRow: HTMLElement | null;
  resolved: { contents: string; line: number; complete: boolean; target: number | null } | null;
  highlights: {
    rows: MountedHighlights;
    matches: ReturnType<typeof indexMatches>;
    current: number | null;
  } | null;
  frameId: number | null;
  cancelGuard: (() => void) | null;
  handledRequestId: number | null;
  latestRequestId: number | null;
  /** The path's code view offset when it last unmounted, restored when it is shown again. */
  scrollTop: number;
  scrollContainer: HTMLElement | null;
  restoreFrameId: number | null;
  /** Where CodeView settled on the revealed line, while the view is still there. */
  revealedScrollTop: number | null;
}

function resolveTarget(
  state: FileRevealState,
  contents: string | undefined,
  line: number | null,
  complete = true,
) {
  if (contents === undefined || line === null) {
    state.resolved = null;
    return null;
  }
  const last = state.resolved;
  if (last && last.line === line && last.complete === complete && last.contents === contents)
    return last.target;
  const target = resolveRevealLine(contents, line, complete);
  state.resolved = { contents, line, complete, target };
  return target;
}

const codeScrollPositions =
  createPositionMemory<Pick<FileRevealState, "scrollTop" | "handledRequestId">>();

export function useFileLineReveal(
  relativePath: string | null,
  positionKey: string | null,
  revealLine: number | null,
  revealRequestId: number,
  matches?: readonly ProjectContentMatch[],
  onSourceLineRevealed?: (line: number) => void,
): (scroller: "virtualizer" | "codeView", complete?: boolean) => FilePostRender {
  const [revealStatesByPath] = useState(() => new Map<string, FileRevealState>());
  const byLine = matches?.[0]?.path === relativePath ? indexMatches(matches) : null;

  return (scroller, complete) => (fileContainer, instance, phase, folding) => {
    if (relativePath === null) return;

    const stateKey = positionKey ?? relativePath;
    const existingState = revealStatesByPath.get(stateKey);
    const saved = existingState ?? codeScrollPositions.get(positionKey);
    const state: FileRevealState = existingState ?? {
      markedRow: null,
      highlights: null,
      resolved: null,
      frameId: null,
      cancelGuard: null,
      handledRequestId: saved?.handledRequestId ?? null,
      latestRequestId: saved?.handledRequestId ?? null,
      scrollTop: saved?.scrollTop ?? 0,
      scrollContainer: null,
      restoreFrameId: null,
      revealedScrollTop: null,
    };
    if (!existingState) revealStatesByPath.set(stateKey, state);

    const view = fileContainer.ownerDocument.defaultView ?? window;
    const cancelPendingReveal = () => {
      const owner = state.scrollContainer?.ownerDocument.defaultView ?? view;
      if (state.frameId !== null) {
        owner.cancelAnimationFrame(state.frameId);
        state.frameId = null;
      }
      state.cancelGuard?.();
      if (state.restoreFrameId !== null) {
        owner.cancelAnimationFrame(state.restoreFrameId);
        state.restoreFrameId = null;
      }
    };

    const scrollContainer = fileContainer.closest<HTMLElement>(".file-preview-virtualizer");

    if (phase === "unmount" || state.highlights?.matches !== byLine) {
      state.highlights?.rows.clear();
      state.highlights = null;
    }
    if (phase === "unmount") {
      if (folding) folding.onJump = undefined;
      state.resolved = null;
      updateFileLinkReveal(state, fileContainer, null);
      // A view torn down before its restore ran never showed the saved offset, so keep it.
      const restorePending = state.restoreFrameId !== null;
      cancelPendingReveal();
      if (scrollContainer && !restorePending) state.scrollTop = scrollContainer.scrollTop;
      // A rebuilt CodeView estimates its line heights again, so a saved offset no longer points at
      // the line. Starting the worker pool rebuilds the viewer right after its first render.
      if (state.revealedScrollTop !== null && state.revealedScrollTop === state.scrollTop) {
        state.handledRequestId = null;
      }
      codeScrollPositions.set(positionKey, {
        scrollTop: state.scrollTop,
        handledRequestId: state.handledRequestId,
      });
      state.revealedScrollTop = null;
      state.scrollContainer = null;
      return;
    }

    // Link reveals and in-editor jumps share one destination, even when the same file stays open.
    if (state.latestRequestId !== revealRequestId) {
      cancelPendingReveal();
      state.latestRequestId = revealRequestId;
      state.handledRequestId = null;
      state.dismissed = false;
      folding?.clearTarget();
    }
    if (folding) {
      folding.onJump =
        revealLine === null || state.dismissed
          ? undefined
          : () => {
              cancelPendingReveal();
              state.dismissed = true;
              state.revealedScrollTop = null;
              updateFileLinkReveal(state, fileContainer, null);
            };
    }
    const contents = instance.file?.contents;
    const targetLine = state.dismissed
      ? null
      : resolveTarget(state, contents, revealLine, complete);
    updateFileLinkReveal(state, fileContainer, targetLine);
    if (byLine) {
      if (state.highlights?.current !== targetLine) {
        state.highlights?.rows.clear();
        state.highlights = { rows: new MountedHighlights(), matches: byLine, current: targetLine };
      }
      highlightResults(state.highlights.rows, fileContainer, byLine, targetLine);
    }

    if (!(instance instanceof VirtualizedFile)) return;

    if (scrollContainer && state.scrollContainer !== scrollContainer) {
      state.scrollContainer = scrollContainer;
      const savedScrollTop = state.scrollTop;
      // A pending line reveal owns the scroll position.
      if (
        savedScrollTop > 0 &&
        (revealLine === null || state.handledRequestId === revealRequestId)
      ) {
        const restoreScroll = (attempt: number) => {
          state.restoreFrameId = view.requestAnimationFrame(() => {
            state.restoreFrameId = null;
            if (!scrollContainer.isConnected || scrollContainer.scrollTop !== 0) return;
            // Wait for the virtualizer to size the file so the offset is not clamped.
            const fits =
              scrollContainer.scrollHeight - scrollContainer.clientHeight >= savedScrollTop;
            if (fits || attempt >= REVEAL_MAX_ATTEMPTS) {
              scrollContainer.scrollTop = savedScrollTop;
              return;
            }
            restoreScroll(attempt + 1);
          });
        };
        restoreScroll(0);
      }
    }

    if (revealLine === null || state.dismissed) {
      fileContainer.style.minHeight = "";
      return;
    }

    if (!scrollContainer) return;
    // CodeView's file element is the mounted window of rows, which the viewer sizes and places.
    if (scroller === "virtualizer") {
      fileContainer.style.minHeight = `${Math.ceil(
        Math.max(instance.height, scrollContainer.clientHeight),
      )}px`;
    }

    if (state.handledRequestId === revealRequestId || state.frameId !== null) {
      return;
    }
    if (targetLine === null && contents !== undefined && complete === false) return;

    const isCurrent = () =>
      !state.dismissed &&
      state.latestRequestId === revealRequestId &&
      state.scrollContainer === scrollContainer &&
      fileContainer.isConnected;

    const resolveScrollTarget = (line: number, mountedOnly = false): number | null => {
      const root = fileContainer.shadowRoot ?? fileContainer;
      const row = state.markedRow;
      const renderedLineElement =
        row?.dataset.line === String(line) && root.contains(row)
          ? row
          : root.querySelector<HTMLElement>(`[data-line="${line}"]`);
      if (mountedOnly && !renderedLineElement) return null;
      const linePosition = instance.getLinePosition(line);
      if (!linePosition) return null;

      const scrollContainerRect = scrollContainer.getBoundingClientRect();
      const fileTop =
        scrollContainer.scrollTop +
        fileContainer.getBoundingClientRect().top -
        scrollContainerRect.top;
      const renderedLineRect = renderedLineElement?.getBoundingClientRect();

      return resolveFileLineScrollTop({
        scrollTop: scrollContainer.scrollTop,
        scrollHeight: scrollContainer.scrollHeight,
        viewportTop: scrollContainerRect.top,
        viewportHeight: scrollContainer.clientHeight,
        fileTop,
        estimatedLine: linePosition,
        ...(renderedLineRect && renderedLineRect.height > 0
          ? {
              renderedLine: {
                top: renderedLineRect.top,
                height: renderedLineRect.height,
              },
            }
          : {}),
      });
    };

    const guardScrollTarget = (line: number) => {
      let framesLeft = REVEAL_GUARD_FRAMES;
      let guardFrameId: number | null = null;
      // The minimap and sticky scope are siblings of the scroller, local to this editor pane.
      const surface = scrollContainer.parentElement ?? scrollContainer;
      const cancelGuard = () => {
        if (guardFrameId !== null) {
          view.cancelAnimationFrame(guardFrameId);
          guardFrameId = null;
        }
        surface.removeEventListener("wheel", cancelGuard, true);
        surface.removeEventListener("touchstart", cancelGuard, true);
        surface.removeEventListener("pointerdown", cancelGuard, true);
        view.removeEventListener("keydown", cancelGuard, true);
        if (state.cancelGuard === cancelGuard) state.cancelGuard = null;
      };
      const capture = { passive: true, capture: true };
      surface.addEventListener("wheel", cancelGuard, capture);
      surface.addEventListener("touchstart", cancelGuard, capture);
      surface.addEventListener("pointerdown", cancelGuard, capture);
      view.addEventListener("keydown", cancelGuard, true);
      const holdTarget = () => {
        guardFrameId = null;
        framesLeft -= 1;
        if (framesLeft <= 0 || !isCurrent()) {
          cancelGuard();
          return;
        }
        // CodeView's file element holds only its mounted rows, so only a mounted row places the line.
        const targetTop = resolveScrollTarget(line, scroller === "codeView");
        if (
          targetTop !== null &&
          Math.abs(scrollContainer.scrollTop - targetTop) > REVEAL_GUARD_TOLERANCE_PX
        ) {
          scrollContainer.scrollTop = targetTop;
        }
        if (scroller === "codeView") state.revealedScrollTop = scrollContainer.scrollTop;
        guardFrameId = view.requestAnimationFrame(holdTarget);
      };
      guardFrameId = view.requestAnimationFrame(holdTarget);
      state.cancelGuard = cancelGuard;
    };

    const scheduleReveal = (attempt: number) => {
      state.frameId = view.requestAnimationFrame(() => {
        state.frameId = null;
        if (!isCurrent()) return;

        // Wait for contents and metrics; missing data would clamp fresh-mount reveals to line 1 and mark them
        // handled.
        const currentContents = instance.file?.contents;
        const line = resolveTarget(state, currentContents, revealLine, complete);
        if (line === null && currentContents !== undefined && complete === false) return;
        if (line !== null && instance.isLineInCollapsedContext(line)) {
          instance.revealLine(line);
          if (attempt < REVEAL_MAX_ATTEMPTS) scheduleReveal(attempt + 1);
          return;
        }
        const targetTop = line === null ? null : resolveScrollTarget(line);
        if (line === null || targetTop === null) {
          if (attempt < REVEAL_MAX_ATTEMPTS) scheduleReveal(attempt + 1);
          return;
        }
        updateFileLinkReveal(state, fileContainer, line);

        state.handledRequestId = revealRequestId;
        if (scroller === "codeView") {
          // That window's geometry cannot place the line, so the viewer scrolls to it.
          // It centers its estimate of the line, and rows it mounts on arrival can still move it.
          instance.scrollToLine(line, "center", (result) => {
            if (result !== "settled" || !isCurrent()) return;
            state.revealedScrollTop = scrollContainer.scrollTop;
            guardScrollTarget(line);
          });
          return;
        }
        scrollContainer.scrollTop = targetTop;
        onSourceLineRevealed?.(line);
        guardScrollTarget(line);
      });
    };

    scheduleReveal(0);
  };
}
