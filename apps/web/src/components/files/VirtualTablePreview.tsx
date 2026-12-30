/* oxlint-disable react/no-array-index-key -- Positions identify source rows and columns. */
import { TableResizeHandle } from "./TableResizeHandle";
import { COLUMN_DRAG_TYPE, TableHeader, type TableControls } from "./TableHeader";
import { ReadingCaret } from "./ReadingCaret";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useClientSettings } from "~/hooks/useSettings";
import { observeResize } from "~/lib/observeResize";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { PREVIEW_PAGE_ROWS } from "./largeTextProtocol";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import {
  isLineJumpShortcut,
  LineJump,
  selectRenderedContentOnSelectAll,
} from "./fileSurfaceChrome";
import { RecordLineJump } from "./fileNavigation";
import { createPositionMemory, PreviewPositionKey } from "./previewPosition";

const MAX_AUTO_COLUMN_WIDTH = 320;
const MAX_SCROLL_HEIGHT = 8_000_000;

function columnBoundary(offsets: number[], position: number, after: boolean) {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const offset = offsets[mid]!;
    if (offset < position || (after && offset === position)) low = mid + 1;
    else high = mid;
  }
  return low;
}

const savedRowPositions = createPositionMemory<{
  position: number | "end";
  revealKey: string | null;
}>();

export default function VirtualTablePreview(props: {
  readonly name: string;
  readonly controls?: TableControls | undefined;
  readonly revision?: number;
  readonly count: number;
  readonly columns: number;
  readonly getRows: (page: number) => readonly (readonly string[])[] | undefined;
  readonly loadPage?: (page: number) => void | (() => void);
  readonly indexing?: boolean;
  readonly onCopyAll?: (clipboard: DataTransfer) => void;
  readonly header?: readonly string[] | undefined;
  readonly rowIndexes?: readonly number[] | undefined;
  readonly getRowId?: (index: number) => number;
  readonly columnIndexes?: readonly number[] | undefined;
  readonly source?: boolean;
  readonly singleLineCells?: boolean;
  readonly wrap?: boolean;
  readonly revealLine?: number | null;
  readonly revealRequestId?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ first: 0, last: 1 });
  const viewportWidth = useRef(0);
  const [size, setSize] = useState<{ available: number | null; height: number }>({
    available: null,
    height: 600,
  });
  const ready = size.available !== null;
  // px-2 padding plus ~8px per text-xs digit; 56px holds five digits.
  const rowHeader = Math.max(56, 16 + 8 * String(props.count).length);
  const available = size.available ?? 0;
  const measureWidth = Math.max(available, props.columns * 128);
  const measureRef = useRef<HTMLTableElement>(null);
  const [measurement, setMeasurement] = useState<{
    measureWidth: number;
    columns: number;
    widths: number[];
  } | null>(null);
  const measured = measurement?.widths ?? null;
  const remeasure =
    measurement?.measureWidth !== measureWidth || measurement.columns !== props.columns;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the browser's laid-out table column widths before displaying the virtual table.
  useLayoutEffect(() => {
    if (!ready || !props.header || !measureRef.current || !remeasure) return;
    const widths = [...measureRef.current.querySelectorAll("thead th")].map(
      (cell) => cell.getBoundingClientRect().width,
    );
    if (widths.length) setMeasurement({ measureWidth, columns: props.columns, widths });
  }, [remeasure, measureWidth, ready, props.header, props.columns]);
  const columnWidth = props.source
    ? 0
    : Math.max(128, Math.min(MAX_AUTO_COLUMN_WIDTH, available / Math.min(props.columns, 6)));
  const { controls } = props;
  const order = controls?.layout.order;
  const sourceColumn = (position: number) => order?.[position] ?? position;
  const moveColumn = (from: number, to: number) => {
    if (
      !controls ||
      from === to ||
      !Number.isInteger(from) ||
      from < 0 ||
      from >= props.columns ||
      to < 0 ||
      to >= props.columns
    )
      return;
    const next = Array.from({ length: props.columns }, (_, i) => sourceColumn(i));
    const moved = next.splice(from, 1)[0]!;
    next.splice(to, 0, moved);
    controls.setLayout((current) => ({ ...current, order: next }));
  };
  const sourceWidths = Array.from({ length: props.columns }, (_, column) => {
    const auto = measured?.[column] ?? columnWidth;
    return (
      controls?.layout.widths[column] ??
      (props.singleLineCells ? Math.min(auto, MAX_AUTO_COLUMN_WIDTH) : auto)
    );
  });
  const pinned = controls?.pinned && available >= 180;
  if (pinned) {
    const first = sourceColumn(0);
    sourceWidths[first] = Math.min(sourceWidths[first]!, Math.floor(available * 0.55));
  }
  const sizes = order ? order.map((column) => sourceWidths[column]!) : sourceWidths;
  const offsets = [0];
  for (const size of sizes) offsets.push(offsets[offsets.length - 1]! + size);
  const updateRange = (node: HTMLElement) => {
    if (props.source || !viewportWidth.current) return;
    const left = node.scrollLeft;
    node.style.setProperty("--preview-scroll-left", `${left}px`);
    // Include one extra column on each side and keep sub-column scrolling out of React.
    const first = Math.max(0, columnBoundary(offsets, left - rowHeader, true) - 2);
    const last = Math.min(
      props.columns,
      columnBoundary(offsets, left + viewportWidth.current - rowHeader, false) + 1,
    );
    setRange((old) => (old.first === first && old.last === last ? old : { first, last }));
  };
  const resizeRange = useEffectEvent(updateRange);
  // Plain text follows CSS width. Single-line cells stop shrinking at their minimum width,
  // while a pinned column can still be capped to fit a narrow pane.
  const minAvailable =
    props.singleLineCells && !controls?.pinned ? Math.min(props.columns, 6) * 128 : 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Observe the pane and publish only dimensions that affect row or column layout.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const width = node.clientWidth;
      viewportWidth.current = width;
      const height = node.clientHeight;
      const available = !width
        ? null
        : props.source
          ? 0
          : Math.max(width - rowHeader, minAvailable);
      setSize((old) =>
        old.available === available && old.height === height ? old : { available, height },
      );
      resizeRange(node);
    };
    update();
    return observeResize(node, update);
  }, [props.source, rowHeader, minAvailable]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Column widths and pane resizes can change the visible range without a scroll event.
  useLayoutEffect(() => {
    if (ref.current) updateRange(ref.current);
  }, [updateRange]);
  const firstColumn = props.source ? 0 : Math.min(range.first, Math.max(0, props.columns - 1));
  const lastColumn = props.source ? 1 : Math.min(range.last, props.columns);
  const columns = Array.from(
    { length: Math.max(0, lastColumn - firstColumn) },
    (_, i) => firstColumn + i,
  );
  if (pinned && firstColumn > 0) columns.unshift(0);
  const gap = pinned && firstColumn > 0 ? offsets[firstColumn]! - sizes[0]! : 0;
  const spacerWidth = pinned ? 0 : offsets[firstColumn]!;
  const columnsWidth = offsets[props.columns]! + rowHeader;
  const tableWidth = props.source ? "100%" : columnsWidth;
  const measureWrappedRows =
    !props.source && !props.singleLineCells && columnsWidth > available + rowHeader;
  return (
    <div
      ref={ref}
      className="relative min-h-0 flex-1 overflow-x-auto contain-strict"
      onScroll={(event) => updateRange(event.currentTarget)}
    >
      {props.header && props.columns <= 30 && remeasure && ready ? (
        <table
          ref={measureRef}
          aria-hidden="true"
          className="invisible absolute top-0 border-separate border-spacing-0 text-xs"
          style={{ width: measureWidth }}
        >
          <thead>
            <tr>
              {props.header.map((cell, i) => (
                <th
                  key={i}
                  className="min-w-32 max-w-80 border-b pr-12 pl-3 py-1.5 text-left font-semibold whitespace-nowrap"
                >
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props
              .getRows(0)
              ?.slice(1, 20)
              .map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td
                      key={j}
                      className={`max-w-80 border-b px-3 py-1.5 tabular-nums ${props.singleLineCells ? "whitespace-nowrap" : "whitespace-pre-wrap break-words"}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      ) : null}
      {ready && (!props.header || props.columns > 30 || measured) ? (
        <div
          role={props.source ? "region" : "table"}
          aria-label={props.name}
          aria-rowcount={props.count}
          aria-colcount={props.source ? undefined : props.columns}
          className="flex h-full min-h-0 min-w-full flex-col text-xs"
          style={{ width: tableWidth }}
          onKeyDown={selectRenderedContentOnSelectAll}
          onCopy={
            props.onCopyAll
              ? (event) => {
                  const table = event.currentTarget;
                  const selection = table.ownerDocument.getSelection();
                  if (selection?.rangeCount !== 1 || selection.isCollapsed) return;
                  const range = selection.getRangeAt(0);
                  if (
                    range.startContainer !== table ||
                    range.startOffset !== 0 ||
                    range.endContainer !== table ||
                    range.endOffset !== table.childNodes.length
                  )
                    return;
                  event.preventDefault();
                  props.onCopyAll?.(event.clipboardData);
                }
              : undefined
          }
        >
          {!props.source ? (
            <div
              role="row"
              className="relative z-10 flex h-[29px] shrink-0 overflow-x-clip border-b border-primary/25 bg-primary/10 font-semibold"
            >
              <div
                className="sticky left-0 z-10 shrink-0 border-r border-border bg-background"
                style={{ width: rowHeader }}
              />
              <div style={{ width: spacerWidth, flexShrink: 0 }} />
              {columns.map((column) => {
                const source = sourceColumn(column);
                const label =
                  props.header?.[source] || columnLabel(props.columnIndexes?.[source] ?? source);
                if (!props.controls)
                  return (
                    <SharedTooltipTrigger
                      key={column}
                      render={
                        <div
                          role="columnheader"
                          aria-colindex={column + 1}
                          className="shrink-0 overflow-hidden border-r border-border px-3 py-1.5 text-ellipsis whitespace-pre"
                          style={{ width: sizes[column] }}
                        >
                          {label}
                        </div>
                      }
                      label={label}
                    />
                  );
                const fixed = pinned && column === 0;
                const sort = props.controls.query.sort;
                return (
                  <div
                    key={source}
                    role="columnheader"
                    aria-colindex={column + 1}
                    aria-sort={sort?.column === source ? sort.direction : "none"}
                    className={`relative flex shrink-0 items-center border-r border-border pr-1 data-drop-target:bg-primary/20 ${fixed ? "z-1 bg-background before:pointer-events-none before:absolute before:inset-0 before:bg-primary/10" : ""}`}
                    onDragOver={(event) => {
                      if (!event.dataTransfer.types.includes(COLUMN_DRAG_TYPE)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      event.currentTarget.dataset.dropTarget = "";
                    }}
                    onDragLeave={(event) => {
                      if (
                        isElementOfAnyWindow(event.relatedTarget) &&
                        event.currentTarget.contains(event.relatedTarget)
                      )
                        return;
                      delete event.currentTarget.dataset.dropTarget;
                    }}
                    onDrop={(event) => {
                      delete event.currentTarget.dataset.dropTarget;
                      const data = event.dataTransfer.getData(COLUMN_DRAG_TYPE);
                      if (!data) return;
                      event.preventDefault();
                      event.stopPropagation();
                      moveColumn(Number(data), column);
                    }}
                    style={{
                      width: sizes[column],
                      ...(fixed
                        ? {
                            transform: "translateX(var(--preview-scroll-left, 0px))",
                            marginRight: gap,
                          }
                        : {}),
                    }}
                  >
                    <TableHeader
                      column={source}
                      label={label}
                      controls={props.controls}
                      position={column}
                      move={moveColumn}
                    />
                    <TableResizeHandle
                      axis="widths"
                      index={source}
                      size={sizes[column]!}
                      override={props.controls.layout.widths[source]}
                      setLayout={props.controls.setLayout}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
          <ScaledRows
            key={props.revision}
            pinned={!!pinned}
            gap={gap}
            {...props}
            columnsVisible={columns}
            sizes={sizes}
            sourceWidths={sourceWidths}
            measureWrappedRows={measureWrappedRows}
            rowHeader={rowHeader}
            spacerWidth={spacerWidth}
            viewportHeight={size.height - (props.source ? 0 : 29)}
          />
        </div>
      ) : null}
    </div>
  );
}
function RowPage(
  props: Parameters<typeof VirtualTablePreview>[0] & {
    page: number;
    pinned: boolean;
    gap: number;
    columnsVisible: number[];
    sizes: number[];
    sourceWidths: number[];
    rowHeights?: ReadonlyMap<number, number> | undefined;
    rowHeader: number;
    spacerWidth: number;
    viewportHeight: number;
    skip: number;
    limit: number;
  },
) {
  const rows = props.getRows(props.page);
  const cellOverflow = props.singleLineCells
    ? "overflow-x-auto overflow-y-hidden whitespace-nowrap [&::-webkit-scrollbar]:h-1 [&:not(:hover)::-webkit-scrollbar-thumb]:bg-transparent!"
    : "overflow-hidden whitespace-pre-wrap break-words";
  // A page stays mounted while the worker fills it, preserving the scroll position.
  const { loadPage, page } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Request this page's rows from the indexing worker when they are missing or incomplete.
  useEffect(() => {
    const expected = Math.min(PREVIEW_PAGE_ROWS, props.count - page * PREVIEW_PAGE_ROWS);
    if (!rows || rows.length < expected) return loadPage?.(page);
  }, [rows, page, loadPage, props.count]);
  const start = props.page * PREVIEW_PAGE_ROWS;
  const count = Math.min(PREVIEW_PAGE_ROWS, props.count - start, props.limit);
  return (
    <div role="rowgroup">
      {Array.from({ length: count - props.skip }, (_, offset) => {
        const local = offset + props.skip;
        const row = rows?.[local];
        const index = start + local;
        if (props.header && index === 0) return null;
        const rowId = props.getRowId?.(index) ?? index;
        const height =
          props.controls?.layout.heights[rowId] ??
          (props.singleLineCells ? BASE_ROW_HEIGHT : undefined);
        const rowMinHeight = !props.source && row ? props.rowHeights?.get(index) : undefined;
        return (
          <div
            key={local}
            data-preview-row={index}
            role={props.source ? undefined : "row"}
            aria-rowindex={props.source ? undefined : index + 1}
            className={
              props.source
                ? `flex min-h-[29px] font-mono ${props.revealLine != null && Math.min(props.count, Math.max(1, props.revealLine)) === index + 1 ? "bg-primary/10" : ""}`
                : `flex min-h-[29px] border-b border-border/60 ${(index - (props.header ? 1 : 0)) % 2 ? "bg-muted/30" : ""}`
            }
            style={height ? { height } : rowMinHeight ? { minHeight: rowMinHeight } : undefined}
            data-preview-reveal={
              props.revealLine != null &&
              Math.min(props.count, Math.max(1, props.revealLine)) === index + 1
                ? "true"
                : undefined
            }
          >
            <div
              role={props.source ? undefined : "rowheader"}
              className={`${props.source ? "sticky left-0" : "relative"} z-1 shrink-0 border-r border-border bg-background px-2 py-1.5 text-right font-normal text-muted-foreground tabular-nums select-none`}
              style={{
                width: props.rowHeader,
                transform: props.source ? undefined : "translateX(var(--preview-scroll-left, 0px))",
              }}
            >
              <span className="sticky top-0 block">
                {(props.rowIndexes?.[index] ?? index - (props.header ? 1 : 0)) + 1}
              </span>
              {props.controls && row && (
                <TableResizeHandle
                  axis="heights"
                  index={rowId}
                  size={height ?? rowMinHeight ?? 29}
                  override={props.controls.layout.heights[rowId]}
                  setLayout={props.controls.setLayout}
                />
              )}
            </div>
            {!props.source ? <div style={{ width: props.spacerWidth, flexShrink: 0 }} /> : null}
            {props.columnsVisible.map((column) => (
              <div
                key={props.controls?.layout.order?.[column] ?? column}
                data-source-cell={props.source ? "" : undefined}
                role={props.source ? undefined : "cell"}
                aria-colindex={props.source ? undefined : column + 1}
                className={
                  props.source
                    ? `min-w-0 flex-1 px-3 py-1 ${props.wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"}`
                    : `shrink-0 border-r border-border/40 px-3 py-1.5 tabular-nums ${cellOverflow} ${props.pinned && column === 0 ? "relative z-1 bg-background font-medium shadow-sm" : ""}`
                }
                style={
                  props.source
                    ? undefined
                    : {
                        width: props.sizes[column],
                        ...(props.pinned && column === 0
                          ? {
                              transform: "translateX(var(--preview-scroll-left, 0px))",
                              marginRight: props.gap,
                            }
                          : {}),
                      }
                }
              >
                {row?.[props.controls?.layout.order?.[column] ?? column] ?? ""}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

interface ScrollModel {
  step: number;
  maxFirst: number;
  heights: number[];
}

function trackRow(top: number, step: number) {
  const row = top / step;
  const nearest = Math.round(row);
  return Math.abs(nearest - row) <= Math.abs(row) * Number.EPSILON * 2 ? nearest : row;
}

function logicalRow(scrollTop: number, model: ScrollModel): number {
  let row = Math.min(model.maxFirst, trackRow(scrollTop, model.step));
  let remaining = Math.max(0, scrollTop - model.maxFirst * model.step);
  for (const height of model.heights) {
    if (!remaining) break;
    row += Math.min(1, remaining / height);
    remaining = Math.max(0, remaining - height);
  }
  return row;
}

function pendingEndAt(node: HTMLElement, expectedTop: number | null): number | null {
  if (expectedTop === null) return null;
  // Layout can clamp the scroll offset while the bottom stays pinned.
  if (node.scrollHeight - node.clientHeight - node.scrollTop <= 1) return node.scrollTop;
  return Math.abs(node.scrollTop - expectedTop) > 1 ? null : expectedTop;
}

interface PendingReveal {
  row: number;
  attempts: number;
  expectedTop?: number | undefined;
}

function pendingRevealAt(node: HTMLElement, pending: PendingReveal | null): PendingReveal | null {
  if (pending?.expectedTop === undefined) return pending;
  const clampedTop = Math.min(pending.expectedTop, node.scrollHeight - node.clientHeight);
  return Math.abs(node.scrollTop - clampedTop) > 1 ? null : pending;
}

// Other modified keys belong to the browser, OS, and app shortcuts.
const MODIFIED_SCROLL_KEYS = new Set([
  "Shift+ ",
  "Alt+ArrowDown",
  "Alt+ArrowUp",
  "Control+Home",
  "Control+End",
]);

function ScaledRows(
  props: Omit<Parameters<typeof RowPage>[0], "page" | "rowHeights" | "skip" | "limit"> & {
    measureWrappedRows: boolean;
  },
) {
  const ref = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rowProbeRef = useRef<HTMLDivElement>(null);
  const rowHeightCacheRef = useRef<{
    key: string;
    entries: Map<number, CachedRowHeight>;
  }>({ key: "", entries: new Map() });
  const [rowHeights, setRowHeights] = useState<{
    key: string;
    heights: ReadonlyMap<number, number>;
  }>({ key: "", heights: new Map() });
  const [, setRowMeasureTick] = useState(0);
  const typographyKey = useClientSettings(
    (settings) => `${settings.fontFamilySans}:${settings.fontSizeInterface}`,
  );
  const [layout, setLayout] = useState({ offset: 0, height: 0, rowHeight: BASE_ROW_HEIGHT });
  const [plainRow, setPlainRow] = useState<{ typographyKey: string; height: number }>();
  const unwrapped = props.source && !props.wrap;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Larger interface fonts can grow even a single-line gutter past the virtual row height.
  useLayoutEffect(() => {
    if (!unwrapped) return;
    const row = contentRef.current?.querySelector("[data-preview-row]");
    const height = row?.getBoundingClientRect().height;
    setPlainRow({ typographyKey, height: height || BASE_ROW_HEIGHT });
  }, [unwrapped, typographyKey]);
  const measuring = unwrapped && plainRow?.typographyKey !== typographyKey;
  const stride = unwrapped && plainRow ? plainRow.height : BASE_ROW_HEIGHT;
  const fixedRows =
    unwrapped ||
    (props.singleLineCells &&
      (!props.controls || Object.keys(props.controls.layout.heights).length === 0));
  const [top, renderTop] = useState(0);
  const requestedTop = useRef(0);
  const setTop = useStableCallback((value: number) => {
    if (requestedTop.current === value) return;
    requestedTop.current = value;
    renderTop(value);
  });
  // Rounding half a pixel on a compressed track can hide a third of the requested line.
  // Keep the precise offset only while the browser is still at that same pixel.
  const anchor = useRef<{ pixel: number; top: number } | null>(null);
  const scrollTarget = useRef(0);
  const readTop = useStableCallback((node: HTMLElement) => {
    const pixel = node.scrollTop;
    if (anchor.current?.pixel === pixel) return anchor.current.top;
    anchor.current = null;
    return pixel;
  });
  const alignTop = useStableCallback((node: HTMLElement, top: number) => {
    node.scrollTop = top;
    const pixel = node.scrollTop;
    anchor.current = pixel !== top && Math.abs(pixel - top) < 1 ? { pixel, top } : null;
    scrollTarget.current = anchor.current?.top ?? pixel;
    setTop(scrollTarget.current);
  });
  const pendingReveal = useRef<PendingReveal | null>(null);
  const pendingEnd = useRef<number | null>(null);
  const fileKey = useContext(PreviewPositionKey);
  const positionKey = props.revision ? null : fileKey;
  const savedPosition = savedRowPositions.get(positionKey);
  const handledReveal = useRef<string | null>(savedPosition?.revealKey ?? null);
  const pendingRestore = useRef(savedPosition?.position);
  const recordJump = useContext(RecordLineJump);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const position = { top, height: props.viewportHeight };

  // Chromium caps a scroll surface at 33 million pixels. Scale the track for
  // multi-million-line logs while retaining real row heights in the viewport.
  const headerRows = props.header ? 1 : 0;
  const bodyHeight = (props.count - headerRows) * stride;
  const scrollHeight = Math.min(
    MAX_SCROLL_HEIGHT,
    fixedRows ? bodyHeight : props.count * BASE_ROW_HEIGHT,
  );
  const maxFirst = Math.max(0, props.count - headerRows - Math.floor(position.height / stride));
  // A fixed-height table ends at the last pixel, even when the viewport fits a partial row.
  const nativeScroll = fixedRows && bodyHeight <= MAX_SCROLL_HEIGHT;
  const trackRows = fixedRows ? (bodyHeight - position.height) / stride : maxFirst;
  const step =
    nativeScroll || trackRows <= 0
      ? stride
      : Math.max(1, scrollHeight - position.height) / trackRows;
  const first = Math.min(maxFirst, Math.floor(trackRow(position.top, step))) + headerRows;
  // The final mounted rows keep their measured height and scroll natively.
  const nativeTail = first - headerRows === maxFirst;
  const scrollModel = useRef<ScrollModel>({ step, maxFirst, heights: [] });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measure native tail rows and preserve the DOM scroll position when the virtual track scale changes.
  useLayoutEffect(() => {
    const previous = scrollModel.current;
    const heights =
      nativeTail && !fixedRows
        ? Array.from(contentRef.current?.querySelectorAll<HTMLElement>("[data-preview-row]") ?? [])
            .filter((row) => Number(row.dataset.previewRow) >= first)
            .map((row) => row.offsetHeight)
        : [];
    scrollModel.current = { step, maxFirst, heights };
    const node = ref.current;
    if (!node || (previous.step === step && previous.maxFirst === maxFirst)) return;
    pendingReveal.current = pendingRevealAt(node, pendingReveal.current);
    pendingEnd.current = pendingEndAt(node, pendingEnd.current);
    // Native-tail pixels cross rows of different heights before returning to the scaled track.
    const logicalTop = logicalRow(readTop(node), previous);
    let nativeOffset = 0;
    let remaining = Math.max(0, logicalTop - maxFirst);
    for (const height of heights) {
      nativeOffset += Math.min(1, remaining) * height;
      remaining = Math.max(0, remaining - 1);
      if (!remaining) break;
    }
    alignTop(node, Math.min(maxFirst, logicalTop) * step + nativeOffset);
    if (pendingEnd.current !== null) pendingEnd.current = node.scrollTop;
    const reveal = pendingReveal.current;
    if (reveal?.expectedTop !== undefined) reveal.expectedTop = node.scrollTop;
  });
  const goToLine = useStableCallback((line: number) => {
    const node = ref.current;
    if (!node) return;
    pendingRestore.current = undefined;
    const row = Math.min(props.count, Math.max(1, line)) - 1;
    alignTop(node, Math.max(0, row - headerRows) * step);
    pendingEnd.current = null;
    pendingReveal.current = fixedRows ? null : { row, attempts: 0 };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scroll the DOM viewport to a requested line after its virtual track has committed.
  useLayoutEffect(() => {
    const node = ref.current;
    if (props.revealLine == null) {
      if (!props.indexing) handledReveal.current = null;
      pendingReveal.current = null;
      return;
    }
    const key = `${props.revealRequestId}:${props.revealLine}`;
    if (!node || measuring || !props.count || handledReveal.current === key) return;
    setTarget(null);
    goToLine(props.revealLine);
    handledReveal.current = key;
  }, [props.indexing, props.revealLine, props.revealRequestId, props.count, measuring, goToLine]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Return a reopened file to its saved row once that row has streamed in.
  useLayoutEffect(() => {
    const saved = pendingRestore.current;
    const node = ref.current;
    if (saved === undefined || !node || measuring) return;
    if (saved === "end" ? props.indexing : saved >= props.count) return;
    pendingRestore.current = undefined;
    alignTop(node, saved === "end" ? node.scrollHeight : Math.max(0, saved - headerRows) * step);
    if (saved === "end") pendingEnd.current = node.scrollTop;
    else if (!fixedRows)
      pendingReveal.current = {
        row: saved,
        attempts: 0,
        expectedTop: saved > maxFirst + headerRows ? node.scrollTop : undefined,
      };
  }, [props.count, props.indexing, headerRows, maxFirst, fixedRows, measuring, step, alignTop]);
  const atStart = position.top === 0;
  const firstHeight = fixedRows ? stride : layout.rowHeight;
  const scrollScale = nativeTail ? 1 : step / firstHeight;
  const scrollRows = (node: HTMLElement, delta: number, keyboard = false) => {
    pendingEnd.current = null;
    if (pendingReveal.current?.expectedTop !== undefined) pendingReveal.current = null;
    // Trackpad and arrow deltas can be fractional after scaling. Carry only rounding
    // error so a jump or a scrollbar drag drops the previous target.
    const top = node.scrollTop;
    const previous = Math.abs(scrollTarget.current - top) < 1 ? scrollTarget.current : top;
    scrollTarget.current = Math.max(0, previous + delta * scrollScale);
    if (keyboard && !nativeScroll && !nativeTail) alignTop(node, scrollTarget.current);
    else node.scrollTop = scrollTarget.current;
  };
  const onWheel = useEffectEvent((event: WheelEvent) => {
    if (nativeScroll && !event.shiftKey) return;
    const node = ref.current;
    if (!node || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (event.shiftKey && (props.hasHorizontalOverflow || node.scrollWidth > node.clientWidth))
      return;
    const delta =
      event.deltaY *
      (event.deltaMode === 1 ? stride : event.deltaMode === 2 ? node.clientHeight : 1);
    if (!delta) return;
    if ((props.singleLineCells || unwrapped) && event.shiftKey) {
      const cell = unwrapped
        ? node
        : isElementOfAnyWindow(event.target) && event.target.closest('[role="cell"]');
      if (!event.deltaX && cell && cell.scrollWidth > cell.clientWidth) {
        event.preventDefault();
        cell.scrollBy({ left: delta, behavior: "instant" });
      }
      return;
    }
    event.preventDefault();
    scrollRows(node, delta);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Shift-wheel within a cell and scaled rows need to override the browser's default scroll.
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => onWheel(event);
    node.addEventListener("wheel", wheel, { passive: false });
    return () => {
      node.removeEventListener("wheel", wheel);
    };
  }, []);
  // Native scrolling moves fixed rows between commits. Keep one batch mounted on either side.
  const batchRows = nativeScroll ? 8 : 1;
  // Native selection needs a preceding line for ArrowUp even at a worker page boundary.
  const mountedStart = fixedRows
    ? Math.max(headerRows, first - batchRows)
    : Math.max(
        0,
        Math.floor(first / PREVIEW_PAGE_ROWS) * PREVIEW_PAGE_ROWS - (props.source ? 1 : 0),
      );
  const page = Math.floor(mountedStart / PREVIEW_PAGE_ROWS);
  const rowOffset = fixedRows
    ? (first - Math.max(headerRows, mountedStart)) * stride
    : layout.offset;
  const contentTop = (scrollTop: number) =>
    maxFirst === 0
      ? 0
      : nativeTail
        ? maxFirst * step - rowOffset
        : scrollTop -
          (scrollTop === 0 ? 0 : rowOffset + (trackRow(scrollTop, step) % 1) * firstHeight);
  const moveWithinRow = (scrollTop: number) => {
    if (nativeTail) return scrollTop >= maxFirst * step;
    const content = contentRef.current;
    if (
      !content ||
      nativeScroll ||
      atStart ||
      scrollTop === 0 ||
      Math.floor(trackRow(scrollTop, step)) !== first - headerRows
    )
      return false;
    content.style.top = `${contentTop(scrollTop)}px`;
    return true;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A resize or a newly loaded page can change the height of the partially visible row.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || nativeScroll || nativeTail || atStart) return;
    const scrolled = readTop(node);
    if (scrolled !== top) moveWithinRow(scrolled);
  }, [atStart, moveWithinRow, nativeScroll, nativeTail, top, readTop]);
  const visibleEnd =
    first - page * PREVIEW_PAGE_ROWS + Math.ceil(position.height / stride) + batchRows;
  const sizesKey = props.measureWrappedRows
    ? `${props.sourceWidths.join(",")}|${typographyKey}`
    : "";
  const pageCount = Math.min(
    Math.ceil(visibleEnd / PREVIEW_PAGE_ROWS),
    Math.ceil(props.count / PREVIEW_PAGE_ROWS) - page,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measure mounted rows across all columns before paint so horizontal column virtualization keeps row heights and vertical scroll position stable.
  useLayoutEffect(() => {
    const probe = rowProbeRef.current;
    if (!props.measureWrappedRows || !probe) return;
    const view = probe.ownerDocument.defaultView ?? window;
    const probeStyle = view.getComputedStyle(probe);
    const cacheKey = `${sizesKey}|${probeStyle.font}`;
    if (rowHeightCacheRef.current.key !== cacheKey) {
      rowHeightCacheRef.current = { key: cacheKey, entries: new Map() };
    }
    const cache = rowHeightCacheRef.current.entries;
    const mountedIndices: number[] = [];
    const uncached: Array<{ index: number; row: readonly string[] }> = [];
    for (let pageOffset = 0; pageOffset < pageCount; pageOffset++) {
      const currentPage = page + pageOffset;
      const rows = props.getRows(currentPage);
      if (!rows) continue;
      const start = currentPage * PREVIEW_PAGE_ROWS;
      const limit = visibleEnd - pageOffset * PREVIEW_PAGE_ROWS;
      const count = Math.min(PREVIEW_PAGE_ROWS, props.count - start, limit);
      for (let local = 0; local < count; local++) {
        const index = start + local;
        if (props.header && index === 0) continue;
        const row = rows[local];
        if (!row) continue;
        mountedIndices.push(index);
        const existing = cache.get(index);
        if (existing && (existing.row === row || sameRowCells(existing.row, row))) {
          existing.row = row;
        } else {
          uncached.push({ index, row });
        }
      }
    }
    let hasRemainingUncached = false;
    if (uncached.length > 0) {
      const fontSize = Number.parseFloat(probeStyle.fontSize) || 12;
      const lineHeight = Number.parseFloat(probeStyle.lineHeight) || fontSize * 1.333;
      const { measured, remaining } = measureRowsFullHeight(
        probe,
        uncached,
        props.columns,
        props.sourceWidths,
        fontSize,
        lineHeight,
        MAX_SYNC_SCAN_CHARS,
      );
      hasRemainingUncached = remaining;
      for (const [index, entry] of measured) cache.set(index, entry);
      if (cache.size > MAX_CACHED_ROW_HEIGHTS) {
        const keep = new Set(mountedIndices);
        for (const key of cache.keys()) {
          if (cache.size <= MAX_CACHED_ROW_HEIGHTS) break;
          if (!keep.has(key)) cache.delete(key);
        }
      }
    }
    const next = new Map<number, number>();
    for (const index of mountedIndices) {
      const height = cache.get(index)?.height;
      if (height && height > BASE_ROW_HEIGHT) next.set(index, height);
    }
    setRowHeights((old) =>
      old.key === cacheKey && sameRowHeightMap(old.heights, next)
        ? old
        : { key: cacheKey, heights: next },
    );
    if (hasRemainingUncached) {
      const frameId = view.requestAnimationFrame(() => setRowMeasureTick((tick) => tick + 1));
      return () => view.cancelAnimationFrame(frameId);
    }
    return undefined;
  });
  const activeRowHeights =
    props.measureWrappedRows && rowHeights.key.startsWith(`${sizesKey}|`)
      ? rowHeights.heights
      : undefined;
  function tailRowsReady(last: number) {
    for (let index = first; index <= last; index++) {
      if (!props.getRows(Math.floor(index / PREVIEW_PAGE_ROWS))?.[index % PREVIEW_PAGE_ROWS])
        return false;
      if (props.measureWrappedRows) {
        const measured = rowHeightCacheRef.current.entries.get(index);
        if (!measured || (activeRowHeights?.get(index) ?? BASE_ROW_HEIGHT) !== measured.height)
          return false;
      }
    }
    return true;
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measure mounted row offsets and observe content resizes to position the virtual rows against the scroll track.
  useLayoutEffect(() => {
    if (fixedRows) return;
    const node = contentRef.current;
    if (!node) return;
    const row = node.querySelector<HTMLElement>(`[data-preview-row="${first}"]`);
    const update = () => {
      const offset =
        !atStart && row ? row.getBoundingClientRect().top - node.getBoundingClientRect().top : 0;
      const height = atStart ? 0 : node.clientHeight;
      const rowHeight = row?.offsetHeight || BASE_ROW_HEIGHT;
      setLayout((old) =>
        old.offset === offset && old.height === height && old.rowHeight === rowHeight
          ? old
          : { offset, height, rowHeight },
      );
    };
    update();
    return observeResize(atStart && row ? row : node, update);
  }, [first, atStart, fixedRows]);
  function layoutReady(content: HTMLElement) {
    if (fixedRows || atStart) return true;
    if (layout.height !== content.clientHeight) return false;
    const firstRow = content.querySelector<HTMLElement>(`[data-preview-row="${first}"]`);
    return (
      layout.offset ===
      (firstRow ? firstRow.getBoundingClientRect().top - content.getBoundingClientRect().top : 0)
    );
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Correct the DOM scroll position once a requested worker row has loaded and its actual bounds are measurable.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const pending = pendingRevealAt(node, pendingReveal.current);
    pendingReveal.current = pending;
    if (!pending) return;
    const alignStart = pending.expectedTop !== undefined;
    const row = contentRef.current?.querySelector<HTMLElement>(
      `[data-preview-row="${pending.row}"]`,
    );
    if (
      !row ||
      !props.getRows(Math.floor(pending.row / PREVIEW_PAGE_ROWS))?.[pending.row % PREVIEW_PAGE_ROWS]
    )
      return;
    if (alignStart && !tailRowsReady(pending.row)) return;
    if (!layoutReady(contentRef.current!)) return;
    const bounds = row.getBoundingClientRect();
    const viewport = node.getBoundingClientRect();
    const delta =
      alignStart || bounds.top < viewport.top
        ? bounds.top - viewport.top
        : Math.min(bounds.bottom, bounds.top + viewport.height) > viewport.bottom
          ? Math.min(bounds.bottom, bounds.top + viewport.height) - viewport.bottom
          : 0;
    if (Math.abs(delta) < 1 || pending.attempts++ >= 8) {
      pendingReveal.current = null;
      return;
    }
    const before = node.scrollTop;
    node.scrollTop += delta * (nativeTail ? 1 : step / Math.max(29, bounds.height));
    if (Math.abs(node.scrollTop - before) < 1) pendingReveal.current = null;
    else if (alignStart) pending.expectedTop = node.scrollTop;
    setTop(node.scrollTop);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Complete End-key scrolling after the final worker row has loaded and its DOM layout has settled.
  useLayoutEffect(() => {
    const node = ref.current;
    const content = contentRef.current;
    if (!node) return;
    pendingEnd.current = fixedRows ? null : pendingEndAt(node, pendingEnd.current);
    if (pendingEnd.current === null || !nativeTail || !content || !props.count) return;
    const last = props.count - 1;
    if (!props.getRows(Math.floor(last / PREVIEW_PAGE_ROWS))?.[last % PREVIEW_PAGE_ROWS]) return;
    const row = content.querySelector<HTMLElement>(`[data-preview-row="${last}"]`);
    if (!row || !layoutReady(content)) return;
    node.scrollTop = node.scrollHeight;
    setTop(node.scrollTop);
    pendingEnd.current =
      Math.abs(row.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom) < 1 &&
      tailRowsReady(last)
        ? null
        : node.scrollTop;
  });
  return (
    <div
      ref={ref}
      tabIndex={0}
      data-file-content-focus
      aria-keyshortcuts={
        props.source && !props.indexing ? "Space Shift+Space Control+G" : "Space Shift+Space"
      }
      className="min-h-0 flex-1 overflow-auto overscroll-y-contain"
      onKeyDown={(event) => {
        if (props.source && !props.indexing && isLineJumpShortcut(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
          setJumpOpen(true);
          return;
        }
        const modifiers =
          (event.altKey ? "Alt+" : "") +
          (event.ctrlKey ? "Control+" : "") +
          (event.metaKey ? "Meta+" : "") +
          (event.shiftKey ? "Shift+" : "");
        if (
          event.defaultPrevented ||
          (modifiers && !MODIFIED_SCROLL_KEYS.has(modifiers + event.key))
        )
          return;
        const node = event.currentTarget;
        const delta =
          event.key === "ArrowDown"
            ? stride
            : event.key === "ArrowUp"
              ? -stride
              : event.key === "PageDown"
                ? node.clientHeight
                : event.key === "PageUp"
                  ? -node.clientHeight
                  : event.key === " " && event.target === node
                    ? (event.shiftKey ? -1 : 1) * node.clientHeight
                    : null;
        if (delta !== null) {
          event.preventDefault();
          scrollRows(node, delta, true);
        } else if (event.key === "Home" || event.key === "End") {
          event.preventDefault();
          pendingReveal.current = null;
          node.scrollTop = event.key === "Home" ? 0 : node.scrollHeight;
          pendingEnd.current = event.key === "End" ? node.scrollTop : null;
          setTop(node.scrollTop);
        }
      }}
      onScroll={(event) => {
        const node = event.currentTarget;
        const scrolled = readTop(node);
        pendingRestore.current = undefined;
        const atEnd = scrolled > 0 && node.scrollHeight - node.clientHeight - scrolled <= 1;
        // Native scrolling can move away from the last offset written by the End effects.
        pendingEnd.current = pendingEndAt(node, pendingEnd.current);
        pendingReveal.current = pendingRevealAt(node, pendingReveal.current);
        savedRowPositions.set(positionKey, {
          position:
            atEnd && !props.indexing
              ? "end"
              : Math.min(
                  props.count - 1,
                  Math.floor(logicalRow(scrolled, scrollModel.current)) + headerRows,
                ),
          revealKey: handledReveal.current,
        });
        if (batchRows > 1) {
          const batchHeight = stride * batchRows;
          setTop(Math.floor(scrolled / batchHeight) * batchHeight);
        } else if (!moveWithinRow(scrolled) || requestedTop.current !== top) {
          setTop(scrolled);
        }
      }}
    >
      {jumpOpen && (
        <LineJump
          count={props.count}
          onDismiss={() => setJumpOpen(false)}
          onJump={(line) => {
            setJumpOpen(false);
            if (line !== undefined) {
              if (recordJump && ref.current) {
                const row = logicalRow(readTop(ref.current), scrollModel.current);
                recordJump(line, Math.min(props.count, Math.floor(row) + 1));
              }
              setTarget(line);
              goToLine(line);
            }
            ref.current?.focus({ preventScroll: true });
          }}
        />
      )}
      <div className="relative" style={{ height: scrollHeight }}>
        {props.source && <ReadingCaret container={ref} plain scrollScale={scrollScale} />}
        {props.measureWrappedRows ? (
          <div
            ref={rowProbeRef}
            aria-hidden="true"
            className="pointer-events-none invisible absolute top-0 left-0 h-0 w-0 overflow-hidden"
          />
        ) : null}
        <div
          ref={contentRef}
          className={unwrapped ? "absolute left-0 w-max min-w-full" : "absolute inset-x-0"}
          style={{ top: contentTop(position.top) }}
        >
          {Array.from({ length: pageCount }, (_, offset) => (
            <RowPage
              key={page + offset}
              {...props}
              revealLine={target ?? props.revealLine ?? null}
              page={page + offset}
              rowHeights={activeRowHeights}
              skip={offset === 0 ? mountedStart % PREVIEW_PAGE_ROWS : 0}
              limit={visibleEnd - offset * PREVIEW_PAGE_ROWS}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

const BASE_ROW_HEIGHT = 29;
const CELL_HORIZONTAL_INSET = 25;
const CELL_VERTICAL_INSET = 13;
const MAX_MEASURED_CELLS_PER_ROW = 16;
// Wider than any common glyph, so estimates never undercount lines.
const MAX_GLYPH_WIDTH_EM = 1.35;
const MAX_CACHED_ROW_HEIGHTS = 512;
const MAX_SYNC_SCAN_CHARS = 128_000;
const PROBE_CELL_CLASS_NAME =
  "box-border border-r border-b border-transparent px-3 py-1.5 whitespace-pre-wrap break-words tabular-nums";

interface CachedRowHeight {
  row: readonly string[];
  height: number;
}

interface RowCellCandidate {
  readonly column: number;
  readonly text: string;
  readonly upperLines: number;
}

/** Conservative greedy word-wrap upper bound on rendered lines without native text shaping. */
function estimateUpperLines(text: string, innerWidth: number, fontSize: number): number {
  const length = text.length;
  let lines = 1;
  let lineWidth = 0;
  let wordWidth = 0;
  for (let index = 0; index < length; index++) {
    const code = text.charCodeAt(index);
    if (code === 10 || code === 13) {
      if (code === 13 && index + 1 < length && text.charCodeAt(index + 1) === 10) index++;
      if (wordWidth > 0) {
        if (lineWidth > 0 && lineWidth + wordWidth > innerWidth) lines++;
        wordWidth = 0;
      }
      lines++;
      lineWidth = 0;
      continue;
    }
    if (code === 32 || code === 9) {
      const spaceWidth = (code === 9 ? 4.5 : 0.38) * fontSize;
      if (wordWidth > 0) {
        if (lineWidth > 0 && lineWidth + wordWidth > innerWidth) {
          lines++;
          lineWidth = wordWidth;
        } else {
          lineWidth += wordWidth;
        }
        wordWidth = 0;
      }
      lineWidth += spaceWidth;
      if (lineWidth > innerWidth) {
        lines++;
        lineWidth = 0;
      }
      continue;
    }
    const charWidth = MAX_GLYPH_WIDTH_EM * fontSize;
    wordWidth += charWidth;
    if (wordWidth > innerWidth) {
      if (lineWidth > 0) {
        lines++;
        lineWidth = 0;
      }
      lines++;
      wordWidth = charWidth;
    }
  }
  if (wordWidth > 0 && lineWidth > 0 && lineWidth + wordWidth > innerWidth) lines++;
  return lines;
}

function collectRowHeightCandidates(
  row: readonly string[],
  columns: number,
  sizes: readonly number[],
  fontSize: number,
): { candidates: RowCellCandidate[]; scannedChars: number } {
  const candidates: RowCellCandidate[] = [];
  const limit = Math.min(columns, row.length);
  const maxGlyphWidth = fontSize * MAX_GLYPH_WIDTH_EM;
  let scannedChars = 0;
  for (let column = 0; column < limit; column++) {
    const text = row[column];
    if (!text) continue;
    const width = sizes[column];
    if (!width) continue;
    const innerWidth = Math.max(1, width - CELL_HORIZONTAL_INSET);
    const hasControlWhitespace = text.includes("\n") || text.includes("\r") || text.includes("\t");
    if (!hasControlWhitespace && text.length * maxGlyphWidth <= innerWidth) continue;
    scannedChars += text.length;
    const upperLines = estimateUpperLines(text, innerWidth, fontSize);
    if (!hasControlWhitespace && upperLines <= 1) continue;
    candidates.push({ column, text, upperLines });
  }
  if (candidates.length > MAX_MEASURED_CELLS_PER_ROW) {
    candidates.sort((left, right) => right.upperLines - left.upperLines);
  }
  return { candidates, scannedChars };
}

function measureProbeEntries(
  probe: HTMLElement,
  entries: ReadonlyArray<{ index: number; column: number; text: string }>,
  sizes: readonly number[],
  results: Map<number, CachedRowHeight>,
): void {
  if (entries.length === 0) return;
  const doc = probe.ownerDocument;
  const fragment = doc.createDocumentFragment();
  const nodes: Array<{ index: number; node: HTMLDivElement }> = [];
  for (const entry of entries) {
    const node = doc.createElement("div");
    node.className = PROBE_CELL_CLASS_NAME;
    node.style.width = `${sizes[entry.column]}px`;
    node.textContent = entry.text;
    fragment.append(node);
    nodes.push({ index: entry.index, node });
  }
  probe.replaceChildren(fragment);
  for (const { index, node } of nodes) {
    const height = node.getBoundingClientRect().height;
    const current = results.get(index);
    if (current && height > current.height) current.height = height;
  }
  probe.replaceChildren();
}

function measureRowsFullHeight(
  probe: HTMLElement,
  rows: ReadonlyArray<{ index: number; row: readonly string[] }>,
  columns: number,
  sizes: readonly number[],
  fontSize: number,
  lineHeight: number,
  maxScanChars: number,
): { measured: Map<number, CachedRowHeight>; remaining: boolean } {
  const measured = new Map<number, CachedRowHeight>();
  const firstPassEntries: Array<{ index: number; column: number; text: string }> = [];
  const overflowRows: Array<{ index: number; candidates: RowCellCandidate[] }> = [];
  let scannedChars = 0;
  let remaining = false;
  for (const { index, row } of rows) {
    if (measured.size > 0 && scannedChars >= maxScanChars) {
      remaining = true;
      break;
    }
    const collected = collectRowHeightCandidates(row, columns, sizes, fontSize);
    scannedChars += collected.scannedChars;
    measured.set(index, { row, height: BASE_ROW_HEIGHT });
    const firstBatchCount = Math.min(collected.candidates.length, MAX_MEASURED_CELLS_PER_ROW);
    for (let candidateIndex = 0; candidateIndex < firstBatchCount; candidateIndex++) {
      const candidate = collected.candidates[candidateIndex]!;
      firstPassEntries.push({ index, column: candidate.column, text: candidate.text });
    }
    if (collected.candidates.length > MAX_MEASURED_CELLS_PER_ROW) {
      overflowRows.push({ index, candidates: collected.candidates });
    }
  }
  measureProbeEntries(probe, firstPassEntries, sizes, measured);
  if (overflowRows.length > 0) {
    const secondPassEntries: Array<{ index: number; column: number; text: string }> = [];
    for (const { index, candidates } of overflowRows) {
      const bestHeight = measured.get(index)?.height ?? BASE_ROW_HEIGHT;
      const measuredLines = Math.max(
        1,
        Math.floor((bestHeight - CELL_VERTICAL_INSET + 0.5) / lineHeight),
      );
      for (
        let candidateIndex = MAX_MEASURED_CELLS_PER_ROW;
        candidateIndex < candidates.length;
        candidateIndex++
      ) {
        const candidate = candidates[candidateIndex]!;
        if (candidate.upperLines <= measuredLines) break;
        secondPassEntries.push({ index, column: candidate.column, text: candidate.text });
      }
    }
    measureProbeEntries(probe, secondPassEntries, sizes, measured);
  }
  return { measured, remaining };
}

function sameRowCells(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function sameRowHeightMap(
  left: ReadonlyMap<number, number>,
  right: ReadonlyMap<number, number>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [index, height] of left) {
    if (right.get(index) !== height) return false;
  }
  return true;
}

function columnLabel(index: number): string {
  let label = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26))
    label = String.fromCharCode(65 + ((value - 1) % 26)) + label;
  return label;
}
