import { FileIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "~/lib/utils";
import type { RightPanelSurface } from "~/rightPanelStore";

export type FileTab = Extract<RightPanelSurface, { kind: "file" }>;
export function canSplitFile(tab: RightPanelSurface | undefined): tab is FileTab {
  return tab?.kind === "file" && !tab.attachment && !tab.relativePath.startsWith("ssh://");
}

type Edge = "left" | "right" | "top" | "bottom";
type Zone = Edge | "center";
export interface FileSplit {
  edge: Edge;
  primary: string;
  secondary: string;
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
  const drag = useRef<{ path: string; zone: Zone | null } | null>(null);
  const badge = useRef<HTMLDivElement>(null);
  const [tabName, setTabName] = useState<string | null>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const [ratio, setRatio] = useState(50);
  const { split, arrange } = groups;
  const vertical = split?.edge === "top" || split?.edge === "bottom";
  const reversed = split?.edge === "left" || split?.edge === "top";
  const move = (x: number, y: number) => {
    if (!drag.current || !host.current) return;
    const rect = host.current.getBoundingClientRect();
    const hit = dropZone(rect, x, y, drag.current.zone);
    const next =
      hit && !host.current.ownerDocument.elementFromPoint(x, y)?.closest("[data-panel-tab-row]")
        ? hit
        : null;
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
  const finish = (cancel = false) => {
    const item = drag.current;
    drag.current = null;
    setZone(null);
    setTabName(null);
    if (!item?.zone || cancel) return false;
    arrange(item.path, item.zone);
    open(item.path);
    return true;
  };
  useImperativeHandle(groups.drop, () => ({
    begin(path, source) {
      setTabName(source === "tab" ? (path.split(/[\\/]/).at(-1) ?? path) : null);
      drag.current = { path, zone: null };
    },
    move,
    finish,
  }));
  const resize = (value: number) => setRatio(Math.max(15, Math.min(85, value)));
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
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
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
            aria-valuemin={15}
            aria-valuemax={85}
            className={cn(
              "relative z-20 shrink-0 touch-none bg-border before:absolute before:inset-0 hover:bg-primary focus-visible:bg-primary",
              vertical
                ? "h-px cursor-row-resize before:-inset-y-1"
                : "w-px cursor-col-resize before:-inset-x-1",
            )}
            onDoubleClick={() => setRatio(50)}
            onKeyDown={(event) => {
              const step =
                event.key === (vertical ? "ArrowUp" : "ArrowLeft")
                  ? -5
                  : event.key === (vertical ? "ArrowDown" : "ArrowRight")
                    ? 5
                    : 0;
              if (!step) return;
              event.preventDefault();
              resize(ratio + (reversed ? step : -step));
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId) || !host.current) return;
              const rect = host.current.getBoundingClientRect();
              const offset = vertical
                ? (event.clientY - rect.top) / rect.height
                : (event.clientX - rect.left) / rect.width;
              resize((reversed ? offset : 1 - offset) * 100);
            }}
          />
          <div
            data-file-group="secondary"
            className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden"
            style={{ flexBasis: ratio + "%" }}
            onPointerDownCapture={() => split.activate(true)}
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
