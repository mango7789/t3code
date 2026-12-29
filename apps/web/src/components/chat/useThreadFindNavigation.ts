import type { LegendListRef } from "@legendapp/list/react";
import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { TimelineEntry } from "../../session-logic";
import type { ThreadFindMatch } from "./threadFind";
import { useThreadFindHighlights } from "./threadFindHighlights";
import type { TimelineViewport } from "./timelineViewport";

const FIND_MATCH_VIEW_MARGIN = 96;
const FIND_SCROLL_VIEWPORT_SELECTOR =
  'pre, .chat-markdown-table-container [data-slot="scroll-area-viewport"]';

type FindEntries = readonly TimelineEntry[];

interface RevealInputs {
  readonly matchKey: string | null;
  readonly rowIndex: number;
  readonly entries: FindEntries;
  readonly listReady: boolean;
  readonly historyLoading: boolean;
  readonly historyError: string | null;
  readonly contentInsetEndAdjustment: number;
  readonly container: HTMLElement | null;
}

/** Positioning bookkeeping that outlives a render: pending jumps and the pinned match during paging. */
interface RevealState {
  positioning: { key: string; rowIndex: number; entries: FindEntries } | null;
  settledMatch: string | null;
  activeRange: Range | null;
  pagingPosition: { key: string; entries: FindEntries; top: number } | null;
  /** A null index means the reader took over scrolling after this navigation. */
  revealedMatch: { key: string; rowIndex: number | null } | null;
  positionedEntries: FindEntries | null;
}

/**
 * Brings the active match into view. Async continuations re-enter with the
 * inputs current by then, and stop once the match changes or the list unmounts.
 */
function revealThreadFindMatch(
  range: Range | null,
  inputs: RevealInputs,
  context: {
    readonly state: RevealState;
    readonly listRef: RefObject<LegendListRef | null>;
    readonly readInputs: () => RevealInputs;
  },
): void {
  const { state, listRef, readInputs } = context;
  const {
    matchKey,
    rowIndex,
    entries,
    listReady,
    historyLoading,
    historyError,
    contentInsetEndAdjustment,
    container,
  } = inputs;
  if (!matchKey) {
    // Escape can close find while older work is still arriving. Hand the
    // selected row to the list unless the reader already moved elsewhere.
    const node = state.activeRange?.startContainer;
    if (state.revealedMatch?.rowIndex != null && node && container?.contains(node)) {
      const key =
        node.parentElement?.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
      if (key) listRef.current?.anchorVisibleContent({ key });
    }
    state.activeRange = null;
    state.positioning = null;
    state.positionedEntries = null;
    state.settledMatch = null;
    state.revealedMatch = null;
    state.pagingPosition = null;
    return;
  }
  state.activeRange = range;
  const list = listRef.current;
  const released = () =>
    state.revealedMatch?.key === matchKey && state.revealedMatch.rowIndex === null;
  if (released()) return;
  const stillCurrent = () =>
    list !== null && listRef.current === list && readInputs().matchKey === matchKey && !released();
  const revealAgain = () => revealThreadFindMatch(state.activeRange, readInputs(), context);
  const pagingPosition = state.pagingPosition;
  if (pagingPosition && pagingPosition.key !== matchKey) state.pagingPosition = null;
  if (
    range?.startContainer.isConnected &&
    pagingPosition?.key === matchKey &&
    pagingPosition.entries !== entries
  ) {
    const restore = () => {
      const pinned = state.pagingPosition;
      const currentRange = state.activeRange;
      if (!stillCurrent() || !pinned || !currentRange?.startContainer.isConnected) return;
      const delta = currentRange.getBoundingClientRect().top - pinned.top;
      const scroll = listRef.current?.getState?.().scroll;
      if (Math.abs(delta) >= 1 && typeof scroll === "number")
        listRef.current?.scrollToOffset({ offset: scroll + delta, animated: false });
    };
    pagingPosition.entries = entries;
    restore();
    // The list measures newly inserted activity after the first layout pass.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        restore();
        if (!readInputs().historyLoading && state.pagingPosition === pagingPosition)
          state.pagingPosition = null;
      }),
    );
  }
  if (historyError) state.pagingPosition = null;
  if (!listReady || rowIndex < 0) return;
  if (state.revealedMatch?.key === matchKey && state.revealedMatch.rowIndex === rowIndex) return;
  // A prepend can land after the row becomes visible but before scrollToIndex
  // resolves. Its old DOM bounds cannot confirm the target at the new index.
  const shifted =
    state.revealedMatch?.key === matchKey ||
    (state.positioning?.key === matchKey && state.positioning.rowIndex !== rowIndex);
  const materialize = () => {
    const previous = state.positioning;
    if (
      !list ||
      (previous?.key === matchKey && previous.rowIndex === rowIndex && previous.entries === entries)
    )
      return;
    // Activity can insert rows during LegendList layout; retarget pending jumps.
    const request = { key: matchKey, rowIndex, entries };
    state.positioning = request;

    void list
      .scrollToIndex({
        index: rowIndex,
        animated: false,
        viewOffset: FIND_MATCH_VIEW_MARGIN,
      })
      .then(() => {
        if (state.positioning !== request || !stillCurrent()) return;

        state.positionedEntries = entries;
        state.settledMatch = matchKey;
        revealAgain();
      });
  };
  if (shifted) {
    // Expanding deferred work can prepend several pages after the jump's
    // history request has finished. The old DOM range still has its old bounds.
    state.revealedMatch = null;
    state.settledMatch = null;
    state.positionedEntries = null;
  }
  if (shifted || !range?.startContainer.isConnected) {
    if (container) materialize();
    return;
  }

  for (
    let horizontalViewport = range.startContainer.parentElement?.closest<HTMLElement>(
      FIND_SCROLL_VIEWPORT_SELECTOR,
    );
    horizontalViewport;
    horizontalViewport = horizontalViewport.parentElement?.closest<HTMLElement>(
      FIND_SCROLL_VIEWPORT_SELECTOR,
    )
  ) {
    const rect = range.getBoundingClientRect();
    const viewport = horizontalViewport.getBoundingClientRect();
    const cell = range.startContainer.parentElement?.closest("td, th");
    const first = cell?.parentElement?.firstElementChild;
    const left =
      first && first !== cell && cell?.closest("table") === horizontalViewport.firstElementChild
        ? first.getBoundingClientRect().right
        : viewport.left;
    if (rect.left < left) horizontalViewport.scrollLeft += rect.left - left - 16;
    else if (rect.right > viewport.right)
      horizontalViewport.scrollLeft += rect.right - viewport.right + 16;
  }
  const rect = range.getBoundingClientRect();
  const viewport = container?.getBoundingClientRect();
  if (!viewport || rect.height === 0) return;
  const margin = Math.min(
    FIND_MATCH_VIEW_MARGIN,
    Math.max(0, (viewport.height - contentInsetEndAdjustment - rect.height) / 2),
  );
  const top = viewport.top + margin;
  const bottom = viewport.bottom - margin - contentInsetEndAdjustment;
  // A match taller than the space above the composer aligns its top; aligning its bottom would
  // push the top out and the next pass would scroll back, so the timeline would oscillate.
  const delta =
    rect.top < top
      ? rect.top - top
      : rect.bottom > bottom
        ? Math.min(rect.bottom - bottom, rect.top - top)
        : 0;
  // DOM text can precede settled row sizes; wait before measuring offscreen matches.
  if (
    Math.abs(delta) >= 1 &&
    state.positionedEntries !== entries &&
    state.settledMatch !== matchKey
  ) {
    materialize();
    return;
  }
  const scroll = list?.getState?.().scroll;
  state.positionedEntries = entries;

  state.revealedMatch = { key: matchKey, rowIndex };
  if (historyLoading) state.pagingPosition = { key: matchKey, entries, top: rect.top - delta };
  if (Math.abs(delta) >= 1 && typeof scroll === "number") {
    list?.scrollToOffset({ offset: scroll + delta, animated: false });
    requestAnimationFrame(() => {
      if (!stillCurrent()) return;
      if (
        listRef.current?.getState?.().scroll === scroll &&
        range.getBoundingClientRect().top === rect.top
      )
        return;
      state.revealedMatch = null;
      revealAgain();
    });
  }
}

export function useThreadFindNavigation({
  container,
  viewport,
  query,
  match,
  navigationId,
  rowIndex,
  entries,
  listRef,
  contentInsetEndAdjustment,
  listReady,
  historyControls,
}: {
  container: HTMLElement | null;
  viewport: TimelineViewport | null;
  query: string;
  match: ThreadFindMatch | null;
  navigationId: number;
  rowIndex: number;
  entries: FindEntries;
  listRef: RefObject<LegendListRef | null>;
  contentInsetEndAdjustment: number;
  listReady: boolean;
  historyControls?:
    | {
        readonly hasMoreHistory: boolean;
        readonly gaps?: ReadonlyArray<unknown>;
        readonly loading: boolean;
        readonly error: string | null;
        readonly onLoadEarlier: (throughEntryId?: string, runId?: ThreadFindMatch["runId"]) => void;
      }
    | undefined;
}) {
  const matchKey = match ? `${navigationId}:${query}:${match.entryId}:${match.occurrence}` : null;
  const historyLoading = historyControls?.loading ?? false;
  const historyError = historyControls?.error ?? null;
  const stateRef = useRef<RevealState>({
    positioning: null,
    settledMatch: null,
    activeRange: null,
    pagingPosition: null,
    revealedMatch: null,
    positionedEntries: null,
  });
  const readInputs = useEffectEvent((): RevealInputs => ({
    matchKey,
    rowIndex,
    entries,
    listReady,
    historyLoading,
    historyError,
    contentInsetEndAdjustment,
    container,
  }));
  // H/Z: stays an effect. The listener compares against the entries rendered at
  // scroll time; the viewport ref callback in MessagesTimeline cannot read
  // them without a latest-ref mirror, and capturing them would re-attach the
  // viewport (observers, citation dismissal) on every streamed entry.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches a scroll listener to the timeline container to track the active match position
  useEffect(() => {
    if (!container) return;
    const stopNavigation = viewport?.subscribe(() => {
      // The opening restore announces its own navigation before find can take over.
      const { matchKey, listReady } = readInputs();
      if (!matchKey || !listReady) return;
      const state = stateRef.current;
      state.revealedMatch = { key: matchKey, rowIndex: null };
      state.positioning = null;
      state.pagingPosition = null;
    });
    const onScroll = () => {
      const state = stateRef.current;
      const position = state.pagingPosition;
      const range = state.activeRange;
      if (
        !position ||
        position.entries !== readInputs().entries ||
        !range?.startContainer.isConnected
      )
        return;
      const rect = range.getBoundingClientRect();
      const viewport = container.getBoundingClientRect();
      if (rect.bottom < viewport.top || rect.top > viewport.bottom) state.pagingPosition = null;
      else position.top = rect.top;
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      stopNavigation?.();
      container.removeEventListener("scroll", onScroll);
    };
  }, [container, viewport]);
  const requestedPagesRef = useRef<{ key: string | null; pages: Set<string> }>({
    key: null,
    pages: new Set(),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests earlier history pages until the active match's entry is loaded
  useEffect(() => {
    if (requestedPagesRef.current.key !== matchKey)
      requestedPagesRef.current = { key: matchKey, pages: new Set() };
    if (!match || !listReady || rowIndex >= 0 || !historyControls || historyControls.loading)
      return;
    const cursors: string[] = [];
    for (const entry of entries) {
      if (entry.id === match.entryId) return;
      if (entry.kind !== "work" || (match.runId !== null && entry.entry.runId !== match.runId))
        continue;
      const work = entry.entry.projectedItem?.item.deferredWork;
      if (work?.deferredTurn) cursors.push(work.cursor);
    }
    // An entry the timeline lacks is above its top, in a gap a jump left, or inside a deferred turn.
    if (!historyControls.hasMoreHistory && !historyControls.gaps?.length && cursors.length === 0)
      return;
    // A failed request is not retried for the same match and page; a new match retries.
    const cursor = `${entries[0]?.id ?? "first"}:${cursors.join("\n")}`;
    if (requestedPagesRef.current.pages.has(cursor)) return;
    requestedPagesRef.current.pages.add(cursor);

    historyControls.onLoadEarlier(match.entryId, match.runId);
  }, [entries, historyControls, listReady, match, matchKey, rowIndex]);
  const reveal = useEffectEvent((range: Range | null, inputs: RevealInputs) =>
    revealThreadFindMatch(range, inputs, { state: stateRef.current, listRef, readInputs }),
  );

  useThreadFindHighlights({
    container,
    query,
    activeRowId: match?.entryId ?? null,
    activeOccurrence: match?.occurrence ?? 0,
    navigationId,
    onActiveRange: (range) => reveal(range, readInputs()),
  });
  // Positioning also depends on the list: a loaded page or a shifted row must
  // retry the jump for the same selection. Declared after the highlight
  // effects so it reuses the range they just resolved.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list to the active match after commit when rows or the loaded page change
  useEffect(() => {
    reveal(stateRef.current.activeRange, {
      matchKey,
      rowIndex,
      entries,
      listReady,
      historyLoading,
      historyError,
      contentInsetEndAdjustment,
      container,
    });
  }, [
    container,
    matchKey,
    rowIndex,
    entries,
    listReady,
    historyLoading,
    historyError,
    contentInsetEndAdjustment,
  ]);
}
