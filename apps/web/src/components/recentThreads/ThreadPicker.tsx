import { registerThreadPicker } from "./recentThreadVisitsStore";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { effectiveSnoozed, threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, MessageSquareIcon, SquarePenIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { isPreviewFocused } from "~/lib/previewFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useQuietThreadShells, useQuietThreadShellSelector } from "~/state/entities";
import { useEnvironmentIdentities } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { resolveThreadLastVisitedAt, useSnoozeWakeClock } from "../Sidebar.logic";
import { resolveSidebarThreadStatus } from "../sidebar/SidebarThreadRow";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { CommandDialog, CommandDialogPopup } from "../ui/command";
import { CommandPaletteContent } from "../CommandPaletteContent";
import { CommandPaletteResults } from "../CommandPaletteResults";
import type { CommandPaletteActionItem } from "../CommandPalette.logic";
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

function usePickerThreads(
  current: ScopedThreadRef,
  pendingCompletion: boolean,
  project?: ScopedProjectRef,
) {
  const visible = useQuietThreadShells();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  return filterSearchableThreads(visible).flatMap((thread) => {
    if (
      project &&
      (thread.environmentId !== project.environmentId || thread.projectId !== project.projectId)
    ) {
      return [];
    }
    const active = thread.environmentId === current.environmentId && thread.id === current.threadId;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const key = scopedThreadKey(ref);
    const lastVisitedAt =
      active && pendingCompletion
        ? thread.createdAt
        : resolveThreadLastVisitedAt(thread.lastVisitedAt, visits[key]);
    const unread = active
      ? pendingCompletion
      : hasUnseenCompletion({
          latestRun: thread.latestRun,
          source: thread.source,
          lastVisitedAt,
        });
    return [{ ref, thread, key, unread, lastVisitedAt }];
  });
}

function CompletionBadge({
  current,
  pendingCompletion,
  onOpen,
}: {
  current: ScopedThreadRef;
  pendingCompletion: boolean;
  onOpen: () => void;
}) {
  const count = usePickerThreads(current, pendingCompletion).filter((row) => row.unread).length;
  const gt = useGT();
  if (!count) return null;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onOpen}
      className="inline-flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span
        role="status"
        className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-success/15 px-1 text-xs font-medium text-success tabular-nums"
      >
        <span className="sr-only">{gt`Done`}</span>
        {count}
      </span>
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
        <CompletionBadge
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

export function ThreadPicker({
  current,
  project,
  pendingCompletion = false,
  onRead,
  onClose,
}: {
  current: ScopedThreadRef;
  project?: { ref: ScopedProjectRef; label: string; onNewThread: () => void };
  pendingCompletion?: boolean;
  onRead?: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const messages = useMessages();
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<string | null>(null);
  const { projectByKey } = useProjectLookups();
  const labels = new Map(useEnvironmentIdentities().map((env) => [env.environmentId, env.label]));
  const terms = query.toLowerCase().trim().split(/\s+/);
  const threads = usePickerThreads(current, pendingCompletion, project?.ref);
  const clock = useSnoozeWakeClock(threads.map(({ thread }) => thread));
  const now = new Date(clock).toISOString();
  const rows = threads
    .flatMap(({ thread, ref, key, unread, lastVisitedAt }) => {
      const rowProject = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
      const details = [rowProject?.title, labels.get(thread.environmentId)]
        .filter(Boolean)
        .join(" · ");
      const title = thread.title;
      const { topStatus } = resolveSidebarThreadStatus(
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
      const searchable = [title, details, badge?.label].join(" ").toLowerCase();
      if (!terms.every((term) => searchable.includes(term))) return [];
      const time = resolveThreadActivityTimestamp(thread);
      return [
        {
          badge,
          unread,
          ref,
          key,
          title,
          project: rowProject,
          details,
          time,
          timestamp: time ? Date.parse(time) : 0,
        },
      ];
    })
    .sort((a, b) => b.timestamp - a.timestamp || a.key.localeCompare(b.key));
  const currentKey = scopedThreadKey(current);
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
    titleTrailingContent: (
      <>
        {!project && row.key === currentKey ? (
          <CheckIcon
            className="size-4 shrink-0 text-info-foreground"
            aria-label={gt`Current thread`}
          />
        ) : null}
        {row.badge ? (
          <span
            className={cn(
              "shrink-0 rounded-full bg-current/10 px-1.5 py-0.5 text-2xs font-medium whitespace-nowrap",
              row.badge.className,
            )}
          >
            {row.badge.label}
          </span>
        ) : null}
      </>
    ),
    ...(project ? {} : { description: row.details, descriptionBelow: true }),
    searchTerms: [row.title, row.details],
    icon: project ? (
      row.key === currentKey ? (
        <CheckIcon className="size-4 text-primary" aria-label={gt`Current thread`} />
      ) : (
        <MessageSquareIcon className="size-4" />
      )
    ) : row.project ? (
      <ProjectFavicon project={row.project} className="size-4" />
    ) : null,
    ...(row.time ? { timestamp: formatRelativeTimeLabel(row.time, undefined, messages) } : {}),
    run: async () => {
      if (row.key === currentKey) return onRead?.();
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(row.ref),
      });
    },
  }));
  const itemValues = items.filter((item) => !item.disabled).map((item) => item.value);
  const label = project?.label ?? gt`Recent threads`;
  const groups = items.length ? [{ value: "threads", label, items }] : [];
  return (
    <CommandDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <CommandDialogPopup aria-label={label} onBackdropPointerDown={onClose}>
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
          autoHighlight="always"
          inputProps={{ placeholder: gt`Search threads` }}
          mode="none"
          items={itemValues}
          value={query}
          onValueChange={(value) => {
            setQuery(value);
            setHighlight(null);
          }}
          onItemHighlighted={(value) => setHighlight(typeof value === "string" ? value : null)}
        >
          <CommandPaletteResults
            emptyStateMessage={gt`No threads found`}
            groups={groups}
            keybindings={keybindings}
            isActionsOnly={false}
            highlightedItemValue={
              highlight !== null && itemValues.includes(highlight)
                ? highlight
                : (itemValues[0] ?? null)
            }
            onExecuteItem={(item) => {
              if (item.kind === "action") {
                onClose();
                void item.run();
              }
            }}
          />
        </CommandPaletteContent>
      </CommandDialogPopup>
    </CommandDialog>
  );
}
