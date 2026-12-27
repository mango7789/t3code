import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import type { RunId } from "@t3tools/contracts";
import type { MessageResolver } from "../../i18n/messages";
import {
  createRestartCardsProjector,
  createTurnEditsProjector,
  type RestartRun,
  type TurnEdit,
} from "../../lib/turnFiles";
import type { TurnDiffSummary } from "../../types";
import {
  computeStableMessagesTimelineRows,
  type MessagesTimelineRowsInput,
  sameRowsInput,
  deriveMessagesTimelineRowsWithState,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import { type HandoffTimelineRun } from "./V2LifecycleRow";

const EMPTY_TIMELINE_RUNS: ReadonlyArray<HandoffTimelineRun> = [];

function sameHandoffRun(a: HandoffTimelineRun, b: HandoffTimelineRun) {
  return (
    a.id === b.id &&
    a.ordinal === b.ordinal &&
    a.providerInstanceId === b.providerInstanceId &&
    a.modelSelection.instanceId === b.modelSelection.instanceId &&
    a.modelSelection.model === b.modelSelection.model
  );
}

function createHandoffRunsProjector() {
  let source: ReadonlyArray<HandoffTimelineRun> | null = null;
  let value: ReadonlyArray<HandoffTimelineRun> = EMPTY_TIMELINE_RUNS;
  return (runs: ReadonlyArray<HandoffTimelineRun>): ReadonlyArray<HandoffTimelineRun> => {
    if (source === runs) return value;
    if (
      runs.length !== value.length ||
      runs.some((run, index) => !sameHandoffRun(run, value[index]!))
    ) {
      value = runs.map((run) => ({
        id: run.id,
        ordinal: run.ordinal,
        providerInstanceId: run.providerInstanceId,
        modelSelection: run.modelSelection,
      }));
    }
    source = runs;
    return value;
  };
}

export function useStableHandoffRuns(
  runs: ReadonlyArray<HandoffTimelineRun>,
): ReadonlyArray<HandoffTimelineRun> {
  const [project] = useState(createHandoffRunsProjector);
  return project(runs);
}

export function useStableTurnEdits(
  items: readonly ThreadStructureVisibleTurnItem[],
  cwd?: string,
): ReadonlyMap<RunId, readonly TurnEdit[]> {
  const [project] = useState(createTurnEditsProjector);
  return project(items, cwd);
}

export function useStableRestartCards(
  runs: readonly RestartRun[],
  summaries: readonly TurnDiffSummary[],
  edits: ReadonlyMap<RunId, readonly TurnEdit[]> | undefined,
): ReadonlyMap<RunId, TurnDiffSummary | null> | undefined {
  const [project] = useState(createRestartCardsProjector);
  return project(runs, summaries, edits);
}

type TimelineRowsEntry = ReturnType<typeof deriveMessagesTimelineRowsWithState> & {
  readonly identity: string;
  readonly locale: string;
};

function createRowsProjector() {
  let current: TimelineRowsEntry | undefined;
  // Retain derived rows only while their exact timelineEntries array stays alive.
  const cachedByEntries = new WeakMap<
    MessagesTimelineRowsInput["timelineEntries"],
    TimelineRowsEntry
  >();
  return (
    identity: string,
    locale: string,
    input: MessagesTimelineRowsInput,
    resolve: MessageResolver,
  ) => {
    if (current?.identity !== identity) {
      if (current && current.input.timelineEntries.length > 0) {
        cachedByEntries.set(current.input.timelineEntries, current);
      }
      current = cachedByEntries.get(input.timelineEntries);
    }
    const previous = current?.identity === identity && current.locale === locale ? current : null;
    if (previous && sameRowsInput(previous.input, input)) return previous.rows;
    const projection = deriveMessagesTimelineRowsWithState(input, previous, resolve);
    // Patch the rows we actually displayed. Keeping the pre-stabilization rows would
    // repeat the same history comparisons on every subsequent reasoning delta.
    const rows = previous
      ? computeStableMessagesTimelineRows(projection.rows, previous.rows)
      : projection.rows;
    current = { identity, locale, input, rows };
    return rows;
  };
}

/**
 * Rows derived from the previous projection of the same list, so a streamed
 * text update patches its message rows instead of deriving every row again.
 */
export function useIncrementalTimelineRows(
  identity: string,
  input: MessagesTimelineRowsInput,
): MessagesTimelineRow[] {
  // Keyed on the locale: without a GTProvider, useMessages() returns a new function every render.
  const locale = useLocale();
  const resolve = useMessages();
  const [project] = useState(createRowsProjector);
  return project(identity, locale, { ...input, locale }, resolve);
}
