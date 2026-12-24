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
  begin: (path: string) => void;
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

function dropZone(rect: DOMRect, x: number, y: number): Zone | null {
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
  const dx = (x - rect.left) / rect.width;
  const dy = (y - rect.top) / rect.height;
  const near = Math.min(dx, dy, 1 - dx, 1 - dy);
  if (near > 0.28) return "center";
  if (near === dx) return "left";
  if (near === 1 - dx) return "right";
  return near === dy ? "top" : "bottom";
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
  const [zone, setZone] = useState<Zone | null>(null);
  const [ratio, setRatio] = useState(50);
  const { split, arrange } = groups;
  const vertical = split?.edge === "top" || split?.edge === "bottom";
  const reversed = split?.edge === "left" || split?.edge === "top";
  const move = (x: number, y: number) => {
    if (!drag.current || !host.current) return;
    const target = host.current.ownerDocument.elementFromPoint(x, y);
    const next = target?.closest("[data-panel-tab-row]")
      ? null
      : dropZone(host.current.getBoundingClientRect(), x, y);
    if (next !== drag.current.zone) {
      drag.current.zone = next;
      setZone(next);
    }
  };
  const finish = (cancel = false) => {
    const item = drag.current;
    drag.current = null;
    setZone(null);
    if (!item?.zone || cancel) return false;
    arrange(item.path, item.zone);
    open(item.path);
    return true;
  };
  useImperativeHandle(groups.drop, () => ({
    begin(path) {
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
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) move(-1, -1);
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
        className="flex min-h-0 min-w-0 flex-1 flex-col"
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
          data-file-drop={zone}
          className={cn(
            "pointer-events-none absolute z-40 rounded-sm border border-primary/50 bg-primary/15",
            zone === "center" && "inset-0",
            zone === "left" && "inset-y-0 left-0 w-1/2",
            zone === "right" && "inset-y-0 right-0 w-1/2",
            zone === "top" && "inset-x-0 top-0 h-1/2",
            zone === "bottom" && "inset-x-0 bottom-0 h-1/2",
          )}
        />
      )}
    </div>
  );
}
