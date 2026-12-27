import { type PointerEvent, useState } from "react";

export interface ResizeBounds {
  readonly min: number;
  readonly max: number;
}

interface ResizeSession {
  size: number;
  edge: "left" | "right" | "top" | "bottom";
  /** The first `resize` argument is clamped; the second retains pointer intent. */
  bounds: ResizeBounds;
  resize: (size: number, rawSize: number) => number;
  cancelOnInterrupt?: boolean;
  finish?: (size: number, moved: boolean) => void;
  cleanup?: (committed: boolean) => void;
}

function clampToBounds(size: number, bounds: ResizeBounds): number {
  return Math.max(bounds.min, Math.min(bounds.max, size));
}

interface ActiveDrag<T extends HTMLElement> {
  session: ResizeSession;
  target: T;
  view: Window;
  pointerId: number;
  coordinate: "clientX" | "clientY";
  start: number;
  pending: number;
  size: number;
  moved: boolean;
  frame: number | null;
  detach: () => void;
}

function createResizeDrag<T extends HTMLElement>() {
  let drag: ActiveDrag<T> | null = null;

  const flush = () => {
    const active = drag;
    if (!active) return;
    const { edge } = active.session;
    const delta = (active.pending - active.start) * (edge === "left" || edge === "top" ? -1 : 1);
    if (Math.abs(delta) > 2) active.moved = true;
    const rawSize = active.session.size + delta;
    active.size = active.session.resize(clampToBounds(rawSize, active.session.bounds), rawSize);
  };

  const finish = (commit: boolean) => {
    const active = drag;
    if (!active) return;
    if (active.frame !== null) active.view.cancelAnimationFrame(active.frame);
    active.detach();
    if (commit) flush();
    // Release can synchronously dispatch lostpointercapture.
    drag = null;
    try {
      if (active.target.hasPointerCapture(active.pointerId)) {
        active.target.releasePointerCapture(active.pointerId);
      }
    } catch {}
    active.session.cleanup?.(commit);
    if (commit) active.session.finish?.(active.size, active.moved);
  };

  const end = (event: PointerEvent<T>, usePosition: boolean) => {
    const active = drag;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (usePosition) active.pending = event[active.coordinate];
    finish(usePosition || !active.session.cancelOnInterrupt);
  };

  return {
    ref: (node: T | null) => (node === null ? undefined : () => finish(false)),
    isDragging: () => drag !== null,
    cancel: () => finish(false),
    refresh(bounds?: ResizeBounds) {
      if (!drag) return;
      if (bounds) drag.session.bounds = bounds;
      flush();
    },
    begin(event: PointerEvent<T>, start: (event: PointerEvent<T>) => ResizeSession | null) {
      if (event.button !== 0 || drag) return;
      const doc = event.currentTarget.ownerDocument;
      const view = doc.defaultView;
      if (!view) return;
      const session = start(event);
      if (!session) return;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        session.cleanup?.(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const onBlur = () => finish(!session.cancelOnInterrupt);
      const onKeyDown = (key: KeyboardEvent) => {
        if (key.key !== "Escape" || key.isComposing) return;
        key.preventDefault();
        key.stopPropagation();
        finish(false);
      };
      view.addEventListener("blur", onBlur);
      if (session.cancelOnInterrupt) view.addEventListener("keydown", onKeyDown, true);
      const vertical = session.edge === "top" || session.edge === "bottom";
      const coordinate = vertical ? "clientY" : "clientX";
      const { cursor, userSelect } = doc.body.style;
      drag = {
        session,
        view,
        target: event.currentTarget,
        pointerId: event.pointerId,
        coordinate,
        start: event[coordinate],
        pending: event[coordinate],
        size: session.size,
        moved: false,
        frame: null,
        detach() {
          view.removeEventListener("blur", onBlur);
          view.removeEventListener("keydown", onKeyDown, true);
          doc.body.style.cursor = cursor;
          doc.body.style.userSelect = userSelect;
        },
      };
      doc.body.style.cursor = vertical ? "row-resize" : "col-resize";
      doc.body.style.userSelect = "none";
    },
    onPointerMove(event: PointerEvent<T>) {
      const active = drag;
      if (!active || active.pointerId !== event.pointerId) return;
      event.preventDefault();
      active.pending = event[active.coordinate];
      if (Math.abs(active.pending - active.start) > 2) active.moved = true;
      if (active.frame !== null) return;
      active.frame = active.view.requestAnimationFrame(() => {
        active.frame = null;
        flush();
      });
    },
    onPointerUp: (event: PointerEvent<T>) => end(event, true),
    onPointerCancel: (event: PointerEvent<T>) => end(event, false),
    onLostPointerCapture: (event: PointerEvent<T>) => end(event, false),
  };
}

/**
 * A pointer drag that resizes along one edge. The session `start` returns owns
 * everything the drag needs, so options read at pointer-down hold for the whole
 * drag. Attach `ref` to the handle so unmounting it abandons the drag.
 */
export function useResizeDrag<T extends HTMLElement>(
  start: (event: PointerEvent<T>) => ResizeSession | null,
) {
  // Created once: `ref` must keep its identity, or a re-render mid-drag would run its cleanup.
  const [drag] = useState(createResizeDrag<T>);
  const { begin, ...rest } = drag;
  return { ...rest, onPointerDown: (event: PointerEvent<T>) => begin(event, start) };
}
