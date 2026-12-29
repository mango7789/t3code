import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { deriveReportedModelSelection } from "@t3tools/client-runtime/state/thread-execution";
import { latestMeasuredTurn } from "../../lib/contextWindow";
import { useQuietThreadProjection, useQuietThreadVisibleTurnItems } from "../../state/entities";

// Keep the history scans together so local composer and panel updates reuse the same snapshot.
export function useChatThreadSnapshot(ref: ScopedThreadRef | null) {
  const serverProjection = useQuietThreadProjection(ref)?.projection ?? null;
  const serverVisibleTurnItems = useQuietThreadVisibleTurnItems(ref);
  const reportedModelSelection = serverProjection
    ? deriveReportedModelSelection(serverProjection)
    : null;
  const activeProviderThread = serverProjection?.providerThreads.find(
    (thread) => thread.id === serverProjection.thread.activeProviderThreadId,
  );
  const retainedTurns = serverProjection ? keptProviderTurns(serverProjection) : [];
  const lastCompletedTurn = activeProviderThread
    ? latestMeasuredTurn(retainedTurns, activeProviderThread.id)
    : undefined;
  const activeThreadLiveTokenUsage = latestProviderTurnTokenUsage(
    retainedTurns,
    serverProjection,
    activeProviderThread,
  );
  const activeContextWindow = deriveLatestContextWindowSnapshot(
    serverVisibleTurnItems,
    activeThreadLiveTokenUsage,
    activeProviderThread,
  );
  const hasDeferredTurnWork = serverVisibleTurnItems.some(
    (row) => row.item.deferredWork?.deferredTurn === true,
  );
  const latestServerUserItem = serverVisibleTurnItems.findLast(
    (row) => row.item.type === "user_message",
  )?.item;
  return {
    serverProjection,
    serverVisibleTurnItems,
    reportedModelSelection,
    retainedTurns,
    lastCompletedTurn,
    activeThreadLiveTokenUsage,
    activeContextWindow,
    hasDeferredTurnWork,
    latestServerUserItem,
  };
}
