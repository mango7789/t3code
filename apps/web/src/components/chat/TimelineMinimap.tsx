import type { timelineMinimapPreviewAt } from "./timelineMinimapItems";
import { useImperativeHandle, useRef, useState, type MouseEvent, type Ref } from "react";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Button } from "../ui/button";
import {
  type resolveTimelineMinimapWindow,
  resolveTimelineMinimapHeightStyle,
  resolveTimelineMinimapIndexFromPointer,
  resolveTimelineMinimapMarkCount,
  resolveTimelineMinimapMarkIndex,
  resolveTimelineMinimapNavigationInteractive,
  resolveTimelineMinimapTopPercent,
  TIMELINE_MINIMAP_MIN_ITEMS,
} from "./MessagesTimeline.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { observeResize } from "~/lib/observeResize";

// A release outside the window can skip `mouseup`, so the next button-free
// `mousemove` also counts.
function onMouseButtonsReleased(target: HTMLElement, onRelease: () => void): () => void {
  const view = target.ownerDocument.defaultView ?? window;
  const check = (event: globalThis.MouseEvent) => {
    if (event.buttons !== 0) return;
    stop();
    onRelease();
  };
  const stop = () => {
    view.removeEventListener("mouseup", check);
    view.removeEventListener("mousemove", check);
  };
  view.addEventListener("mouseup", check);
  view.addEventListener("mousemove", check);
  return stop;
}

type MinimapWindow = ReturnType<typeof resolveTimelineMinimapWindow>;

export function TimelineMinimap({
  ref,
  hasPersistentGutter,
  hitStrip: { left: hitStripLeft, width: hitStripWidth },
  rowIndices,
  previewAt,
  onWheel,
  onSelect,
}: {
  hasPersistentGutter: boolean;
  hitStrip: { left: number; width: number };
  ref: Ref<{ update(next: MinimapWindow): void }>;
  rowIndices: ReadonlyArray<number>;
  previewAt: (rowIndex: number) => ReturnType<typeof timelineMinimapPreviewAt>;
  onWheel: (event: WheelEvent) => void;
  onSelect: (rowIndex: number) => void;
}) {
  const gt = useGT();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  // Owned here, not by the timeline, so scroll and streaming re-render only the minimap.
  const [position, setPosition] = useState<MinimapWindow>({
    first: 0,
    last: -1,
    currentIndex: null,
    atEnd: false,
  });
  const { first, last, currentIndex, atEnd } = position;
  useImperativeHandle(
    ref,
    () => ({
      update(next) {
        setPosition((prev) =>
          prev.first === next.first &&
          prev.last === next.last &&
          prev.currentIndex === next.currentIndex &&
          prev.atEnd === next.atEnd
            ? prev
            : next,
        );
      },
    }),
    [],
  );
  const wheelTargetRef = (node: HTMLDivElement | null) => {
    if (!node) return;
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  };

  const [railHeight, setRailHeight] = useState(0);
  const railRef = (node: HTMLDivElement | null) => {
    if (!node) return;
    setRailHeight(node.getBoundingClientRect().height);
    return observeResize(node, ([entry]) => {
      if (entry) setRailHeight(entry.contentRect.height);
    });
  };

  const pressedOnStripRef = useRef(false);
  const [passThrough, setPassThrough] = useState(false);

  const resolvedActiveIndex =
    activeIndex !== null && activeIndex < rowIndices.length ? activeIndex : null;
  const activeRow = resolvedActiveIndex === null ? undefined : rowIndices[resolvedActiveIndex];
  const activeItem = activeRow === undefined ? null : previewAt(activeRow);
  const navigationInteractive =
    resolveTimelineMinimapNavigationInteractive(hitStripWidth) && !passThrough;
  const activeTopPercent =
    resolvedActiveIndex === null
      ? 0
      : resolveTimelineMinimapTopPercent(resolvedActiveIndex, rowIndices.length);
  const resolvedCurrentIndex =
    currentIndex !== null && currentIndex >= 0 && currentIndex < rowIndices.length
      ? currentIndex
      : null;
  const previousRow =
    resolvedCurrentIndex === null ? null : (rowIndices[resolvedCurrentIndex - 1] ?? null);
  const nextRow =
    resolvedCurrentIndex === null || atEnd ? null : (rowIndices[resolvedCurrentIndex + 1] ?? null);

  // A rail too short for every item groups neighbours onto one strip; the pointer and
  // keyboard still resolve single items.
  const markCount = resolveTimelineMinimapMarkCount(rowIndices.length, railHeight);
  const firstMark = resolveTimelineMinimapMarkIndex(first, rowIndices.length, markCount);
  const lastMark =
    last < 0 ? -1 : resolveTimelineMinimapMarkIndex(last, rowIndices.length, markCount);
  const activeMarkIndex =
    resolvedActiveIndex === null
      ? null
      : resolveTimelineMinimapMarkIndex(resolvedActiveIndex, rowIndices.length, markCount);

  const resolveActiveIndexFromPointer = (event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return resolveTimelineMinimapIndexFromPointer({
      itemCount: rowIndices.length,
      railTop: rect.top,
      railHeight: rect.height,
      pointerY: event.clientY,
    });
  };

  const updateActiveIndexFromPointer = (event: MouseEvent<HTMLElement>) => {
    const nextIndex = resolveActiveIndexFromPointer(event);
    setActiveIndex(nextIndex);
  };

  const moveActiveIndex = (delta: number) => {
    setActiveIndex((current) => {
      const base = current ?? resolvedCurrentIndex ?? 0;
      return Math.max(0, Math.min(rowIndices.length - 1, base + delta));
    });
  };

  if (rowIndices.length < TIMELINE_MINIMAP_MIN_ITEMS) {
    return null;
  }

  return (
    <div
      className={cn(
        "group/minimap pointer-events-none absolute bottom-0 left-0 top-[calc(-1*var(--chat-header-height,0px))] z-40 w-18",
        hasPersistentGutter
          ? "opacity-100"
          : "hidden opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100 [@media(pointer:fine)]:block",
      )}
      data-testid="timeline-minimap"
      data-persistent-gutter={hasPersistentGutter ? "true" : "false"}
      ref={wheelTargetRef}
    >
      <div className="relative h-full w-full select-none">
        <div
          className={cn(
            "absolute top-1/2 -translate-y-1/2",
            hitStripWidth > 0 && !passThrough ? "pointer-events-auto" : "pointer-events-none",
          )}
          ref={railRef}
          onMouseDown={(event) => {
            if (pressedOnStripRef.current) return;
            pressedOnStripRef.current = true;
            onMouseButtonsReleased(event.currentTarget, () => {
              pressedOnStripRef.current = false;
            });
          }}
          onMouseMove={(event) => {
            if (event.buttons === 0 || pressedOnStripRef.current || passThrough) return;
            setPassThrough(true);
            onMouseButtonsReleased(event.currentTarget, () => setPassThrough(false));
          }}
          style={{
            height: resolveTimelineMinimapHeightStyle(rowIndices.length),
            left: hitStripLeft,
            width: hitStripWidth,
          }}
        >
          <TimelineMinimapNavigationButton
            direction="previous"
            disabled={previousRow === null}
            interactive={navigationInteractive}
            onClick={() => {
              if (previousRow !== null) onSelect(previousRow);
            }}
          />
          <button
            aria-label={gt`Jump to message: ${{ text: activeItem?.userText ?? gt`User message` }}`}
            className="absolute inset-y-0 left-0 w-full cursor-pointer bg-transparent before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            onBlur={() => setActiveIndex(null)}
            onClick={(event) => {
              const nextIndex = resolveActiveIndexFromPointer(event);
              const selectedRow = nextIndex === null ? null : (rowIndices[nextIndex] ?? null);
              if (selectedRow !== null) {
                onSelect(selectedRow);
              }
              event.currentTarget.blur();
            }}
            onFocus={() => setActiveIndex((current) => current ?? resolvedCurrentIndex ?? 0)}
            // Capture so Escape dismisses the preview before embedded side-chat bubble listeners.
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape" || activeItem === null || event.defaultPrevented) return;
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              event.preventDefault();
              event.stopPropagation();
              setActiveIndex(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                moveActiveIndex(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                moveActiveIndex(-1);
              } else if (event.key === "Home") {
                event.preventDefault();
                setActiveIndex(0);
              } else if (event.key === "End") {
                event.preventDefault();
                setActiveIndex(rowIndices.length - 1);
              } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (activeRow !== undefined) {
                  onSelect(activeRow);
                }
              }
            }}
            onMouseLeave={() => setActiveIndex(null)}
            onMouseMove={(event) => {
              if (event.buttons !== 0 && !pressedOnStripRef.current) return;
              updateActiveIndexFromPointer(event);
            }}
            onMouseDown={(event) => event.preventDefault()}
            type="button"
          >
            {Array.from({ length: markCount }, (_, index) => {
              const top = `${resolveTimelineMinimapTopPercent(index, markCount)}%`;
              const activeDistance =
                activeMarkIndex === null ? null : Math.abs(index - activeMarkIndex);
              return (
                // Compositor-friendly on purpose: in-view state and the hover
                // fisheye animate constantly (every scroll tick and streaming
                // update flips a band of strips), so the strip animates only
                // transform and opacity.
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-transform duration-150 after:absolute after:inset-0 after:rounded-full after:bg-foreground/55 after:opacity-0 after:transition-opacity after:duration-150 data-[in-view=true]:after:opacity-100",
                    activeDistance === 0 ? "bg-muted-foreground/60" : "bg-muted-foreground/25",
                    activeDistance === 0
                      ? "scale-x-100"
                      : activeDistance === 1
                        ? "scale-x-[0.667]"
                        : activeDistance === 2
                          ? "scale-x-[0.417]"
                          : "scale-x-[0.333]",
                  )}
                  data-in-view={index >= firstMark && index <= lastMark}
                  data-minimap-strip
                  key={index}
                  style={{ top }}
                />
              );
            })}
            {activeItem ? (
              // Display-only: it overlaps the message column, and the strip keeps tracking beneath it.
              <span
                className="pointer-events-none absolute left-8 w-80 -translate-y-1/2"
                style={{ top: `${activeTopPercent}%` }}
              >
                <span className="dropdown-glass block rounded-xl p-3 text-left text-popover-foreground shadow-xl shadow-black/25">
                  <span className="block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium leading-5">
                    {activeItem.userText ?? <T>User message</T>}
                  </span>
                  {activeItem.assistantText ? (
                    <span
                      className="mt-1 max-h-[3.75rem] overflow-hidden text-muted-foreground text-sm leading-5"
                      style={{
                        display: "-webkit-box",
                        WebkitBoxOrient: "vertical",
                        WebkitLineClamp: 3,
                      }}
                    >
                      {activeItem.assistantText}
                    </span>
                  ) : null}
                </span>
              </span>
            ) : null}
          </button>
          <TimelineMinimapNavigationButton
            direction="next"
            disabled={nextRow === null}
            interactive={navigationInteractive}
            onClick={() => {
              if (nextRow !== null) onSelect(nextRow);
            }}
          />
        </div>
      </div>
    </div>
  );
}

function TimelineMinimapNavigationButton({
  direction,
  disabled,
  interactive,
  onClick,
}: {
  direction: "previous" | "next";
  disabled: boolean;
  interactive: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  const previous = direction === "previous";
  const label = previous ? gt`Previous turn` : gt`Next turn`;
  const Icon = previous ? ChevronUpIcon : ChevronDownIcon;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "absolute left-1 z-10 inline-flex -translate-x-1/2 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100",
              interactive ? "pointer-events-auto" : "pointer-events-none",
              previous ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
            )}
          />
        }
      >
        <Button
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          size="icon-micro"
          type="button"
          variant="ghost-muted"
        >
          <Icon className="size-4 text-foreground/90" />
        </Button>
      </TooltipTrigger>
      <TooltipPopup side={previous ? "top" : "bottom"}>{label}</TooltipPopup>
    </Tooltip>
  );
}
