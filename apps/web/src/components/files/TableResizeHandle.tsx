import { useGT } from "gt-react";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import type { TableControls } from "./TableHeader";

export function TableResizeHandle({
  axis,
  index,
  size,
  override,
  setLayout,
}: {
  axis: "widths" | "heights";
  index: number;
  size: number;
  override: number | undefined;
  setLayout: TableControls["setLayout"];
}) {
  const gt = useGT();
  const column = axis === "widths";
  const min = column ? 72 : 29;
  const currentSize = (handle: HTMLElement) =>
    column ? size : (handle.closest<HTMLElement>("[data-preview-row]")?.offsetHeight ?? size);
  const change = (value: number | null) => {
    const next = value === null ? undefined : Math.max(min, Math.round(value));
    setLayout((current) => {
      if (current[axis][index] === next) return current;
      const values = { ...current[axis] };
      if (next === undefined) delete values[index];
      else values[index] = next;
      return { ...current, [axis]: values };
    });
  };
  const { ref, ...drag } = useResizeDrag<HTMLDivElement>((event) => {
    if (!event.isPrimary) return null;
    const initial = currentSize(event.currentTarget);
    let last = Math.round(initial);
    return {
      size: initial,
      edge: column ? "right" : "bottom",
      bounds: { min, max: Infinity },
      cancelOnInterrupt: true,
      resize(value) {
        const next = Math.round(value);
        if (next !== last) {
          last = next;
          change(next === Math.round(initial) ? (override ?? null) : next);
        }
        return next;
      },
      cleanup(committed) {
        if (!committed && last !== Math.round(initial)) change(override ?? null);
      },
    };
  });
  return (
    <div
      role="separator"
      aria-label={column ? gt`Resize column` : gt`Resize row`}
      aria-orientation={column ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(size)}
      aria-valuemin={min}
      tabIndex={0}
      className={
        column
          ? "absolute inset-y-0 right-0 z-10 w-1 cursor-col-resize touch-none select-none hover:bg-primary/60 focus-visible:bg-primary active:bg-primary"
          : "absolute inset-x-0 bottom-0 z-10 h-1 cursor-row-resize touch-none select-none hover:bg-primary/60 focus-visible:bg-primary active:bg-primary"
      }
      ref={ref}
      onPointerDown={drag.onPointerDown}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerUp}
      onPointerCancel={drag.onPointerCancel}
      onLostPointerCapture={drag.onLostPointerCapture}
      onDoubleClick={() => change(null)}
      onKeyDown={(event) => {
        const increase = column ? "ArrowRight" : "ArrowDown";
        const decrease = column ? "ArrowLeft" : "ArrowUp";
        if (event.key !== increase && event.key !== decrease && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (drag.isDragging()) return;
        const current = currentSize(event.currentTarget);
        change(event.key === "Enter" ? null : current + (event.key === increase ? 8 : -8));
      }}
    />
  );
}
