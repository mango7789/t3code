import { registerThreadPicker } from "./recentThreadVisitsStore";
import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { effectiveSnoozed, threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CheckIcon, MessageSquareIcon, SquarePenIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createStore } from "zustand";
import { isPreviewFocused } from "~/lib/previewFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useQuietThreadShells, useQuietThreadShellSelector } from "~/state/entities";
import { useEnvironmentIdentities } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useThreadsWithLocalVisits } from "~/uiStateStore";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { resolveSidebarRowStatus, resolveSidebarThreadStatus } from "../sidebar/SidebarThreadRow";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { CommandDialog, CommandDialogPopup } from "../ui/command";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { CommandPaletteContent } from "../CommandPaletteContent";
import {
  CommandPaletteVirtualizedResults,
  scrollCommandPaletteRowIntoView,
} from "../CommandPaletteResults";
import {
  buildCommandPaletteRows,
  findHighlightedCommandPaletteItem,
  type CommandPaletteActionItem,
} from "../CommandPalette.logic";
import { useProjectLookups } from "../CommandPaletteLookups";
import { ProjectFavicon } from "../ProjectFavicon";

// The visit watermark follows the whole window, including time spent reading code.
function usePreviewCompletion(current: ScopedThreadRef | null) {
  const doc = useOwnerWindow().document;
  const key = current && scopedThreadKey(current);
  const completion = useQuietThreadShellSelector(current, (thread) =>
    thread &&
    hasUnseenCompletion({
      latestRun: thread.latestRun,
      source: thread.source,
      lastVisitedAt: thread.createdAt,
    })
      ? thread.latestRun?.completedAt
      : null,
  );
  const previous = useRef({ key, completion });
  const [pending, setPending] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the focused preview knows whether the user saw a new result
  useEffect(() => {
    const before = previous.current;
    previous.current = { key, completion };
    if (key !== before.key || !completion) setPending(null);
    else if (before.completion !== completion && isPreviewFocused(doc)) setPending(key);
  }, [key, completion, doc]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acknowledge on interaction with the chat body, leaving title and dialog actions alone
  useEffect(() => {
    if (!pending) return;
    const read = (event: Event) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-chat-column]") &&
        !event.target.closest("[data-chat-header]")
      )
        setPending(null);
    };
    doc.addEventListener("pointerdown", read, true);
    doc.addEventListener("focusin", read, true);
    doc.addEventListener("wheel", read, { capture: true, passive: true });
    return () => {
      doc.removeEventListener("pointerdown", read, true);
      doc.removeEventListener("focusin", read, true);
      doc.removeEventListener("wheel", read, true);
    };
  }, [doc, pending]);
  return { pending: !!key && pending === key, clear: () => setPending(null) };
}

function ThreadCounts({
  current,
  pendingCompletion,
  onOpen,
}: {
  current: ScopedThreadRef;
  pendingCompletion: boolean;
  onOpen: () => void;
}) {
  const threads = useThreadsWithLocalVisits(filterSearchableThreads(useQuietThreadShells()));
  let working = 0;
  let done = 0;
  for (const thread of threads) {
    if (resolveSidebarRowStatus(thread) === "working") {
      working++;
    } else if (thread.environmentId === current.environmentId && thread.id === current.threadId) {
      if (pendingCompletion) done++;
    } else if (hasUnseenCompletion(thread)) {
      done++;
    }
  }
  const gt = useGT();
  if (!working && !done) return null;
  const badge =
    "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-medium tabular-nums";
  const countBadge = (count: number, label: string, color: string) =>
    count > 0 && (
      <SharedTooltipTrigger
        label={label}
        side="bottom"
        render={<span role="status" className={cn(badge, color)} />}
      >
        <span className="sr-only">{label}</span>
        {count}
      </SharedTooltipTrigger>
    );
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onOpen}
      className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-3 rounded-md px-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {countBadge(
        working,
        gt({ context: "thread status" })`Working`,
        "bg-info-foreground/15 text-info-foreground",
      )}
      {countBadge(done, gt`Done`, "bg-success/15 text-success")}
    </button>
  );
}

export function ThreadPickerControl({
  current,
  showBadge,
}: {
  current: ScopedThreadRef;
  showBadge: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const key = scopedThreadKey(current);
  const preview = usePreviewCompletion(current);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- route title clicks and the window shortcut to the same dialog
  useEffect(() => registerThreadPicker(key, () => setPicking(true)), [key]);
  return (
    <>
      {showBadge ? (
        <ThreadCounts
          current={current}
          pendingCompletion={preview.pending}
          onOpen={() => setPicking(true)}
        />
      ) : null}
      {picking ? (
        <ThreadPicker
          current={current}
          pendingCompletion={preview.pending}
          onRead={preview.clear}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}

type ThreadPickerProps = {
  current: ScopedThreadRef;
  project?: { ref: ScopedProjectRef; label: string; onNewThread: () => void };
  pendingCompletion?: boolean;
  onRead?: () => void;
  onClose: () => void;
};

function useRankedThreads({ current, project, pendingCompletion = false }: ThreadPickerProps) {
  const gt = useGT();
  const { projectByKey } = useProjectLookups();
  const labels = new Map(useEnvironmentIdentities().map((env) => [env.environmentId, env.label]));
  const searchable = filterSearchableThreads(useQuietThreadShells());
  const threads = useThreadsWithLocalVisits(
    project
      ? searchable.filter(
          (thread) =>
            thread.environmentId === project.ref.environmentId &&
            thread.projectId === project.ref.projectId,
        )
      : searchable,
  );
  const clock = useSnoozeWakeClock(threads);
  const now = new Date(clock).toISOString();
  const currentKey = scopedThreadKey(current);
  return threads
    .map((thread) => {
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      const key = scopedThreadKey(ref);
      const active = key === currentKey;
      const lastVisitedAt =
        active && pendingCompletion ? thread.createdAt : (thread.lastVisitedAt ?? undefined);
      const rowProject = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
      const details = [rowProject?.title, labels.get(thread.environmentId)]
        .filter(Boolean)
        .join(" · ");
      const title = thread.title;
      const { topStatus, isUnread } = resolveSidebarThreadStatus(
        thread,
        lastVisitedAt,
        threadWokeAt(thread, { now }),
        gt,
      );
      const badge =
        topStatus ??
        (effectiveSnoozed(thread, { now })
          ? {
              label: gt({ context: "sidebar section" })`Snoozed`,
              className: "text-muted-foreground",
            }
          : thread.settledOverride === "settled"
            ? {
                label: gt({ context: "sidebar section" })`Settled`,
                className: "text-muted-foreground",
              }
            : null);
      const time = resolveThreadActivityTimestamp(thread);
      return {
        badge,
        unread: active ? pendingCompletion : isUnread,
        ref,
        key,
        title,
        project: rowProject,
        projectName: rowProject?.title ?? labels.get(thread.environmentId),
        details,
        searchText: [title, details, badge?.label].join(" ").toLowerCase(),
        time,
        timestamp: time ? Date.parse(time) : 0,
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp || a.key.localeCompare(b.key));
}

export function ThreadPicker(props: ThreadPickerProps) {
  const ranked = useRankedThreads(props);
  return <ThreadPickerDialog {...props} ranked={ranked} />;
}

function ThreadPickerDialog({
  current,
  project,
  pendingCompletion,
  onRead,
  onClose,
  ranked,
}: ThreadPickerProps & { ranked: ReturnType<typeof useRankedThreads> }) {
  const router = useRouter();
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  // Opening is neutral. After typing, clearing the filter should return to the first result
  // instead of activating whichever thread happens to occupy the previous filtered index.
  const [query, setQuery] = useState<string | null>(null);
  const [highlight] = useState(() => createStore<string | null>(() => null));
  const listRef = useRef<LegendListRef | null>(null);
  const currentKey = scopedThreadKey(current);
  const search = (query ?? "").toLowerCase().trim();
  const terms = search.split(/\s+/);
  const rows = search
    ? ranked.filter((row) => terms.every((term) => row.searchText.includes(term)))
    : ranked;
  const limit = Math.max(60, rows.findLastIndex((row) => row.unread) + 1);
  const visibleRows = project
    ? rows
    : rows.filter((row, index) => index < limit || row.key === currentKey);
  const items: CommandPaletteActionItem[] = visibleRows.map((row) => ({
    kind: "action",
    value: row.key,
    current: row.key === currentKey,
    disabled: row.key === currentKey && !project && !pendingCompletion && visibleRows.length > 1,
    title: row.title,
    icon:
      !project && row.project ? (
        <ProjectFavicon project={row.project} className="size-4" defer />
      ) : row.key === currentKey ? (
        <CheckIcon className="size-4 text-info-foreground" />
      ) : (
        <MessageSquareIcon className="size-4" />
      ),
    titleLeadingContent: !project ? (
      <span
        className="me-1 w-16 shrink-0 truncate rounded-md bg-foreground/7 px-1.5 text-center text-xs leading-5 font-medium text-muted-foreground sm:w-20"
        dir="auto"
      >
        {row.projectName}
      </span>
    ) : undefined,
    titleTrailingContent: row.badge ? (
      <span
        className={cn(
          "shrink-0 rounded-full bg-current/10 px-1.5 py-0.5 text-2xs font-medium whitespace-nowrap",
          row.badge.className,
        )}
      >
        {row.badge.label}
      </span>
    ) : null,
    searchTerms: [row.title, row.details],
    ...(row.time ? { timestamp: row.time } : {}),
    run: async () => {
      if (row.key === currentKey) return onRead?.();
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(row.ref),
      });
    },
  }));
  const label = project?.label ?? gt`Recent threads`;
  const groups = items.length ? [{ value: "threads", label, items }] : [];
  const results = buildCommandPaletteRows(groups);
  const select = (item: CommandPaletteActionItem) => {
    onClose();
    void item.run();
  };
  return (
    <CommandDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <CommandDialogPopup aria-label={label}>
        <CommandPaletteContent
          aria-label={label}
          footerTrailing={
            project ? (
              <Button
                variant="ghost"
                size="compact"
                onClick={() => {
                  onClose();
                  project.onNewThread();
                }}
              >
                <SquarePenIcon />
                {gt`New thread`}
              </Button>
            ) : null
          }
          autoHighlight={query === null ? true : "always"}
          keepHighlight={false}
          inputProps={{
            placeholder: gt`Search threads`,
            onKeyDown: (event) => {
              if (event.key !== "Enter") return;
              // A keyboard jump can select a row before the virtual list mounts it.
              event.preventBaseUIHandler();
              const item = findHighlightedCommandPaletteItem(groups, highlight.getState());
              if (item?.kind !== "action") return;
              event.preventDefault();
              event.stopPropagation();
              select(item);
            },
          }}
          mode="none"
          items={results.itemValues}
          virtualized
          onItemHighlighted={(value, details) => {
            highlight.setState(typeof value === "string" ? value : null);
            const row = results.rowIndexByItemIndex[details.index];
            if (details.reason === "keyboard" && row !== undefined) {
              scrollCommandPaletteRowIntoView(listRef.current, row, details.index === 0);
            }
          }}
          value={query ?? ""}
          onValueChange={(value) => {
            scrollCommandPaletteRowIntoView(listRef.current, 0, true);
            setQuery(value);
          }}
        >
          <CommandPaletteVirtualizedResults
            emptyStateMessage={gt`No threads found`}
            results={results}
            listRef={listRef}
            highlight={highlight}
            keybindings={keybindings}
            isActionsOnly={false}
            onExecuteItem={(item) => {
              if (item.kind === "action") select(item);
            }}
          />
        </CommandPaletteContent>
      </CommandDialogPopup>
    </CommandDialog>
  );
}
