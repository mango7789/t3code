import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react";
import type { ProjectEntry } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createStore } from "zustand";

import type { MessageResolver } from "~/i18n/messages";

import { dispatchCommandPalette } from "~/commandPaletteStore";
import { useActiveProjectTarget, type ActiveProjectTarget } from "~/hooks/useActiveProjectTarget";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { MaterialEntryIcon } from "~/components/files/MaterialEntryIcon";
import { Kbd, KbdGroup } from "~/components/ui/kbd";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { capturePaletteInput, CommandPaletteContent } from "../CommandPaletteContent";
import {
  buildCommandPaletteRows,
  type CommandPaletteActionItem,
  type PendingInputSelection,
} from "../CommandPalette.logic";
import {
  CommandPaletteVirtualizedResults,
  scrollCommandPaletteRowIntoView,
} from "../CommandPaletteResults";
import {
  getProjectFilePickerMatches,
  groupMatchRanges,
  filePickerEntries,
  parseProjectFileQuery,
  PROJECT_FILE_PICKER_RESULT_LIMIT,
} from "./ProjectFilePicker.logic";
import { useProjectFilePickerQuery } from "./projectFilesQueryState";

interface ProjectFilePickerProps {
  readonly setOpen: (open: boolean) => void;
  readonly escapeLabel?: ReactNode;
  readonly initialInput?: PendingInputSelection | null;
}

function HighlightedFuzzyText(props: {
  readonly active: boolean;
  readonly indices: ReadonlyArray<number>;
  readonly value: string;
}) {
  if (!props.active) return props.value;

  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of groupMatchRanges(props.indices)) {
    if (cursor < start) parts.push(props.value.slice(cursor, start));
    parts.push(
      <strong className="font-semibold text-foreground" key={start}>
        {props.value.slice(start, end)}
      </strong>,
    );
    cursor = end;
  }
  if (cursor < props.value.length) parts.push(props.value.slice(cursor));

  return <span className="text-muted-foreground">{parts}</span>;
}

function getEmptyStateMessage(
  query: string,
  error: string | null,
  isPending: boolean,
  resolve: MessageResolver,
): string {
  if (error) return error;
  const isSearching = query.trim().length > 0;
  if (isPending)
    return isSearching
      ? resolve(msg("Searching workspace files…"))
      : resolve(msg("Indexing workspace files…"));
  return isSearching ? resolve(msg("No matching files.")) : resolve(msg("No files found."));
}

function EmptyProjectFilePicker({ escapeLabel }: Pick<ProjectFilePickerProps, "escapeLabel">) {
  const gt = useGT();
  return (
    <CommandPaletteContent
      aria-label={gt`File picker`}
      escapeLabel={escapeLabel}
      footerActionLabel={gt`Open file`}
      inputProps={{ disabled: true, placeholder: gt`Search files…` }}
      mode="none"
      testId="project-file-picker"
      value=""
    >
      <div className="py-10 text-center text-sm text-muted-foreground">
        <T>Open a project to search its files.</T>
      </div>
    </CommandPaletteContent>
  );
}

// Arrow keys and position suffixes change the destination without changing any file row.
function useFileItems(
  entries: ReadonlyArray<ProjectEntry>,
  query: string,
  openFile: (path: string) => void,
) {
  const { resolvedTheme } = useTheme();
  const matches = getProjectFilePickerMatches(entries, query);
  const hasMatchedQuery = /\S/.test(query);
  const items: CommandPaletteActionItem[] = matches.map((match) => {
    const slash = match.path.lastIndexOf("/");
    const directory = slash < 0 ? "" : match.path.slice(0, slash || 1);
    return {
      kind: "action",
      value: `file:${match.path}`,
      searchTerms: [match.name, match.path],
      title: (
        <SharedTooltipTrigger render={<span />} label={match.path}>
          <HighlightedFuzzyText
            active={hasMatchedQuery}
            value={match.name}
            indices={match.nameMatchIndices}
          />
        </SharedTooltipTrigger>
      ),
      description: directory ? (
        <HighlightedFuzzyText
          active={hasMatchedQuery}
          value={directory}
          indices={match.pathMatchIndices.filter((index) => index < directory.length)}
        />
      ) : null,
      icon: <MaterialEntryIcon pathValue={match.path} kind="file" theme={resolvedTheme} />,
      run: async () => {
        openFile(match.path);
      },
    };
  });
  return items;
}

function OpenProjectFilePicker(props: ProjectFilePickerProps & { target: ActiveProjectTarget }) {
  const { target } = props;
  const view = useOwnerWindow();
  const gt = useGT();
  const messages = useMessages();
  const [query, setQuery] = useState(props.initialInput?.value ?? "");
  const pendingSelection = useRef(props.initialInput ?? null);
  const [highlight] = useState(() => createStore(() => 0));
  const pendingEnter = useRef<HTMLInputElement | null>(null);
  const { path, position } = parseProjectFileQuery(query);
  const inCurrentFile = path === "" && position !== undefined;
  const panel = useRightPanelStore((state) =>
    path === "" ? selectThreadRightPanelState(state.byThreadKey, target.threadRef) : null,
  );
  const result = useProjectFilePickerQuery(
    target.environmentId,
    target.cwd,
    inCurrentFile ? null : path,
    PROJECT_FILE_PICKER_RESULT_LIMIT,
    undefined,
    messages,
  );
  const resultListRef = useRef<LegendListRef | null>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { entries, openCount } = filePickerEntries(
    panel,
    inCurrentFile,
    result.entries,
    result.isPending,
  );
  const waiting = !inCurrentFile && openCount === 0 && result.isPending;
  const openFile = useStableCallback((file: string) => {
    const panels = useRightPanelStore.getState();
    const existing = selectThreadRightPanelState(
      panels.byThreadKey,
      target.threadRef,
    ).surfaces.find((tab) => tab.id === `file:${file}`);
    if (position) panels.openFile(target.threadRef, file, position);
    else if (existing?.kind === "file") {
      if (existing.tabMode === "preview") panels.keepFile(target.threadRef, file);
      panels.activateSurface(target.threadRef, existing.id);
    } else panels.openFile(target.threadRef, file);
    // Reopening the active tab does not fire the workspace's panel-change focus request.
    if (position || existing) {
      requestWorkspaceFocus(
        { area: "panel", selector: "[data-file-content-focus]" },
        view.document,
      );
    }
  });
  const items = useFileItems(entries, panel ? "" : result.matchedQuery, openFile);
  const groups = [];
  if (openCount) {
    groups.push({ value: "opened", label: gt`Open files`, items: items.slice(0, openCount) });
  }
  if (items.length > openCount) {
    groups.push({
      value: "project-files",
      label: target.projectName,
      items: items.slice(openCount),
    });
  }
  const results = buildCommandPaletteRows(groups);

  const executeItem = (item: CommandPaletteActionItem) => {
    pendingEnter.current = null;
    props.setOpen(false);
    void item.run();
  };
  const openHighlighted = () => {
    // The previous default may still be a fuzzy match further down the new results.
    const item = items[highlight.getState()] ?? items[0];
    if (item) executeItem(item);
  };
  const submitCurrentQuery = useEffectEvent((input: HTMLInputElement) => {
    if (input.value !== query || input.ownerDocument.activeElement !== input) return;
    openHighlighted();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Enter during a file search belongs to the requested results, never the previous rows still on screen.
  useLayoutEffect(() => {
    const input = pendingEnter.current;
    if (waiting || !input) return;
    pendingEnter.current = null;
    submitCurrentQuery(input);
  }, [waiting]);

  const emptyStateMessage = getEmptyStateMessage(
    query,
    inCurrentFile ? null : result.error,
    waiting,
    messages,
  );

  return (
    <CommandPaletteContent
      aria-label={gt`File picker`}
      autoHighlight="always"
      escapeLabel={props.escapeLabel}
      footerActionLabel={gt`Open file`}
      footerTrailing={
        <div className="hidden shrink-0 items-center gap-3 sm:flex">
          <KbdGroup>
            <Kbd>{">"}</Kbd>
            <span>{gt`Commands`}</span>
          </KbdGroup>
          <span className="text-xs">{gt`file:line:column`}</span>
        </div>
      }
      inputProps={{
        placeholder: gt`Search files…`,
        onBlur: () => {
          pendingEnter.current = null;
        },
        onKeyDown: (event) => {
          pendingEnter.current = null;
          if (event.key !== "Enter") return;
          // A virtualized result may have scrolled out of the DOM before the key was pressed.
          (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          event.stopPropagation();
          if (waiting) pendingEnter.current = event.currentTarget;
          else openHighlighted();
        },
      }}
      mode="none"
      items={results.itemValues}
      virtualized
      onItemHighlighted={(_, details) => {
        highlight.setState(Math.max(details.index, 0));
        const row = results.rowIndexByItemIndex[details.index];
        if (details.reason === "keyboard" && row !== undefined) {
          scrollCommandPaletteRowIntoView(resultListRef.current, row, details.index === 0);
        }
      }}
      onValueChange={(value, details) => {
        pendingEnter.current = null;
        // The command palette already owns the action filter, including pasted queries.
        if (
          value.startsWith(">") &&
          !("isComposing" in details.event && details.event.isComposing)
        ) {
          details.cancel();
          dispatchCommandPalette({
            _tag: "SwitchQuickAccess",
            input: capturePaletteInput(value, details.event.target),
          });
          return;
        }
        // The input is controlled. Skip the combobox's first-item reset for position-only edits.
        if (parseProjectFileQuery(value).path === path) details.cancel();
        else {
          highlight.setState(0);
          scrollCommandPaletteRowIntoView(resultListRef.current, 0, true);
        }
        setQuery(value);
      }}
      panelSize="tall-list"
      pendingSelectionRef={pendingSelection}
      testId="project-file-picker"
      value={query}
    >
      <CommandPaletteVirtualizedResults
        rows={results.rows}
        listRef={resultListRef}
        highlight={highlight}
        isActionsOnly={false}
        keybindings={keybindings}
        onExecuteItem={(item) => {
          if (item.kind === "action" && !waiting) executeItem(item);
        }}
        emptyStateMessage={emptyStateMessage}
      />
    </CommandPaletteContent>
  );
}

export function ProjectFilePicker(props: ProjectFilePickerProps) {
  const target = useActiveProjectTarget();

  if (!target) {
    return <EmptyProjectFilePicker escapeLabel={props.escapeLabel} />;
  }

  return (
    <OpenProjectFilePicker
      key={JSON.stringify([target.environmentId, target.threadRef.threadId, target.cwd])}
      {...props}
      target={target}
    />
  );
}
