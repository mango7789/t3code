import { LineJump, isLineJumpShortcut } from "./fileSurfaceChrome";
import { RecordLineJump } from "./fileNavigation";
import { getFiletypeFromFileName } from "@pierre/diffs";
import { Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { HighlightedTokens } from "../chat/HighlightedTokens";
import { SourceDecorations, sourceStructure } from "./sourceDecorations";
import type { FileFolding } from "./fileFolding";
import type { ChangeBlock } from "./useGitGutter";

function firstVisibleRow(rows: HTMLElement[], top: number) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  return rows[lo];
}

function findRow(rows: HTMLElement[], line: number) {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const current = Number(rows[mid]!.dataset.line);
    if (current === line) return rows[mid];
    if (current < line) lo = mid + 1;
    else hi = mid - 1;
  }
  return undefined;
}

function visibleScope(source: FileFolding["source"], first?: HTMLElement) {
  if (!first) return null;
  let block = source.parents[Number(first.dataset.line)];
  while (block && !block.scope) block = block.parent;
  return block ? (source.ranges.get(block.start) ?? null) : null;
}

interface ReadingPosition {
  lines: readonly string[];
  line: number;
  offset: number;
}

function shiftedLine(previous: ReadingPosition, source: FileFolding["source"]) {
  const delta = source.lines.length - previous.lines.length;
  const line = previous.line + delta;
  if (!delta || Math.min(line, previous.line) <= source.unchanged) return;
  // Move only when the text from the reading position to EOF is unchanged.
  for (let i = previous.line - 1; i < previous.lines.length; i++) {
    if (previous.lines[i] !== source.lines[i + delta]) return;
  }
  return line;
}

// Bound paint work by the height of the map, even for a file with millions of lines.
function paintMap(
  canvas: HTMLCanvasElement,
  folding: FileFolding,
  changes: readonly ChangeBlock[] | undefined,
  theme: "light" | "dark",
  previous: readonly string[] | undefined,
) {
  const { lines } = folding.source;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  if (!previous) ctx.clearRect(0, 0, width, height);
  const visible = lines.length - folding.hidden.size;
  // A two-pixel row pitch leaves a gap between strokes even in very long files.
  const samples = Math.min(visible, Math.max(1, Math.floor(height / 4)));
  const step = height / samples;
  const column = (width - 16) / 88;
  ctx.fillStyle = (canvas.ownerDocument.defaultView ?? window).getComputedStyle(canvas).color;

  let offset = 0;
  const iterator = folding.hidden.blocks.values();
  let next = iterator.next();
  for (let i = 0; i < samples; i++) {
    let index = Math.floor((i * visible) / samples) + offset;
    while (!next.done && index >= next.value.start) {
      const size = next.value.end - next.value.start;
      offset += size;
      index += size;
      next = iterator.next();
    }
    const y = Math.round(i * step);
    if (previous) {
      if (previous[index] === lines[index]) continue;
      ctx.clearRect(0, y, width, 2);
    }
    const text = lines[index]!.slice(0, 88).replaceAll("\t", "    ").slice(0, 88);
    const indent = text.search(/\S/);
    if (indent < 0) continue;
    ctx.globalAlpha = indent === 0 ? 0.58 : 0.36;
    for (const word of text.matchAll(/\S+/g)) {
      ctx.fillRect(8 + word.index * column, y, word[0].length * column, 2);
    }
  }
  if (!changes?.length) return;
  const targets = new Uint32Array(height);
  const colors =
    theme === "dark"
      ? { added: "#73c991", modified: "#55adf3", deleted: "#ff7468" }
      : { added: "#248345", modified: "#087ac2", deleted: "#c92f26" };
  // Changes and folds are ordered. Project hidden edits onto the fold header.
  let foldIndex = 0;
  let skipped = 0;
  const row = (line: number) => {
    while (foldIndex < folding.hidden.blocks.length) {
      const fold = folding.hidden.blocks[foldIndex]!;
      if (line <= fold.end) return Math.min(line, fold.start) - skipped;
      skipped += fold.end - fold.start;
      foldIndex++;
    }
    return line - skipped;
  };
  for (const change of changes) {
    const top = Math.max(
      0,
      Math.min(height - 8, Math.floor(((row(change.start) - 1) * height) / visible)),
    );
    const bottom = Math.ceil((row(change.end) * height) / visible);
    const size = Math.max(8, bottom - top);
    targets.fill(change.start, top, top + size);
    ctx.fillStyle = colors[change.kind];
    ctx.globalAlpha = 0.34;
    ctx.fillRect(0, top, width, size);
    ctx.globalAlpha = 1;
    ctx.fillRect(0, top, 10, size);
  }
  return targets;
}

function alignStickyScope(
  container: HTMLElement | null,
  rows: HTMLElement[],
  button: HTMLButtonElement | null,
  first?: HTMLElement,
) {
  if (!container || !button) return;
  const view = container.ownerDocument.defaultView;
  if (!view) return;
  const row = first ?? firstVisibleRow(rows, container.getBoundingClientRect().top) ?? rows[0];
  if (!row) return;
  const root = row.getRootNode();
  const queryRoot = root instanceof ShadowRoot || root instanceof Document ? root : null;
  const cell =
    queryRoot?.querySelector<HTMLElement>(`[data-column-number="${row.dataset.line}"]`) ??
    queryRoot?.querySelector<HTMLElement>("[data-column-number]");
  const gutterBox = cell?.closest<HTMLElement>("[data-gutter]") ?? cell;
  if (!gutterBox || !cell) return;
  const buttonRect = button.getBoundingClientRect();
  const gutterRect = gutterBox.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (!rowRect.width && !gutterRect.width) return;
  const cellRect = cell.getBoundingClientRect();
  const cellStyle = view.getComputedStyle(cell);
  const rowStyle = view.getComputedStyle(row);
  const cellInsetRight =
    (Number.parseFloat(cellStyle.paddingRight) || 0) +
    (Number.parseFloat(cellStyle.borderRightWidth) || 0);
  const gutterWidth = Math.max(0, gutterRect.right - buttonRect.left);
  const numberPadRight = Math.max(0, gutterRect.right - cellRect.right + cellInsetRight);
  const codeStart = rowRect.left + (Number.parseFloat(rowStyle.paddingLeft) || 0);
  const codeOffset = codeStart - (buttonRect.left + gutterWidth);
  button.style.setProperty("--sticky-gutter-w", `${gutterWidth}px`);
  button.style.setProperty("--sticky-gutter-pr", `${numberPadRight}px`);
  button.style.setProperty("--sticky-code-x", `${codeOffset}px`);
  if (rowStyle.tabSize) button.style.setProperty("--sticky-tab-size", rowStyle.tabSize);
}

// The map and the editor share a gutter. Keep the scroller itself full width so
// its scrollbar stays at the edge and a hidden map gives all the space back.
export const SOURCE_PANE_CLASS =
  "relative flex min-h-0 min-w-0 flex-1 [--source-map-width:clamp(40px,10%,88px)] [--source-map-gutter:calc(var(--source-map-width)+--spacing(3))] [&:has(>[data-source-map]:not([hidden]))>.file-preview-virtualizer]:pr-(--source-map-gutter)";

export function SourceTools({
  fileName,
  changes,
  theme,
  container,
  folding,
  mirror,
  focusEditor,
}: {
  fileName: string;
  changes?: readonly ChangeBlock[];
  theme: "light" | "dark";
  container: HTMLElement | null;
  folding: FileFolding;
  mirror?: boolean | undefined;
  focusEditor?: (line?: number, character?: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const sticky = useRef<HTMLButtonElement>(null);
  const targets = useRef<Uint32Array | undefined>(undefined);
  const drag = useRef<{
    pointerId: number;
    offset: number;
    y: number;
    frame: number | null;
  } | null>(null);
  const [scope, setScope] = useState<ReturnType<typeof visibleScope>>(null);
  const header = scope?.header.trimEnd().slice(0, 4096) ?? "";
  const [jump, setJump] = useState<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aligns sticky scope columns with Pierre's mounted gutter and code line on appearance
  useLayoutEffect(() => {
    if (!scope || jump !== null) return;
    alignStickyScope(container, folding.rows, sticky.current);
  }, [scope, jump, container, folding]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a rebuilt scroller may replace the drag target before pointer capture ends
  useEffect(() => {
    const view = container?.ownerDocument.defaultView;
    return () => {
      const active = drag.current;
      if (active && active.frame !== null) view?.cancelAnimationFrame(active.frame);
      drag.current = null;
    };
  }, [container]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- virtualized rows and scroll metrics are owned by Pierre
  useEffect(() => {
    const map = canvas.current;
    const slider = thumb.current;
    const rail = map?.parentElement;
    const view = container?.ownerDocument.defaultView;
    if (!container || !map || !slider || !rail || !view) return;
    let frame = 0;
    let attachedShadow: ShadowRoot | null = null;
    let previousSource: FileFolding["source"] | undefined;
    let previousHidden: FileFolding["hidden"] | undefined;
    let previousScope: ReturnType<typeof visibleScope> | undefined;
    let layoutGeneration = 0;
    let reading: ReadingPosition | undefined;
    let pending:
      | (ReadingPosition & { attempts: number; waitLayout?: number; waitFrames?: number })
      | undefined;
    const syncPending = () => {
      if (!mirror) return;
      if (folding.target !== null) {
        pending = undefined;
        return;
      }
      if (pending && pending.lines !== folding.source.lines) {
        const line = shiftedLine(pending, folding.source);
        pending =
          line && !folding.hidden.has(line)
            ? { lines: folding.source.lines, line, offset: pending.offset, attempts: 0 }
            : undefined;
      } else if (!pending && reading && reading.lines !== folding.source.lines) {
        const line = shiftedLine(reading, folding.source);
        if (line && !folding.hidden.has(line)) {
          pending = { lines: folding.source.lines, line, offset: reading.offset, attempts: 0 };
        }
      }
    };
    const syncShadowScroll = () => {
      const shadow = container.querySelector("diffs-container")?.shadowRoot ?? null;
      if (shadow === attachedShadow) return;
      attachedShadow?.removeEventListener("scroll", schedule, true);
      attachedShadow = shadow;
      attachedShadow?.addEventListener("scroll", schedule, { passive: true, capture: true });
    };
    const update = () => {
      frame = 0;
      syncShadowScroll();
      const { scrollHeight, clientHeight, clientWidth, scrollTop } = container;
      syncPending();
      const track = scrollTop > 0 || pending !== undefined;
      const top = track ? container.getBoundingClientRect().top : 0;
      const first = track ? firstVisibleRow(folding.rows, top) : undefined;
      if (mirror) {
        if (pending) {
          const target = findRow(folding.rows, pending.line);
          if (!target && pending.waitLayout === layoutGeneration) {
            pending.waitFrames = (pending.waitFrames ?? 0) + 1;
            if (pending.waitFrames <= 4) return;
          }
          delete pending.waitLayout;
          delete pending.waitFrames;
          let shift: number | undefined;
          if (target) {
            shift = target.getBoundingClientRect().top - top - pending.offset;
          } else if (first && folding.linePosition) {
            const targetPos = folding.linePosition(pending.line);
            const firstPos = folding.linePosition(Number(first.dataset.line));
            if (targetPos && firstPos) {
              shift =
                first.getBoundingClientRect().top -
                top -
                pending.offset +
                (targetPos.top - firstPos.top);
            }
          }
          const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
          const nextScrollTop =
            shift === undefined
              ? scrollTop
              : Math.max(0, Math.min(maxScrollTop, scrollTop + shift));
          if (
            shift !== undefined &&
            pending.attempts < 6 &&
            Math.abs(nextScrollTop - scrollTop) >= 0.5
          ) {
            pending.attempts++;
            if (!target) pending.waitLayout = layoutGeneration;
            container.scrollTop = nextScrollTop;
            schedule();
            return;
          }
          pending = undefined;
        }
        reading =
          scrollTop > 0 && first
            ? {
                lines: folding.source.lines,
                line: Number(first.dataset.line),
                offset: first.getBoundingClientRect().top - top,
              }
            : undefined;
      }
      const active = scrollTop > 0 ? visibleScope(folding.source, first) : null;
      if (previousScope !== active) {
        previousScope = active;
        setScope(active);
      }
      if (active) alignStickyScope(container, folding.rows, sticky.current, first);
      const shown =
        clientWidth >= 300 &&
        clientHeight > 0 &&
        scrollHeight > clientHeight * 1.35 &&
        folding.source.lines.length > 1;
      if (rail.hidden === shown) rail.hidden = !shown;
      if (!shown) return;
      const railHeight = rail.clientHeight;
      if (!railHeight) return;
      const height = railHeight * 2;
      if (
        height !== map.height ||
        previousSource !== folding.source ||
        previousHidden !== folding.hidden
      ) {
        // A same-line edit leaves the sample grid intact. Git markers overlay multiple
        // strokes, so redraw those maps as a whole.
        const previous =
          height === map.height &&
          previousHidden === folding.hidden &&
          previousSource?.lines.length === folding.source.lines.length &&
          !changes?.length
            ? previousSource.lines
            : undefined;
        if (height !== map.height) map.height = height;
        targets.current = paintMap(map, folding, changes, theme, previous);
        previousSource = folding.source;
        previousHidden = folding.hidden;
      }
      // Leave room to drag even when the editor is very short.
      const minimum = Math.min(railHeight / 3, Math.max(44, railHeight * 0.16));
      const size = Math.round(Math.max(minimum, (railHeight * clientHeight) / scrollHeight));
      const progress = Math.max(0, Math.min(1, scrollTop / (scrollHeight - clientHeight)));
      slider.style.height = `${size}px`;
      slider.style.transform = `translateY(${progress * (railHeight - size)}px)`;
    };
    const schedule = () => {
      if (!frame) frame = view.requestAnimationFrame(update);
    };
    const clearTarget = () => {
      pending = undefined;
      folding.clearTarget();
    };
    const cancelPending = () => {
      pending = undefined;
    };
    const surface = container.parentElement ?? container;
    const keydown = (event: KeyboardEvent) => {
      if (!isLineJumpShortcut(event)) {
        pending = undefined;
        return;
      }
      pending = undefined;
      event.preventDefault();
      event.stopPropagation();
      setJump(folding.source.lines.length);
    };
    const resize = new view.ResizeObserver(schedule);
    resize.observe(container);
    const unsubscribe = folding.subscribe(() => {
      layoutGeneration = layoutGeneration + 1;
      syncPending();
      schedule();
    });
    container.addEventListener("scroll", schedule, { passive: true });
    container.addEventListener("keydown", keydown, true);
    container.addEventListener("pointerdown", clearTarget, true);
    surface.addEventListener("wheel", cancelPending, { passive: true, capture: true });
    surface.addEventListener("touchstart", cancelPending, { passive: true, capture: true });
    surface.addEventListener("pointerdown", cancelPending, { passive: true, capture: true });
    schedule();
    return () => {
      unsubscribe();
      view.cancelAnimationFrame(frame);
      resize.disconnect();
      attachedShadow?.removeEventListener("scroll", schedule, true);
      attachedShadow = null;
      container.removeEventListener("scroll", schedule);
      container.removeEventListener("keydown", keydown, true);
      container.removeEventListener("pointerdown", clearTarget, true);
      surface.removeEventListener("wheel", cancelPending, true);
      surface.removeEventListener("touchstart", cancelPending, true);
      surface.removeEventListener("pointerdown", cancelPending, true);
    };
  }, [container, folding, changes, theme, mirror]);

  const recordJump = useContext(RecordLineJump);
  const navigate = (line?: number, character = 0) => {
    if (line !== undefined) recordJump?.(line, undefined, character);
    setJump(null);
    if (line !== undefined && container) folding.scrollTo?.(line, container);
    if (focusEditor) focusEditor(line, character);
    else container?.focus({ preventScroll: true });
  };
  const move = (clientY: number, offset: number) => {
    if (!container || !canvas.current || !thumb.current) return;
    const map = canvas.current;
    const progress =
      (clientY - map.getBoundingClientRect().top - offset) /
      Math.max(1, map.clientHeight - thumb.current.offsetHeight);
    container.scrollTo({
      top: Math.max(0, Math.min(1, progress)) * (container.scrollHeight - container.clientHeight),
    });
  };
  const finishDrag = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drag.current = null;
    if (active.frame !== null) {
      event.currentTarget.ownerDocument.defaultView?.cancelAnimationFrame(active.frame);
    }
    if (event.type === "pointerup" && (active.frame !== null || active.y !== event.clientY))
      move(event.clientY, active.offset);
  };
  return (
    <>
      <div
        hidden
        data-source-map=""
        className="peer group absolute top-1.5 right-2 z-20 h-[45%] max-h-[360px] w-(--source-map-width) overflow-hidden rounded-md text-(--code-foreground) select-none hover:bg-code active:bg-code"
      >
        <canvas
          ref={canvas}
          width={192}
          className="absolute inset-0 size-full cursor-pointer touch-none opacity-80 group-hover:opacity-100"
          aria-hidden="true"
          onPointerDown={(event) => {
            if (!thumb.current || event.button !== 0 || drag.current) return;
            event.preventDefault();
            const map = event.currentTarget;
            const target =
              targets.current?.[
                Math.floor((event.nativeEvent.offsetY * map.height) / map.clientHeight)
              ];
            if (target && event.nativeEvent.offsetX < 8) {
              navigate(target);
              return;
            }
            const { top, bottom, height } = thumb.current.getBoundingClientRect();
            const onThumb = event.clientY >= top && event.clientY <= bottom;
            const offset = onThumb ? event.clientY - top : height / 2;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointerId: event.pointerId, offset, y: event.clientY, frame: null };
            if (!onThumb) move(event.clientY, offset);
          }}
          onPointerMove={(event) => {
            const active = drag.current;
            const view = event.currentTarget.ownerDocument.defaultView;
            if (!active || active.pointerId !== event.pointerId || !view) return;
            active.y = event.clientY;
            if (active.frame !== null) return;
            active.frame = view.requestAnimationFrame(() => {
              active.frame = null;
              if (drag.current === active) move(active.y, active.offset);
            });
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onWheel={(event) => {
            if (container) container.scrollBy({ top: event.deltaY });
          }}
        />
        <div
          ref={thumb}
          className="pointer-events-none absolute inset-x-0 top-0 rounded-md bg-current/15 after:absolute after:inset-y-1 after:right-0.5 after:w-[3px] after:rounded-full after:bg-current/65 group-hover:bg-current/20 group-active:bg-current/25"
        />
      </div>
      {scope && jump === null && (
        <button
          ref={sticky}
          type="button"
          data-sticky-scope=""
          onClick={() => navigate(scope.start)}
          className="absolute inset-x-0 top-0 z-10 flex h-6 items-center overflow-hidden border-b border-border/60 bg-code pr-(--source-map-gutter) text-left font-mono text-foreground shadow-xs peer-[[hidden]]:pr-2"
        >
          <span
            data-sticky-scope-gutter=""
            className="box-border shrink-0 bg-code text-right text-muted-foreground"
            style={{
              width: `var(--sticky-gutter-w, calc(${String(folding.source.lines.length).length}ch + 1.75rem))`,
              paddingRight: "var(--sticky-gutter-pr, 0.75rem)",
            }}
          >
            {scope.start}
          </span>
          <span className="min-w-0 flex-1 overflow-hidden">
            <span
              data-sticky-scope-code=""
              className="inline-block whitespace-pre"
              style={{
                tabSize: "var(--sticky-tab-size, var(--diffs-tab-size, 2))",
                transform: "translateX(var(--sticky-code-x, 1ch))",
              }}
            >
              <RenderErrorBoundary fallback={header} resetKeys={[fileName, header, theme]}>
                <Suspense fallback={header}>
                  <span
                    ref={(node) => {
                      if (!node) return;
                      const decorations = new SourceDecorations();
                      decorations.paint([node], sourceStructure(header), fileName);
                      return () => decorations.clear();
                    }}
                  >
                    <HighlightedTokens
                      code={header}
                      language={getFiletypeFromFileName(fileName)}
                      theme={theme}
                    />
                  </span>
                </Suspense>
              </RenderErrorBoundary>
            </span>
          </span>
        </button>
      )}
      {jump !== null && (
        <LineJump
          count={jump}
          lines={focusEditor ? folding.source.lines : undefined}
          onDismiss={() => setJump(null)}
          onJump={navigate}
        />
      )}
    </>
  );
}
