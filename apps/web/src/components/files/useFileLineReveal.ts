import type { ProjectContentMatch } from "@t3tools/contracts";
import { VirtualizedFile, type File as FileInstance, type PostRenderPhase } from "@pierre/diffs";
import { useState } from "react";
import { FILE_LINK_REVEAL_ATTRIBUTE } from "./fileSurfaceChrome";
import { createPositionMemory } from "./previewPosition";
import { resolveFileLineScrollTop } from "./fileLineReveal";

export type FilePostRender = <LAnnotation>(
  fileContainer: HTMLElement,
  instance: FileInstance<LAnnotation, undefined>,
  phase: PostRenderPhase,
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

function updateFileLinkReveal(fileContainer: HTMLElement, line: number | null): void {
  const root = fileContainer.shadowRoot ?? fileContainer;
  for (const element of root.querySelectorAll<HTMLElement>(`[${FILE_LINK_REVEAL_ATTRIBUTE}]`)) {
    element.removeAttribute(FILE_LINK_REVEAL_ATTRIBUTE);
  }
  if (line === null) return;

  root
    .querySelector<HTMLElement>(`[data-line="${line}"]`)
    ?.setAttribute(FILE_LINK_REVEAL_ATTRIBUTE, "");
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

export class WordHighlights {
  #registered: [Highlight, StaticRange][] = [];
  #word = "";

  clear() {
    for (const [highlight, range] of this.#registered) highlight.delete(range);
    this.#registered.length = 0;
    this.#word = "";
  }

  update(root: ShadowRoot | null | undefined, text = "", redraw = false) {
    const word = text.length <= 256 && /^[\p{L}\p{N}\p{M}_$]+$/u.test(text) ? text : "";
    if (!redraw && word === this.#word) return;
    this.clear();
    const view = root?.ownerDocument.defaultView;
    if (!root || !word || !view?.CSS.highlights || !view.Highlight) return;
    this.#word = word;
    const key = "t3-selected-word";
    const highlight = view.CSS.highlights.get(key) ?? new view.Highlight();
    if (!view.CSS.highlights.has(key)) view.CSS.highlights.set(key, highlight);
    for (const row of root.querySelectorAll<HTMLElement>("[data-line]")) {
      const line = row.textContent;
      if (!line?.includes(word)) continue;
      const hits = [];
      for (const match of line.matchAll(/[\p{L}\p{N}\p{M}_$]+/gu)) {
        if (match[0] === word) hits.push({ start: match.index, end: match.index + word.length });
      }
      registerTextMatches(row, hits, highlight, this.#registered);
    }
  }
}

function highlightResults(
  container: HTMLElement,
  matches: readonly ProjectContentMatch[],
  current: number | null,
) {
  const view = container.ownerDocument.defaultView;
  if (!view?.CSS.highlights || !view.Highlight || !matches.length) return;
  const root = container.shadowRoot ?? container;
  const registered: [Highlight, StaticRange][] = [];
  for (const match of matches) {
    const row = root.querySelector<HTMLElement>(`[data-line="${match.lineNumber}"]`);
    if (!row?.textContent?.startsWith(match.lineContent)) continue;
    const key = match.lineNumber === current ? "t3-project-active" : "t3-project-match";
    let highlight = view.CSS.highlights.get(key);
    if (!highlight) {
      highlight = new view.Highlight();
      highlight.priority = 1;
      view.CSS.highlights.set(key, highlight);
    }
    registerTextMatches(row, match.matchRanges, highlight, registered);
  }
  return () => {
    for (const [highlight, range] of registered) highlight.delete(range);
  };
}

const REVEAL_MAX_ATTEMPTS = 30;
/** Hold the reveal target against late focus/restoration scroll resets. */
const REVEAL_GUARD_FRAMES = 20;
const REVEAL_GUARD_TOLERANCE_PX = 2;

interface FileRevealState {
  clearHighlights?: (() => void) | undefined;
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

const codeScrollPositions =
  createPositionMemory<Pick<FileRevealState, "scrollTop" | "handledRequestId">>();

export function useFileLineReveal(
  relativePath: string | null,
  positionKey: string | null,
  revealLine: number | null,
  revealRequestId: number,
  matches?: readonly ProjectContentMatch[],
): (scroller: "virtualizer" | "codeView", complete?: boolean) => FilePostRender {
  const [revealStatesByPath] = useState(() => new Map<string, FileRevealState>());

  return (scroller, complete) => (fileContainer, instance, phase) => {
    if (relativePath === null) return;

    const stateKey = positionKey ?? relativePath;
    const existingState = revealStatesByPath.get(stateKey);
    const saved = existingState ?? codeScrollPositions.get(positionKey);
    const state: FileRevealState = existingState ?? {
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

    const cancelPendingReveal = () => {
      if (state.frameId !== null) {
        cancelAnimationFrame(state.frameId);
        state.frameId = null;
      }
      state.cancelGuard?.();
      if (state.restoreFrameId !== null) {
        cancelAnimationFrame(state.restoreFrameId);
        state.restoreFrameId = null;
      }
    };

    const scrollContainer = fileContainer.closest<HTMLElement>(".file-preview-virtualizer");

    state.clearHighlights?.();
    state.clearHighlights = undefined;
    if (phase === "unmount") {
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

    const contents = instance.file?.contents;
    const targetLine = resolveRevealLine(contents, revealLine, complete);
    updateFileLinkReveal(fileContainer, targetLine);
    if (matches?.[0]?.path === relativePath)
      state.clearHighlights = highlightResults(fileContainer, matches, targetLine);

    if (!(instance instanceof VirtualizedFile)) return;

    if (state.latestRequestId !== revealRequestId) {
      cancelPendingReveal();
      state.latestRequestId = revealRequestId;
      state.handledRequestId = null;
    }

    if (scrollContainer && state.scrollContainer !== scrollContainer) {
      state.scrollContainer = scrollContainer;
      const savedScrollTop = state.scrollTop;
      // A pending line reveal owns the scroll position.
      if (
        savedScrollTop > 0 &&
        (revealLine === null || state.handledRequestId === revealRequestId)
      ) {
        const restoreScroll = (attempt: number) => {
          state.restoreFrameId = requestAnimationFrame(() => {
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

    if (revealLine === null) {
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

    const resolveScrollTarget = (line: number): number | null => {
      const linePosition = instance.getLinePosition(line);
      if (!linePosition) return null;

      const scrollContainerRect = scrollContainer.getBoundingClientRect();
      const fileTop =
        scrollContainer.scrollTop +
        fileContainer.getBoundingClientRect().top -
        scrollContainerRect.top;
      const root = fileContainer.shadowRoot ?? fileContainer;
      const renderedLineElement = root.querySelector<HTMLElement>(`[data-line="${line}"]`);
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
      const view = scrollContainer.ownerDocument.defaultView ?? window;
      const cancelGuard = () => {
        if (guardFrameId !== null) {
          cancelAnimationFrame(guardFrameId);
          guardFrameId = null;
        }
        scrollContainer.removeEventListener("wheel", cancelGuard);
        scrollContainer.removeEventListener("touchstart", cancelGuard);
        scrollContainer.removeEventListener("pointerdown", cancelGuard, true);
        view.removeEventListener("keydown", cancelGuard, true);
        if (state.cancelGuard === cancelGuard) state.cancelGuard = null;
      };
      scrollContainer.addEventListener("wheel", cancelGuard, { passive: true });
      scrollContainer.addEventListener("touchstart", cancelGuard, { passive: true });
      // Capture gutter pointer events before Pierre stops propagation so comments can cancel the reveal
      // guard.
      scrollContainer.addEventListener("pointerdown", cancelGuard, {
        passive: true,
        capture: true,
      });
      view.addEventListener("keydown", cancelGuard, true);
      const holdTarget = () => {
        guardFrameId = null;
        framesLeft -= 1;
        if (framesLeft <= 0 || !scrollContainer.isConnected) {
          cancelGuard();
          return;
        }
        // CodeView's file element holds only its mounted rows, so only a mounted row places the line.
        const targetTop =
          scroller === "codeView" &&
          !(fileContainer.shadowRoot ?? fileContainer).querySelector(`[data-line="${line}"]`)
            ? null
            : resolveScrollTarget(line);
        if (
          targetTop !== null &&
          Math.abs(scrollContainer.scrollTop - targetTop) > REVEAL_GUARD_TOLERANCE_PX
        ) {
          scrollContainer.scrollTop = targetTop;
        }
        if (scroller === "codeView") state.revealedScrollTop = scrollContainer.scrollTop;
        guardFrameId = requestAnimationFrame(holdTarget);
      };
      guardFrameId = requestAnimationFrame(holdTarget);
      state.cancelGuard = cancelGuard;
    };

    const scheduleReveal = (attempt: number) => {
      state.frameId = requestAnimationFrame(() => {
        state.frameId = null;
        if (state.latestRequestId !== revealRequestId || !fileContainer.isConnected) {
          return;
        }

        // Wait for contents and metrics; missing data would clamp fresh-mount reveals to line 1 and mark them
        // handled.
        const currentContents = instance.file?.contents;
        const line = resolveRevealLine(currentContents, revealLine, complete);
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
        updateFileLinkReveal(fileContainer, line);

        state.handledRequestId = revealRequestId;
        if (scroller === "codeView") {
          // That window's geometry cannot place the line, so the viewer scrolls to it.
          // It centers its estimate of the line, and rows it mounts on arrival can still move it.
          instance.scrollToLine(line, "center", (result) => {
            if (result !== "settled") return;
            state.revealedScrollTop = scrollContainer.scrollTop;
            guardScrollTarget(line);
          });
          return;
        }
        scrollContainer.scrollTop = targetTop;
        guardScrollTarget(line);
      });
    };

    scheduleReveal(0);
  };
}
