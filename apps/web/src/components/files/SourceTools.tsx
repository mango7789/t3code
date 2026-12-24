import { RecordLineJump } from "./fileNavigation";
import { getFiletypeFromFileName } from "@pierre/diffs";
import { useGT } from "gt-react";
import { Suspense, useContext, useEffect, useRef, useState } from "react";
import { Input } from "~/components/ui/input";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { HighlightedTokens } from "../chat/HighlightedTokens";
import { SourceDecorations, sourceStructure } from "./sourceDecorations";
import type { FileFolding } from "./fileFolding";
import type { ChangeBlock } from "./useGitGutter";

function visibleScope(folding: FileFolding, top: number) {
  const { rows, source } = folding;
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  const first = rows[lo];
  if (!first) return null;
  let block = source.parents[Number(first.dataset.line)];
  while (block && !block.scope) block = block.parent;
  return block ? (source.ranges.get(block.start) ?? null) : null;
}

// Bound paint work by the height of the map, even for a file with millions of lines.
function paintMap(
  canvas: HTMLCanvasElement,
  folding: FileFolding,
  changes: readonly ChangeBlock[] | undefined,
  theme: "light" | "dark",
) {
  const { lines } = folding.source;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const visible = lines.length - folding.hidden.size;
  // A two-pixel row pitch leaves a gap between strokes even in very long files.
  const samples = Math.min(visible, Math.max(1, Math.floor(height / 4)));
  const step = height / samples;
  const column = (width - 16) / 88;
  ctx.fillStyle = getComputedStyle(canvas).color;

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
    const text = lines[index]!.slice(0, 88).replaceAll("\t", "    ").slice(0, 88);
    const indent = text.search(/\S/);
    if (indent < 0) continue;
    ctx.globalAlpha = indent === 0 ? 0.58 : 0.36;
    for (const word of text.matchAll(/\S+/g)) {
      ctx.fillRect(8 + word.index * column, Math.round(i * step), word[0].length * column, 2);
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

export function SourceTools({
  fileName,
  changes,
  theme,
  container,
  folding,
  focusEditor,
}: {
  fileName: string;
  changes?: readonly ChangeBlock[];
  theme: "light" | "dark";
  container: HTMLElement | null;
  folding: FileFolding;
  focusEditor?: (line?: number) => void;
}) {
  const gt = useGT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const targets = useRef<Uint32Array | undefined>(undefined);
  const drag = useRef<number | null>(null);
  const [scope, setScope] = useState<ReturnType<typeof visibleScope>>(null);
  const header = scope?.header.trim().slice(0, 4096) ?? "";
  const [jump, setJump] = useState<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- virtualized rows and scroll metrics are owned by Pierre
  useEffect(() => {
    const map = canvas.current;
    const slider = thumb.current;
    const rail = map?.parentElement;
    const view = container?.ownerDocument.defaultView;
    if (!container || !map || !slider || !rail || !view) return;
    let frame = 0;
    let previousSource: FileFolding["source"] | undefined;
    let previousHidden: FileFolding["hidden"] | undefined;
    let previousScope: ReturnType<typeof visibleScope> | undefined;
    const update = () => {
      frame = 0;
      const { scrollHeight, clientHeight, scrollTop } = container;
      const active =
        scrollTop > 0 ? visibleScope(folding, container.getBoundingClientRect().top) : null;
      if (previousScope !== active) {
        previousScope = active;
        setScope(active);
      }
      const shown =
        clientHeight > 0 && scrollHeight > clientHeight * 1.35 && folding.source.lines.length > 1;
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
        map.height = height;
        targets.current = paintMap(map, folding, changes, theme);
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
      folding.clearTarget();
    };
    const keydown = (event: KeyboardEvent) => {
      if (
        !event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "g" ||
        event.isComposing
      )
        return;
      if (
        event
          .composedPath()
          .some(
            (node) =>
              isElementOfAnyWindow(node) &&
              node.matches("input,textarea,[data-search-panel],[data-diff-comment-annotation]"),
          )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      setJump(folding.source.lines.length);
    };
    const resize = new view.ResizeObserver(schedule);
    resize.observe(container);
    const unsubscribe = folding.subscribe(schedule);
    container.addEventListener("scroll", schedule, { passive: true });
    container.addEventListener("keydown", keydown, true);
    container.addEventListener("pointerdown", clearTarget, true);
    schedule();
    return () => {
      unsubscribe();
      view.cancelAnimationFrame(frame);
      resize.disconnect();
      container.removeEventListener("scroll", schedule);
      container.removeEventListener("keydown", keydown, true);
      container.removeEventListener("pointerdown", clearTarget, true);
    };
  }, [container, folding, changes, theme]);

  const recordJump = useContext(RecordLineJump);
  const navigate = (line?: number) => {
    if (line !== undefined) recordJump?.(line);
    setJump(null);
    if (line !== undefined && container) folding.scrollTo?.(line, container);
    if (focusEditor) focusEditor(line);
    else container?.focus({ preventScroll: true });
  };
  const move = (clientY: number) => {
    if (!container || !canvas.current || !thumb.current || drag.current === null) return;
    const map = canvas.current;
    const progress =
      (clientY - map.getBoundingClientRect().top - drag.current) /
      Math.max(1, map.clientHeight - thumb.current.offsetHeight);
    container.scrollTo({
      top: Math.max(0, Math.min(1, progress)) * (container.scrollHeight - container.clientHeight),
    });
  };
  const label = gt`Go to line`;
  return (
    <>
      <div
        hidden
        data-source-map=""
        className="peer group absolute top-1.5 right-2 z-20 h-[45%] max-h-[360px] w-[clamp(56px,14%,104px)] overflow-hidden rounded-md text-(--code-foreground) select-none hover:bg-code active:bg-code"
      >
        <canvas
          ref={canvas}
          width={192}
          className="absolute inset-0 size-full cursor-pointer touch-none opacity-80 group-hover:opacity-100"
          aria-hidden="true"
          onPointerDown={(event) => {
            if (!thumb.current || event.button !== 0) return;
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
            drag.current = onThumb ? event.clientY - top : height / 2;
            event.currentTarget.setPointerCapture(event.pointerId);
            if (!onThumb) move(event.clientY);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event.clientY);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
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
          type="button"
          data-sticky-scope=""
          onClick={() => navigate(scope.start)}
          className="absolute inset-x-0 top-0 z-10 flex h-6 items-center gap-6.75 border-b border-border/60 bg-code pr-28 pl-2.5 text-left font-mono text-foreground shadow-xs peer-[[hidden]]:pr-2"
        >
          <span
            className="shrink-0 text-right text-muted-foreground"
            style={{ width: `${String(folding.source.lines.length).length}ch` }}
          >
            {scope.start}
          </span>
          <span className="truncate whitespace-pre">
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
        </button>
      )}
      {jump !== null && (
        <div className="absolute top-1 right-2 z-20 w-44 max-w-full rounded-md border border-border bg-popover p-1 shadow-md">
          <Input
            nativeInput
            autoFocus
            size="sm"
            inputMode="numeric"
            type="text"
            aria-label={label}
            placeholder={`${label} · 1–${jump}`}
            onBlur={() => setJump(null)}
            onChange={(event) => event.currentTarget.removeAttribute("aria-invalid")}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              event.stopPropagation();
              if (event.key === "Escape") navigate();
              if (event.key !== "Enter") return;
              event.preventDefault();
              const text = event.currentTarget.value.trim();
              if (
                /^\d+$/.test(text) &&
                Number(text) > 0 &&
                Number(text) <= folding.source.lines.length
              )
                navigate(Number(text));
              else event.currentTarget.setAttribute("aria-invalid", "true");
            }}
          />
        </div>
      )}
    </>
  );
}
