import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { Input } from "~/components/ui/input";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import type { FileFolding } from "./fileFolding";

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
function paintMap(canvas: HTMLCanvasElement, folding: FileFolding) {
  const { lines } = folding.source;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const visible = lines.length - folding.hidden.size;
  const samples = Math.min(visible, Math.floor(height / 2));
  const step = height / samples;

  let offset = 0;
  const iterator = folding.hiddenBlocks.values();
  let next = iterator.next();
  for (let i = 0; i < samples; i++) {
    let index = Math.floor((i * visible) / samples) + offset;
    while (!next.done && index >= next.value.start) {
      const size = next.value.end - next.value.start;
      offset += size;
      index += size;
      next = iterator.next();
    }
    const text = lines[index]!.slice(0, 120).replaceAll("\t", "    ");
    const indent = text.search(/\S/);
    if (indent < 0) continue;
    ctx.globalAlpha = indent === 0 ? 0.9 : 0.68;
    ctx.fillStyle = indent === 0 ? "#9284cd" : "#8495a9";
    for (const word of text.matchAll(/\S+/g)) {
      ctx.fillRect(
        6 + word.index * 2.1,
        Math.floor(i * step),
        word[0].length * 1.92,
        Math.max(1, Math.min(3, Math.floor(step * 0.7))),
      );
    }
  }
}

export function SourceTools({
  container,
  folding,
  focusEditor,
}: {
  container: HTMLElement | null;
  folding: FileFolding;
  focusEditor?: (line?: number) => void;
}) {
  const gt = useGT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const [scope, setScope] = useState<ReturnType<typeof visibleScope>>(null);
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
        paintMap(map, folding);
        previousSource = folding.source;
        previousHidden = folding.hidden;
      }
      const size = Math.min(
        railHeight,
        Math.max(12, Math.round((railHeight * clientHeight) / scrollHeight)),
      );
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
    const resize = new view.ResizeObserver(([entry]) => {
      // Leave long lines accessible in a narrow split until the pointer reaches the map.
      if (entry) rail.toggleAttribute("data-compact", entry.contentRect.width < 480);
      schedule();
    });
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
  }, [container, folding]);

  const navigate = (line?: number) => {
    setJump(null);
    if (line !== undefined) folding.scrollTo?.(line);
    if (focusEditor) focusEditor(line);
    else container?.focus({ preventScroll: true });
  };
  const move = (clientY: number) => {
    if (!container || !canvas.current || !thumb.current || drag.current === null) return;
    const bounds = canvas.current.getBoundingClientRect();
    const progress =
      (clientY - bounds.top - drag.current) /
      Math.max(1, bounds.height - thumb.current.offsetHeight);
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
        className="peer group absolute top-1.5 right-2 z-20 h-[30%] max-h-36 w-[clamp(2.5rem,10%,4rem)] overflow-hidden rounded-xs select-none hover:bg-code active:bg-code data-compact:not-hover:not-active:w-2"
      >
        <canvas
          ref={canvas}
          width={160}
          className="absolute inset-0 size-full cursor-pointer touch-none opacity-75 group-hover:opacity-100"
          aria-hidden="true"
          onPointerDown={(event) => {
            if (!thumb.current || event.button !== 0) return;
            event.preventDefault();
            const { top, bottom, height } = thumb.current.getBoundingClientRect();
            drag.current =
              event.clientY >= top && event.clientY <= bottom ? event.clientY - top : height / 2;
            event.currentTarget.setPointerCapture(event.pointerId);
            move(event.clientY);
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
          className="pointer-events-none absolute inset-x-0 top-0 bg-foreground/14 group-hover:bg-foreground/22"
        />
      </div>
      {scope && jump === null && (
        <button
          type="button"
          data-sticky-scope=""
          onClick={() => navigate(scope.start)}
          className="absolute inset-x-0 top-0 z-10 flex h-6 items-center gap-6.75 border-b border-border/60 bg-code pr-20 pl-2.5 text-left font-mono text-(length:--diffs-font-size) text-foreground shadow-xs peer-[[hidden]]:pr-2"
        >
          <span
            className="shrink-0 text-right text-muted-foreground"
            style={{ width: `${String(folding.source.lines.length).length}ch` }}
          >
            {scope.start}
          </span>
          <span className="truncate">{scope.header.trim()}</span>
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
