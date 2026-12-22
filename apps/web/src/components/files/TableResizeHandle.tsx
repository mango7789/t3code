import { useGT } from "gt-react";
import { useRef } from "react";
import type { TableControls } from "./TableHeader";

export function TableResizeHandle({
  axis,
  index,
  size,
  setLayout,
}: {
  axis: "widths" | "heights";
  index: number;
  size: number;
  setLayout: TableControls["setLayout"];
}) {
  const gt = useGT();
  const column = axis === "widths";
  const min = column ? 72 : 29;
  const drag = useRef<{ pointer: number; origin: number; initial: number } | null>(null);
  const currentSize = (handle: HTMLElement) =>
    column ? size : (handle.closest<HTMLElement>("[data-preview-row]")?.offsetHeight ?? size);
  const change = (value: number | null) => {
    setLayout((current) => {
      const values = { ...current[axis] };
      if (value === null) delete values[index];
      else values[index] = Math.max(min, Math.round(value));
      return { ...current, [axis]: values };
    });
  };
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
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        const host = event.currentTarget;
        host.setPointerCapture(event.pointerId);
        drag.current = {
          pointer: event.pointerId,
          origin: column ? event.clientX : event.clientY,
          initial: currentSize(host),
        };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        const delta = (column ? event.clientX : event.clientY) - start.origin;
        if (start.initial + delta !== size) change(start.initial + delta);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onDoubleClick={() => change(null)}
      onKeyDown={(event) => {
        const increase = column ? "ArrowRight" : "ArrowDown";
        const decrease = column ? "ArrowLeft" : "ArrowUp";
        if (event.key !== increase && event.key !== decrease && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        const current = currentSize(event.currentTarget);
        change(event.key === "Enter" ? null : current + (event.key === increase ? 8 : -8));
      }}
    />
  );
}
