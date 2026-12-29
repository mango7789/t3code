import { FileIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from "react";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import type { RightPanelSurface } from "~/rightPanelStore";

export type FileTab = Extract<RightPanelSurface, { kind: "file" }>;
export function canSplitFile(tab: RightPanelSurface | undefined): tab is FileTab {
  return tab?.kind === "file" && !tab.attachment && !tab.relativePath.startsWith("ssh://");
}

type Edge = "left" | "right" | "top" | "bottom";
type Zone = Edge | "center";
const MIN_RATIO = 15;
const MAX_RATIO = 100 - MIN_RATIO;

export interface FileSplit {
  edge: Edge;
  primary: string;
  secondary: string;
  mirrorSecondaryActive?: boolean;
}
export interface FileDropTarget {
  begin: (path: string, source: "tree" | "tab") => void;
  move: (x: number, y: number) => void;
  finish: (cancel?: boolean) => boolean;
}
export interface FileGroups {
  drop: RefObject<FileDropTarget | null>;
  split: {
    edge: Edge;
    primary: FileTab;
    secondary: FileTab;
    secondaryTabs: ReactNode;
    secondaryActive: boolean;
    primaryPending: boolean;
    secondaryPending: boolean;
    activate: (secondary: boolean) => void;
  } | null;
  arrange: (path: string, zone: Zone) => void;
}

function dropZone(rect: DOMRect, x: number, y: number, previous: Zone | null): Zone | null {
  if (
    !rect.width ||
    !rect.height ||
    x < rect.left ||
    x > rect.right ||
    y < rect.top ||
    y > rect.bottom
  )
    return null;
  const dx = (x - rect.left) / rect.width;
  const dy = (y - rect.top) / rect.height;
  const distances = { left: dx, right: 1 - dx, top: dy, bottom: 1 - dy };
  const closest = Math.min(dx, dy, 1 - dx, 1 - dy);
  // Keep a small dead band around diagonal and center boundaries so a steady hand doesn't flip the split.
  const margin = Math.min(0.04, 6 / Math.min(rect.width, rect.height));
  if (previous && previous !== "center" && distances[previous] <= Math.min(closest, 0.25) + margin)
    return previous;
  if (closest > (previous === "center" ? 0.25 - margin : 0.25)) return "center";
  if (closest === dx) return "left";
  if (closest === 1 - dx) return "right";
  return closest === dy ? "top" : "bottom";
}

function dropClip(zone: Zone, ratio: number) {
  const inset = 100 - ratio;
  return `inset(${zone === "bottom" ? inset : 0}% ${zone === "left" ? inset : 0}% ${zone === "top" ? inset : 0}% ${zone === "right" ? inset : 0}%)`;
}

export function FileEditorGroups({
  groups,
  children,
  other,
  open,
}: {
  groups: FileGroups;
  children: ReactNode;
  other: ReactNode;
  open: (path: string) => void;
}) {
  const gt = useGT();
  const host = useRef<HTMLDivElement>(null);
  const view = useOwnerWindow();
  const drag = useRef<{
    path: string;
    zone: Zone | null;
    pending?: { x: number; y: number; frame: number };
  } | null>(null);
  const badge = useRef<HTMLDivElement>(null);
  const [tabName, setTabName] = useState<string | null>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const [ratio, setRatio] = useState(50);
  const secondaryPane = useRef<HTMLDivElement>(null);
  const { split, arrange } = groups;
  const vertical = split?.edge === "top" || split?.edge === "bottom";
  const reversed = split?.edge === "left" || split?.edge === "top";
  const applyMove = (x: number, y: number, preview: boolean) => {
    if (!drag.current || !host.current) return;
    const rect = host.current.getBoundingClientRect();
    const hit = dropZone(rect, x, y, drag.current.zone);
    const next =
      hit && !host.current.ownerDocument.elementFromPoint(x, y)?.closest("[data-panel-tab-row]")
        ? hit
        : null;
    if (!preview) {
      drag.current.zone = next;
      return;
    }
    const label = badge.current;
    if (label && next) {
      const left = Math.max(0, Math.min(x - rect.left + 12, rect.width - label.offsetWidth - 4));
      const top = y + 40 < rect.bottom ? y - rect.top + 12 : y - rect.top - 32;
      label.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    }
    if (next !== drag.current.zone) {
      drag.current.zone = next;
      setZone(next);
    }
  };
  const move = (x: number, y: number) => {
    const item = drag.current;
    if (!item) return;
    if (item.pending) {
      item.pending.x = x;
      item.pending.y = y;
      return;
    }
    const frame = view.requestAnimationFrame(() => {
      if (drag.current !== item || !item.pending) return;
      const point = item.pending;
      delete item.pending;
      applyMove(point.x, point.y, true);
    });
    item.pending = { x, y, frame };
  };
  const finish = (cancel = false) => {
    const item = drag.current;
    if (!item) return false;
    // A fast release can land in a different group before the next paint.
    if (item.pending) {
      view.cancelAnimationFrame(item.pending.frame);
      if (!cancel) applyMove(item.pending.x, item.pending.y, false);
    }
    drag.current = null;
    setZone(null);
    setTabName(null);
    if (!item.zone || cancel) return false;
    arrange(item.path, item.zone);
    open(item.path);
    return true;
  };
  useImperativeHandle(groups.drop, () => ({
    begin(path, source) {
      finish(true);
      setTabName(source === "tab" ? (path.split(/[\\/]/).at(-1) ?? path) : null);
      drag.current = { path, zone: null };
    },
    move,
    finish,
  }));
  const resize = (value: number) => setRatio(Math.max(MIN_RATIO, Math.min(MAX_RATIO, value)));
  const { ref: dividerRef, ...divider } = useResizeDrag<HTMLDivElement>((event) => {
    const pane = secondaryPane.current;
    if (!event.isPrimary || !host.current || !pane) return null;
    const rect = host.current.getBoundingClientRect();
    const extent = vertical ? rect.height : rect.width;
    if (extent <= 0) return null;
    const handle = event.currentTarget;
    const preview = (percent: number) => {
      pane.style.flexBasis = percent + "%";
      handle.setAttribute("aria-valuenow", String(Math.round(percent)));
    };
    return {
      size: (ratio / 100) * extent,
      bounds: { min: (extent * MIN_RATIO) / 100, max: (extent * MAX_RATIO) / 100 },
      edge: vertical ? (reversed ? "bottom" : "top") : reversed ? "right" : "left",
      cancelOnInterrupt: true,
      resize(size) {
        preview((size / extent) * 100);
        return size;
      },
      finish(size) {
        resize((size / extent) * 100);
      },
      cleanup(committed) {
        if (!committed) preview(ratio);
      },
    };
  });
  return (
    <div
      ref={host}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1 overflow-hidden",
        vertical && "flex-col",
        reversed && (vertical ? "flex-col-reverse" : "flex-row-reverse"),
      )}
      onDragOverCapture={(event) => {
        if (!drag.current) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        move(event.clientX, event.clientY);
      }}
      onDragLeave={(event) => {
        if (!drag.current) return;
        if (
          isElementOfAnyWindow(event.relatedTarget) &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        if (
          !event.relatedTarget &&
          event.target !== event.currentTarget &&
          (event.clientX || event.clientY)
        ) {
          move(event.clientX, event.clientY);
          return;
        }
        move(-1, -1);
      }}
      onDropCapture={(event) => {
        if (!drag.current) return;
        event.preventDefault();
        event.stopPropagation();
        move(event.clientX, event.clientY);
        finish();
      }}
    >
      <div
        data-file-group="primary"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        onPointerDownCapture={() => split?.activate(false)}
        onFocusCapture={() => {
          if (split && split.primary.id === split.secondary.id) split.activate(false);
        }}
      >
        {children}
      </div>
      {split && (
        <>
          <div
            role="separator"
            tabIndex={0}
            aria-label={gt`Resize editors`}
            aria-orientation={vertical ? "horizontal" : "vertical"}
            aria-valuenow={Math.round(ratio)}
            aria-valuemin={MIN_RATIO}
            aria-valuemax={MAX_RATIO}
            className={cn(
              "relative z-20 shrink-0 touch-none bg-border before:absolute before:inset-0 hover:bg-primary focus-visible:bg-primary",
              vertical
                ? "h-px cursor-row-resize before:-inset-y-1"
                : "w-px cursor-col-resize before:-inset-x-1",
            )}
            onDoubleClick={() => setRatio(50)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey)
                return;
              let next: number;
              if (event.key === "Home") next = MIN_RATIO;
              else if (event.key === "End") next = MAX_RATIO;
              else if (event.key === "Enter") next = 50;
              else if (event.key === (vertical ? "ArrowUp" : "ArrowLeft"))
                next = ratio + (reversed ? -5 : 5);
              else if (event.key === (vertical ? "ArrowDown" : "ArrowRight"))
                next = ratio + (reversed ? 5 : -5);
              else return;
              event.preventDefault();
              event.stopPropagation();
              if (!divider.isDragging()) resize(next);
            }}
            ref={dividerRef}
            onPointerDown={divider.onPointerDown}
            onPointerMove={divider.onPointerMove}
            onPointerUp={divider.onPointerUp}
            onPointerCancel={divider.onPointerCancel}
            onLostPointerCapture={divider.onLostPointerCapture}
          />
          <div
            ref={secondaryPane}
            data-file-group="secondary"
            className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden"
            style={{ flexBasis: ratio + "%" }}
            onPointerDownCapture={() => split.activate(true)}
            onFocusCapture={() => {
              if (split.primary.id === split.secondary.id) split.activate(true);
            }}
          >
            {split.secondaryTabs}
            {other}
          </div>
        </>
      )}
      {zone && (
        <div
          aria-hidden="true"
          data-file-drop={zone}
          className="pointer-events-none absolute inset-0 z-40 bg-primary/15 motion-safe:transition-[clip-path,opacity] motion-safe:duration-150 motion-safe:ease-out starting:opacity-0"
          style={{ clipPath: dropClip(zone, ratio) }}
        />
      )}
      {tabName && (
        <div
          ref={badge}
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-0 left-0 z-50 max-w-[min(14rem,90%)] rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md",
            !zone && "invisible",
          )}
        >
          <span className="flex items-center gap-1.5">
            <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{tabName}</span>
          </span>
        </div>
      )}
    </div>
  );
}
