import type { InlineSkill } from "@t3tools/shared/inlineSkills";
import type {
  OrchestrationV2SearchThreadResult,
  OrchestrationV2ThreadProjection,
  ProviderInstanceId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { getProjectionArrayReplacementIndex } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import { RegistryContext } from "@effect/atom-react";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { useStore } from "zustand";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { environmentThreadDetails } from "~/state/threads";
import { useDebouncedState, useThreadFindQuery } from "~/state/queries";
import type { ThemeAppearance } from "~/themePalette";
import {
  buildThreadFindInput,
  type ThreadFindMatch,
  type ThreadFindStart,
  stepThreadFindIndex,
} from "./threadFind";
import {
  CLOSED_THREAD_FIND,
  closeThreadFindIn,
  setThreadFindQuery,
  threadFindStoreOf,
  useThreadFindOpen,
  type ThreadFindLocalSelection,
  type ThreadFindState,
} from "./threadFindStore";

const EMPTY_SKILLS: readonly InlineSkill[] = [];

// Visits and node progress don't change the text indexed by ThreadFind. Skip
// known single-row tool updates too. Dynamic tools can hide an empty reply,
// and question cards can fold an answer, so leave both to the server.
function sameFindContent(
  a: OrchestrationV2ThreadProjection | undefined,
  b: OrchestrationV2ThreadProjection | undefined,
) {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    a.thread.id !== b.thread.id ||
    a.thread.projectId !== b.thread.projectId ||
    a.thread.worktreePath !== b.thread.worktreePath ||
    a.messages !== b.messages ||
    a.plans !== b.plans
  )
    return false;
  if (a.visibleTurnItems === b.visibleTurnItems) return a.turnItems === b.turnItems;
  const index = getProjectionArrayReplacementIndex(a.visibleTurnItems, b.visibleTurnItems);
  if (index === undefined) return false;
  const before = a.visibleTurnItems[index]!.item;
  const after = b.visibleTurnItems[index]!.item;
  return (
    before.id === after.id &&
    before.type === after.type &&
    (after.type === "command_execution" ||
      after.type === "file_change" ||
      after.type === "reasoning")
  );
}

export function useThreadFind({
  thread,
  enabled,
  progressive = false,
  serverSkills = false,
  providerInstanceId = null,
  skills = EMPTY_SKILLS,
}: {
  thread: ScopedThreadRef | null;
  enabled: boolean;
  progressive?: boolean;
  serverSkills?: boolean;
  providerInstanceId?: ProviderInstanceId | null;
  skills?: readonly InlineSkill[];
}) {
  const skillsKey = serverSkills
    ? skills.map(({ name, displayName }) => `${name}\0${displayName ?? ""}`).join("\n")
    : "";
  const threadKey = thread ? scopedThreadKey(thread) : null;
  const isOpen = useThreadFindOpen(thread, enabled);
  const store = threadFindStoreOf(useOwnerWindow());
  const stored = useStore(store);
  const state = isOpen ? stored : CLOSED_THREAD_FIND;
  const registry = useContext(RegistryContext);
  const liveThread = thread && isOpen ? environmentThreadDetails.threadAtom(thread) : null;
  const liveQuery = state.query.trim();
  const lastSkillsKeyRef = useRef<string | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshAfterSearchRef = useRef(false);
  const theme = useRenderedAppearance();
  const requestId =
    state.localSelection && state.localSelection.theme !== theme
      ? state.navigationId
      : state.requestId;
  const stepped = state.localSelection;
  const restart =
    stepped && stepped.theme !== theme && stepped.navigationId > state.requestId
      ? { entryId: stepped.match.entryId, occurrence: stepped.match.occurrence }
      : null;
  const setState = (update: (previous: ThreadFindState) => Partial<ThreadFindState>) =>
    store.setState((previous) => (previous.threadKey === threadKey ? update(previous) : previous));

  const remote = useServerResults(
    isOpen ? thread : null,
    state.query,
    restart ? 0 : state.offset,
    requestId,
    restart ?? state.start,
    skills,
    serverSkills,
    providerInstanceId,
    progressive,
    theme,
  );
  const status: "loading" | "error" | null = remote.error
    ? "error"
    : remote.isPending && remote.data === null
      ? "loading"
      : null;
  const localSelection = rebaseLocalSelection(
    state.localSelection,
    remote.data,
    remote.navigationId,
    theme,
  );
  const count = remote.data?.totalMatches ?? 0;
  const activeIndex = localSelection?.activeIndex ?? remote.data?.activeIndex ?? 0;
  const selectedMatch = localSelection?.match ?? remote.data?.match;
  const entryId = selectedMatch?.entryId;
  const runId = selectedMatch?.runId;
  const occurrence = selectedMatch?.occurrence;
  const counting = remote.data?.complete === false;
  const navigationId = localSelection?.navigationId ?? remote.navigationId;
  const findExpanded = isOpen && liveQuery.length > 0;
  const findQuery = isOpen && remote.data?.match ? state.query : "";
  const nextTimeline: TimelineFields = {
    findOpen: isOpen,
    findExpanded,
    findQuery,
    activeFindMatch:
      entryId !== undefined && occurrence !== undefined
        ? { entryId, runId: runId ?? null, occurrence }
        : null,
    findNavigationId: navigationId,
  };
  // Keep timeline identity stable during count and response updates to avoid extra jumps.
  const [storedTimeline, setTimeline] = useState(nextTimeline);
  let timeline = storedTimeline;
  if (!sameTimeline(timeline, nextTimeline)) {
    timeline = nextTimeline;
    setTimeline(timeline);
  }
  const match = timeline.activeFindMatch;
  const step = (delta: number) => {
    if (count === 0) {
      if (remote.isPending) remote.flush();
      return;
    }
    if (counting) return;
    setState((previous) => {
      const local = rebaseLocalSelection(
        previous.localSelection,
        remote.data,
        remote.navigationId,
        theme,
      );
      const pending = previous.navigationId !== (local?.navigationId ?? remote.navigationId);
      const selected = local?.match ?? remote.data?.match;
      const nextIndex = stepThreadFindIndex(
        local?.activeIndex ?? remote.data?.activeIndex ?? 0,
        count,
        delta,
      );
      const entry = remote.data?.navigation?.find(
        (entry) => nextIndex >= entry.startIndex && nextIndex < entry.startIndex + entry.count,
      );
      const nextNavigationId = previous.navigationId + 1;
      if (
        !pending &&
        !remote.isPending &&
        entry &&
        remote.data &&
        (!local ||
          local.base === remote.data ||
          remote.data.navigation?.some(
            (entry) =>
              entry.entryId === local.match.entryId && local.match.occurrence < entry.count,
          )) &&
        refreshTimerRef.current === null &&
        !refreshAfterSearchRef.current
      ) {
        return {
          ...previous,
          navigationId: nextNavigationId,
          localSelection: {
            theme,
            base: remote.data,
            baseNavigationId: remote.navigationId,
            activeIndex: nextIndex,
            match: {
              entryId: entry.entryId,
              runId: entry.runId,
              occurrence: nextIndex - entry.startIndex,
            },
            navigationId: nextNavigationId,
          },
        };
      }
      return {
        ...previous,
        start:
          pending || !selected
            ? previous.start
            : { entryId: selected.entryId, occurrence: selected.occurrence },
        offset: pending ? previous.offset + delta : delta,
        navigationId: nextNavigationId,
        requestId: nextNavigationId,
      };
    });
  };

  // Runs from the refresh timer and after a coalesced search settles, against
  // the results and selection showing by then.
  const refreshLiveResults = useEffectEvent(() => {
    if (!isOpen || !state.query.trim()) return;
    // Coalesce paging updates while the server counts to avoid restarting scans.
    if (progressive && remote.isPending) {
      refreshAfterSearchRef.current = true;
      return;
    }
    if (!match || state.navigationId !== navigationId) {
      remote.refresh();
      return;
    }
    const start = { entryId: match.entryId, occurrence: match.occurrence };
    if (
      state.offset === 0 &&
      state.start?.entryId === start.entryId &&
      state.start.occurrence === start.occurrence &&
      state.requestId === state.navigationId
    ) {
      remote.refresh();
    } else {
      setState((previous) => ({
        ...previous,
        start,
        offset: 0,
        requestId: previous.navigationId,
      }));
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reruns a live refresh that was coalesced behind a server search once that search settles
  useEffect(() => {
    if (!refreshAfterSearchRef.current || remote.isPending) return;
    refreshAfterSearchRef.current = false;
    if (!remote.error) refreshLiveResults();
  }, [remote.isPending, remote.error]);
  const scheduleRefresh = useEffectEvent(() => {
    if (refreshTimerRef.current !== null) return;
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      refreshLiveResults();
    }, 300);
  });

  // Streamed text only schedules a server refresh. Subscribing here keeps every
  // token from rendering the input and its navigation buttons.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe only while a live query is open and discard its pending refresh on change
  useEffect(() => {
    if (!liveThread || !liveQuery) return;
    let content = registry.get(liveThread)?.projection;
    const unsubscribe = registry.subscribe(liveThread, (value) => {
      const previous = content;
      content = value?.projection;
      if (!sameFindContent(previous, content)) scheduleRefresh();
    });
    return () => {
      unsubscribe();
      if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
      refreshAfterSearchRef.current = false;
    };
  }, [registry, liveThread, liveQuery]);

  const liveSkillsKey = liveThread && liveQuery && serverSkills ? skillsKey : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh server-side skill labels when the catalog changes during a search
  useEffect(() => {
    const previous = lastSkillsKeyRef.current;
    lastSkillsKeyRef.current = liveSkillsKey;
    if (previous !== null && liveSkillsKey !== null && liveSkillsKey !== previous)
      scheduleRefresh();
  }, [liveSkillsKey]);

  return {
    barProps: {
      open: isOpen,
      query: state.query,
      matchCount: count,
      counting,
      activeIndex,
      status,
      navigationId: state.navigationId,
      settled:
        status === "error" || (status === null && !counting && navigationId === state.navigationId),
      focusRequestId: state.focusRequestId,
      onRetry: remote.refresh,
      onQueryChange: (query: string) => {
        if (threadKey !== null) setThreadFindQuery(threadKey, query);
      },
      onStep: step,
      onClose: () => {
        if (threadKey !== null) closeThreadFindIn(threadKey);
      },
    },
    timelineProps: timeline,
  };
}

export interface TimelineFields {
  readonly findOpen: boolean;
  readonly findExpanded: boolean;
  readonly findQuery: string;
  readonly activeFindMatch: ThreadFindMatch | null;
  readonly findNavigationId: number;
}

function sameTimeline(a: TimelineFields, b: TimelineFields) {
  const aMatch = a.activeFindMatch;
  const bMatch = b.activeFindMatch;
  return (
    a.findOpen === b.findOpen &&
    a.findExpanded === b.findExpanded &&
    a.findQuery === b.findQuery &&
    a.findNavigationId === b.findNavigationId &&
    (aMatch === null || bMatch === null
      ? aMatch === bMatch
      : aMatch.entryId === bMatch.entryId &&
        aMatch.runId === bMatch.runId &&
        aMatch.occurrence === bMatch.occurrence)
  );
}

function rebaseLocalSelection(
  selection: ThreadFindLocalSelection | null,
  data: OrchestrationV2SearchThreadResult | null,
  navigationId: number,
  theme: ThemeAppearance,
) {
  if (!selection || !data || selection.theme !== theme) return null;
  if (selection.base === data && selection.baseNavigationId === navigationId) return selection;
  if (navigationId >= selection.navigationId) return null;
  const entry = data.navigation?.find((entry) => entry.entryId === selection.match.entryId);
  if (!entry || selection.match.occurrence >= entry.count) return selection;
  const activeIndex = entry.startIndex + selection.match.occurrence;
  return activeIndex === selection.activeIndex ? selection : { ...selection, activeIndex };
}

function useServerResults(
  thread: ScopedThreadRef | null,
  query: string,
  offset: number,
  navigationId: number,
  start: ThreadFindStart | undefined,
  skills: readonly InlineSkill[],
  serverSkills: boolean,
  providerInstanceId: ProviderInstanceId | null,
  progressive: boolean,
  theme: ThemeAppearance,
) {
  const skillLabels = serverSkills
    ? null
    : skills.map(({ name, displayName }) => ({ name, displayName }));
  const normalizedQuery = query.trim();
  const [debouncedQuery, setDebouncedQuery] = useDebouncedState(normalizedQuery, 100);
  const environmentId = thread?.environmentId;
  const threadId = thread?.threadId;
  const target =
    environmentId && threadId && debouncedQuery && normalizedQuery === debouncedQuery
      ? {
          environmentId,
          input: buildThreadFindInput({
            threadId,
            query: debouncedQuery,
            theme,
            start,
            offset,
            skills: skillLabels ?? EMPTY_SKILLS,
            serverSkills,
            providerInstanceId,
          }),
        }
      : null;
  const targetKey = target ? JSON.stringify([progressive, target]) : null;
  const [storedAtom, setStoredAtom] = useState(() => ({
    key: targetKey,
    atom: resolveThreadFindAtom(target, progressive),
  }));
  let atom = storedAtom.atom;
  if (storedAtom.key !== targetKey) {
    atom = resolveThreadFindAtom(target, progressive);
    setStoredAtom({ key: targetKey, atom });
  }
  const result = useThreadFindQuery(atom);
  const key = thread
    ? JSON.stringify([
        thread.environmentId,
        thread.threadId,
        normalizedQuery,
        serverSkills ? providerInstanceId : skillLabels,
        theme,
      ])
    : null;
  const [previous, setPrevious] = useState({
    key,
    data: result.data,
    navigationId,
  });
  if (
    previous.key !== key ||
    (result.data !== null &&
      (!result.isPending || (progressive && previous.data !== result.data)) &&
      (previous.data !== result.data || previous.navigationId !== navigationId))
  ) {
    const response = result.data;
    setPrevious({
      key,
      data: response,
      navigationId,
    });
  }
  return {
    ...result,
    flush: () => setDebouncedQuery(normalizedQuery),
    data: key === previous.key && !result.error ? previous.data : null,
    navigationId: previous.navigationId,
    isPending:
      thread !== null &&
      normalizedQuery.length > 0 &&
      (normalizedQuery !== debouncedQuery || result.isPending),
  };
}

function resolveThreadFindAtom(
  target: Parameters<typeof orchestrationEnvironment.threadFind>[0] | null,
  progressive: boolean,
) {
  if (!target) return null;
  return progressive
    ? orchestrationEnvironment.threadFindProgressive(target)
    : orchestrationEnvironment.threadFind(target);
}
