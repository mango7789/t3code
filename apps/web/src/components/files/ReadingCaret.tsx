import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import { useClientSettings } from "~/hooks/useSettings";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";

function endpoint(selection: Selection, root: ShadowRoot | null) {
  const range =
    root && selection.getComposedRanges
      ? selection.getComposedRanges({ shadowRoots: [root] })[0]
      : selection.rangeCount
        ? selection.getRangeAt(0)
        : null;
  if (!range) return null;
  const backward = selection.direction === "backward";
  const node = backward ? range.startContainer : range.endContainer;
  const offset = backward ? range.startOffset : range.endOffset;
  const row = (isElementOfAnyWindow(node) ? node : node.parentElement)?.closest<HTMLElement>(
    "[data-line],[data-source-cell]",
  );
  return row ? { row, node, offset, collapsed: range.collapsed } : null;
}

// A native, non-editable selection keeps the browser's line wrapping and grapheme navigation.
export function ReadingCaret({
  container,
  plain,
  scrollScale = 1,
}: {
  container: HTMLElement | null | RefObject<HTMLElement | null>;
  plain?: boolean;
  scrollScale?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const style = useClientSettings((settings) => settings.codeCursorStyle);
  const scrollDistance = useEffectEvent(
    (delta: number) => Math.sign(delta) * Math.ceil(Math.abs(delta) * scrollScale),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirror the focused document selection as virtual rows move
  useEffect(() => {
    const scroller = container && "current" in container ? container.current : container;
    const caret = ref.current;
    if (!scroller || !caret) return;
    const doc = scroller.ownerDocument;
    const view = doc.defaultView!;
    let frame = 0;
    const textLeft = (row: HTMLElement, bounds: DOMRect) =>
      plain
        ? (row.previousElementSibling?.getBoundingClientRect().right ?? bounds.left)
        : bounds.left;
    const current = () => {
      if (doc.activeElement !== scroller) return null;
      const root = plain ? null : scroller.querySelector("diffs-container")?.shadowRoot;
      const selection = doc.getSelection();
      if (!selection || (!root && !plain)) return null;
      const point = endpoint(selection, root ?? null);
      return point && (root ?? scroller).contains(point.row) ? { ...point, selection } : null;
    };
    const draw = () => {
      frame = 0;
      const point = current();
      if (!point || !point.collapsed) {
        caret.hidden = true;
        return;
      }
      const { node, offset, row } = point;
      const range = doc.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const rect = range.getClientRects()[0];
      const bounds = scroller.getBoundingClientRect();
      const fallback = rect ?? row.getBoundingClientRect();
      const x = rect?.left ?? fallback.left + parseFloat(view.getComputedStyle(row).paddingLeft);
      const y = rect?.top ?? fallback.top;
      const height = rect?.height || fallback.height;
      caret.hidden =
        y < bounds.top ||
        y + height > bounds.bottom ||
        x < textLeft(row, bounds) ||
        x >= bounds.right;
      if (caret.hidden) return;
      const parent = caret.offsetParent?.getBoundingClientRect() ?? bounds;
      caret.style.height = height + "px";
      caret.style.transform = `translate(${x - parent.left}px,${y - parent.top}px)`;
    };
    const schedule = () => {
      if (!frame && (!caret.hidden || doc.activeElement === scroller))
        frame = view.requestAnimationFrame(draw);
    };
    const resetBlink = () => {
      if (!caret.hidden) {
        for (const animation of caret.getAnimations()) animation.currentTime = 0;
      }
      schedule();
    };
    const move = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return;
      const key = event.key;
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) return;
      const point = current();
      if (!point) return;
      event.preventDefault();
      event.stopPropagation();
      const { selection, node, offset } = point;
      selection.modify(
        event.shiftKey ? "extend" : "move",
        key === "ArrowUp" || key === "ArrowLeft" ? "backward" : "forward",
        key === "ArrowUp" || key === "ArrowDown" ? "line" : "character",
      );
      const next = current();
      if (!next) {
        if (event.shiftKey) selection.extend(node, offset);
        else selection.collapse(node, offset);
      } else {
        const range = doc.createRange();
        range.setStart(next.node, next.offset);
        range.collapse(true);
        const rect = range.getClientRects()[0] ?? next.row.getBoundingClientRect();
        const bounds = scroller.getBoundingClientRect();
        const left = textLeft(next.row, bounds);
        if (rect.left < left || rect.right + 8 > bounds.right) {
          let horizontal = plain ? scroller : next.row.parentElement;
          while (
            horizontal &&
            horizontal !== scroller &&
            horizontal.scrollWidth <= horizontal.clientWidth
          ) {
            horizontal = horizontal.parentElement;
          }
          (horizontal ?? scroller).scrollLeft +=
            rect.left < left ? Math.floor(rect.left - left) : rect.right + 8 - bounds.right;
        }
        if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
          scroller.scrollTop += scrollDistance(
            rect.top < bounds.top ? rect.top - bounds.top : rect.bottom - bounds.bottom,
          );
        }
      }
      schedule();
    };
    const resize = new view.ResizeObserver(schedule);
    resize.observe(scroller);
    scroller.addEventListener("keydown", move, true);
    scroller.addEventListener("scroll", schedule, true);
    scroller.addEventListener("focusin", schedule);
    scroller.addEventListener("focusout", schedule);
    doc.addEventListener("selectionchange", resetBlink);
    scroller.addEventListener("pointerdown", resetBlink);
    schedule();
    return () => {
      resize.disconnect();
      view.cancelAnimationFrame(frame);
      scroller.removeEventListener("keydown", move, true);
      scroller.removeEventListener("scroll", schedule, true);
      scroller.removeEventListener("focusin", schedule);
      scroller.removeEventListener("focusout", schedule);
      doc.removeEventListener("selectionchange", resetBlink);
      scroller.removeEventListener("pointerdown", resetBlink);
    };
  }, [container, plain]);
  return (
    <span
      ref={ref}
      hidden
      aria-hidden="true"
      data-reading-caret={style}
      className={`pointer-events-none absolute top-0 left-0 z-1 font-mono text-(length:--diffs-font-size) ${style === "block" ? "w-[1ch] rounded-xs bg-white/90 mix-blend-difference" : "w-[2px] bg-(--code-foreground)"}`}
    />
  );
}
