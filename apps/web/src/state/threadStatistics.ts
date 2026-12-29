import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { OrchestrationV2ThreadShell, type ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";

const key = "t3code:sidebar-statistics:v1";
const Statistics = Schema.Struct({
  activityCounts: OrchestrationV2ThreadShell.fields.activityCounts,
  reportedUsage: OrchestrationV2ThreadShell.fields.reportedUsage,
});
const Cache = Schema.Record(Schema.String, Statistics);
const useCache = create<typeof Cache.Type>(() => readLocalStorageValue(key, {}, Cache));
let pendingWrite: ReturnType<typeof setTimeout> | undefined;

function flushStatistics() {
  clearTimeout(pendingWrite);
  pendingWrite = undefined;
  globalThis.window?.removeEventListener("pagehide", flushStatistics);
  writeLocalStorageValue(key, useCache.getState(), {}, Cache);
}

const actions = new Set([
  "command_execution",
  "dynamic_tool",
  "file_change",
  "file_search",
  "web_search",
  "subagent",
]);

function summarizeThread(
  projection: Pick<ThreadStructure, "turnItems" | "providerTurns">,
  partial: boolean,
): typeof Statistics.Type {
  let turns = 0,
    steps = 0;
  for (const item of projection.turnItems) {
    if (item.type === "user_message") turns++;
    else if (actions.has(item.type)) steps++;
  }
  let input = 0,
    output = 0,
    cached = 0,
    hasTokens = false,
    hasCache = true;
  let incomplete = partial;
  for (const turn of projection.providerTurns) {
    const usage = turn.turnTokenUsage;
    if (turn.status === "running" || usage?.localCommand) continue;
    if (usage?.usageStatus !== "complete") incomplete = true;
    if (
      usage?.inputTokens === undefined ||
      usage.cachedInputTokens === undefined ||
      usage.cachedInputTokens > usage.inputTokens
    )
      hasCache = false;
    else cached += usage.cachedInputTokens;
    if (usage?.inputTokens !== undefined || usage?.outputTokens !== undefined) hasTokens = true;
    input += usage?.inputTokens ?? 0;
    output += usage?.outputTokens ?? 0;
  }
  return {
    activityCounts: { turns, steps },
    ...(hasTokens
      ? { reportedUsage: { input, output, cached: hasCache ? cached : null, partial: incomplete } }
      : {}),
  };
}

export function rememberThreadStatistics(
  ref: ScopedThreadRef,
  projection: ThreadStructure,
  partial: boolean,
) {
  if (!projection.turnItems.length && !projection.providerTurns.length) return;
  const id = scopedThreadKey(ref);
  const entries = useCache.getState();
  const previous = entries[id];
  const summary = summarizeThread(projection, partial);
  if (previous && JSON.stringify(previous) === JSON.stringify(summary)) return;
  const next = Object.fromEntries([
    ...Object.entries(entries)
      .filter(([k]) => k !== id)
      .slice(-255),
    [id, summary],
  ]);
  useCache.setState(next, true);
  // Keep hover counts live, but encode the full cache only once per burst. A long
  // stream still checkpoints every half second, and a departing page flushes early.
  if (pendingWrite === undefined) {
    pendingWrite = setTimeout(flushStatistics, 500);
    globalThis.window?.addEventListener("pagehide", flushStatistics);
  }
}

export function useThreadStatistics(thread: EnvironmentThreadShell) {
  const id = scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });
  const fallback = useCache((cache) => (thread.activityCounts ? undefined : cache[id]));
  return fallback
    ? {
        ...thread,
        activityCounts: fallback.activityCounts,
        reportedUsage: thread.reportedUsage ?? fallback.reportedUsage,
      }
    : thread;
}
