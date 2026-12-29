import { isProviderNativeSubagentThread, type ScopedThreadRef } from "@t3tools/contracts";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { deriveReportedModelSelection } from "@t3tools/client-runtime/state/thread-execution";
import { useState } from "react";
import { shallow } from "zustand/shallow";
import { useShallow } from "zustand/react/shallow";
import { latestMeasuredTurn } from "../../lib/contextWindow";
import {
  useQuietThreadProjectionSelector,
  useQuietThreadVisibleTurnItems,
} from "../../state/entities";
import { selectRevertHistory } from "../ChatView.logic";

function createChatThreadSelector() {
  let previous: ThreadStructure | null = null;
  return (next: ThreadStructure | null) => {
    // ThreadTimeline reads live node links itself. Only a provider-native
    // subagent derives its running status directly from its root node here.
    if (
      previous &&
      next &&
      previous.nodes !== next.nodes &&
      !isProviderNativeSubagentThread(next.thread) &&
      shallow(previous, { ...next, nodes: previous.nodes })
    ) {
      return previous;
    }
    previous = next;
    return next;
  };
}

// Keep the history scans together so local composer and panel updates reuse the same snapshot.
export function useChatThreadSnapshot(ref: ScopedThreadRef | null) {
  const [selectChatThread] = useState(createChatThreadSelector);
  const serverProjection = useQuietThreadProjectionSelector(ref, selectChatThread);
  const serverVisibleTurnItems = useQuietThreadVisibleTurnItems(ref);
  const revertHistory = useShallow(selectRevertHistory)(serverProjection);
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
    revertHistory,
    reportedModelSelection,
    retainedTurns,
    lastCompletedTurn,
    activeThreadLiveTokenUsage,
    activeContextWindow,
    hasDeferredTurnWork,
    latestServerUserItem,
  };
}
