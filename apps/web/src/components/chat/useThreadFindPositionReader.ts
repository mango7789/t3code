import { useLayoutEffect } from "react";
import type { RunAttemptId, RunId } from "@t3tools/contracts";
import {
  timelineTurnFoldRunIdsByEntryId,
  type MessagesTimelineRow,
  type TimelineTurnFoldInput,
} from "./MessagesTimeline.logic";
import type { ThreadFindPositionReader } from "./threadFind";
import { attachThreadFindTimeline } from "./threadFindStore";
import { readThreadFindPosition } from "./threadFindPosition";

/** Hands thread find how to read the find position of this timeline's viewport. */
export function useThreadFindPositionReader({
  threadKey,
  navigate,
  timelineViewportElement,
  findFoldRunIds,
  foldInput,
  rows,
  contentInsetEndAdjustment,
}: {
  readonly threadKey: string;
  readonly navigate: () => void;
  readonly timelineViewportElement: HTMLDivElement | null;
  readonly findFoldRunIds: ReadonlyMap<string, RunId> | null;
  readonly foldInput: TimelineTurnFoldInput;
  readonly rows: MessagesTimelineRow[];
  readonly contentInsetEndAdjustment: number;
}) {
  // Layout effect so a find opened right after a thread switch reads this viewport.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches the timeline viewport's position reader to the thread find registry
  useLayoutEffect(() => {
    if (!timelineViewportElement) return;
    const read: ThreadFindPositionReader = (query) => {
      let foldRunIds = findFoldRunIds;
      return readThreadFindPosition(
        timelineViewportElement,
        query,
        (rowId) => {
          const start = rows.findIndex((row) => row.id === rowId);
          const turns = new Set<RunId>();
          const attempts = new Map<RunAttemptId, RunId>();
          let visibleId: string | undefined;
          for (let index = Math.max(0, start); index < rows.length; index++) {
            const row = rows[index]!;
            if (row.kind === "message" || row.kind === "proposed-plan") {
              visibleId = row.id;
              break;
            }
            if (row.kind === "turn-fold") turns.add(row.runId);
            if (row.kind === "attempt-fold") attempts.set(row.attemptId, row.runId);
          }
          if (turns.size === 0 && attempts.size === 0) return visibleId;
          if (turns.size > 0 && !foldRunIds) {
            foldRunIds = timelineTurnFoldRunIdsByEntryId(foldInput);
          }
          // A fold can leave an earlier reply visible. Resolve both in timeline order.
          return foldInput.timelineEntries.find((entry) => {
            if (entry.id === visibleId) return true;
            if (
              entry.kind !== "proposed-plan" &&
              (entry.kind !== "message" || entry.message.role !== "assistant")
            )
              return false;
            const turn = foldRunIds?.get(entry.id);
            if (turn !== undefined && turns.has(turn)) return true;
            if (!entry.attempt) return false;
            const runId = entry.kind === "message" ? entry.message.runId : entry.proposedPlan.runId;
            return runId != null && attempts.get(entry.attempt.id) === runId;
          })?.id;
        },
        contentInsetEndAdjustment,
      );
    };
    return attachThreadFindTimeline({ threadKey, readPosition: read, navigate });
  }, [
    contentInsetEndAdjustment,
    findFoldRunIds,
    foldInput,
    navigate,
    threadKey,
    rows,
    timelineViewportElement,
  ]);
}
