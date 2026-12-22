import { Spinner } from "~/components/ui/spinner";
import { AuthFilesystemReadScope, type ProjectContentMatch } from "@t3tools/contracts";

import { plural, T, useGT, useMessages } from "gt-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { useActiveProjectTarget, type ActiveProjectTarget } from "~/hooks/useActiveProjectTarget";
import { useRenderedAppearance, useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useProjectContentSearch } from "~/state/queries";
import { readEnvironmentScope } from "~/state/session";

import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { CommandPaletteContent } from "../CommandPaletteContent";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle } from "../ui/toggle";
import { HighlightedSearchLine } from "./HighlightedSearchLine";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ProjectContentSearchDialogProps {
  readonly onOpenChange: (open: boolean) => void;
}

/** Syntax-highlighting all 500 result rows at once stalls the UI. */
const VISIBLE_MATCH_WINDOW = 100;

interface MatchGroup {
  readonly path: string;
  readonly matches: ReadonlyArray<ProjectContentMatch & { readonly resultIndex: number }>;
}

function splitPath(path: string): { readonly name: string; readonly directory: string } {
  const separator = path.lastIndexOf("/");
  return separator === -1
    ? { name: path, directory: "" }
    : { name: path.slice(separator + 1), directory: path.slice(0, separator) };
}

function groupMatches(matches: ReadonlyArray<ProjectContentMatch>): MatchGroup[] {
  const groups = new Map<string, Array<ProjectContentMatch & { readonly resultIndex: number }>>();
  matches.forEach((match, resultIndex) => {
    const group = groups.get(match.path);
    const indexedMatch = { ...match, resultIndex };
    if (group) {
      group.push(indexedMatch);
    } else {
      groups.set(match.path, [indexedMatch]);
    }
  });
  return [...groups].map(([path, groupedMatches]) => ({ path, matches: groupedMatches }));
}

function SearchOptionButton(props: {
  readonly active: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          aria-label={props.label}
          disabled={props.disabled}
          pressed={props.active}
          size="segmented"
          variant="segmented"
          onMouseDown={(event) => event.preventDefault()}
          onClick={props.onClick}
        />
      }
      label={props.label}
    >
      <span className="font-mono">{props.children}</span>
    </SharedTooltipTrigger>
  );
}

function EmptyContentSearchDialog() {
  const gt = useGT();
  return (
    <CommandPaletteContent
      aria-label={gt`Search project contents`}
      escapeLabel={gt`Back`}
      footerActionLabel={gt`Open file`}
      inputProps={{ disabled: true, placeholder: gt`Search project contents…` }}
      mode="none"
      panelSize="fill"
      testId="project-content-search"
      value=""
    >
      <p className="m-auto px-6 text-center text-muted-foreground text-sm">
        <T>Open a project to search its files.</T>
      </p>
    </CommandPaletteContent>
  );
}

const scrollSelectedRowIntoView = (row: HTMLElement | null) => {
  row?.scrollIntoView({ block: "nearest" });
};

function compactMatch(match: ProjectContentMatch): ProjectContentMatch {
  const first = match.matchRanges[0]?.start ?? 0;
  const indent = match.lineContent.length - match.lineContent.trimStart().length;
  const start = Math.min(first, Math.max(indent, first - 8));
  if (!start) return match;
  return {
    ...match,
    lineContent: match.lineContent.slice(start),
    matchRanges: match.matchRanges.map((range) => ({
      start: range.start - start,
      end: range.end - start,
    })),
  };
}

function focusSearch(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

export function ProjectContentSearch(
  props: {
    readonly target: ActiveProjectTarget;
  } & (
    | {
        readonly inline: true;
        readonly onDismiss: () => void;
        readonly initialQuery: string;
        readonly onQuery: (query: string) => void;
        readonly onSelect: (
          match: ProjectContentMatch,
          matches: readonly ProjectContentMatch[],
          keep: boolean,
        ) => void;
      }
    | {
        readonly inline?: false;
        readonly onOpenChange: (open: boolean) => void;
      }
  ),
) {
  const { target } = props;
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const renderedAppearance = useRenderedAppearance();
  const [query, setQuery] = useState(props.inline ? props.initialQuery : "");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [scrollSelectionIntoView, setScrollSelectionIntoView] = useState(true);

  const [visibleCount, setVisibleCount] = useState(VISIBLE_MATCH_WINDOW);

  const search = useProjectContentSearch(
    {
      environmentId: target.environmentId,
      cwd: target.cwd,
      query,
      caseSensitive,
      wholeWord,
      useRegex,
    },
    messages,
  );
  const canOpenMatches = search.canReadFiles && !search.isPending && search.error === null;
  const matches = search.matches;
  const [resultsFor, setResultsFor] = useState(matches);
  if (resultsFor !== matches) {
    setResultsFor(matches);
    setSelectedIndex(0);
    setScrollSelectionIntoView(true);
    setVisibleCount(VISIBLE_MATCH_WINDOW);
  }
  if (selectedIndex >= visibleCount) {
    setVisibleCount(selectedIndex + VISIBLE_MATCH_WINDOW);
  }
  const visibleMatches = matches.slice(0, visibleCount);
  const groups = groupMatches(visibleMatches);
  // Widen the line number column past five digits so numbers from 100,000 up stay inside it.
  const digits = Math.max(2, ...visibleMatches.map((match) => String(match.lineNumber).length));
  const lineNumberWidth = props.inline ? `${digits}ch` : `max(2.5rem, ${digits}ch)`;
  const matchCounts = new Map<string, number>();
  for (const { path } of matches) {
    matchCounts.set(path, (matchCounts.get(path) ?? 0) + 1);
  }

  const observeLoadMoreSentinel = (sentinel: HTMLElement | null) => {
    if (!sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleCount((current) => current + VISIBLE_MATCH_WINDOW);
      }
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  };

  const openMatch = (match: ProjectContentMatch, keep = false) => {
    if (!canOpenMatches || !readEnvironmentScope(target.environmentId, AuthFilesystemReadScope)) {
      return;
    }
    if (props.inline) {
      props.onSelect(match, matches, keep);
      return;
    }
    props.onOpenChange(false);
    useRightPanelStore.getState().openFile(target.threadRef, match.path, match.lineNumber);
  };
  const fileCount = matchCounts.size;
  const showSearchStatus =
    search.canReadFiles &&
    (search.hasQuery || search.isPending || search.error !== null || search.invalidRegex);

  const options = (
    <>
      <SearchOptionButton
        active={caseSensitive}
        disabled={!search.canReadFiles}
        label={gt`Match case`}
        onClick={() => setCaseSensitive((current) => !current)}
      >
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- match-case glyph; the label carries the meaning */}
        {"Aa"}
      </SearchOptionButton>
      <SearchOptionButton
        active={wholeWord}
        disabled={!search.canReadFiles}
        label={gt`Match whole word`}
        onClick={() => setWholeWord((current) => !current)}
      >
        <span className="underline decoration-2 underline-offset-2">ab</span>
      </SearchOptionButton>
      <SearchOptionButton
        active={useRegex}
        disabled={!search.canReadFiles}
        label={gt`Use regular expression`}
        onClick={() => setUseRegex((current) => !current)}
      >
        .*
      </SearchOptionButton>
    </>
  );
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" && matches.length > 0) {
      event.preventDefault();
      setScrollSelectionIntoView(true);
      setSelectedIndex((current) => (current + 1) % matches.length);
    } else if (event.key === "ArrowUp" && matches.length > 0) {
      event.preventDefault();
      setScrollSelectionIntoView(true);
      setSelectedIndex((current) => (current - 1 + matches.length) % matches.length);
    } else if (event.key === "Enter") {
      if (!canOpenMatches) {
        event.preventDefault();
        return;
      }
      const match = matches[selectedIndex];
      if (match) {
        event.preventDefault();
        openMatch(match, true);
      }
    }
  };
  const results = (
    <>
      {showSearchStatus ? (
        <div
          role="status"
          className={cn(
            "flex min-h-9 shrink-0 items-center border-b px-3 py-1 text-xs text-muted-foreground",
            props.inline && "px-2 text-2xs",
          )}
        >
          {search.isPending ? (
            <span className="flex items-center gap-2">
              <Spinner size="sm" /> <T>Searching…</T>
            </span>
          ) : search.error ? (
            <span className="text-destructive">{search.error}</span>
          ) : search.invalidRegex ? (
            <span className="text-destructive">
              <T>Invalid regular expression</T>
            </span>
          ) : search.truncated ? (
            gt`${{ results: matches.length.toLocaleString() }}+ results in ${{ files: fileCount.toLocaleString() }} ${plural({ fileCount }, { one: "file", other: "files" })}`
          ) : (
            gt`${{ results: matches.length.toLocaleString() }} ${plural({ resultCount: matches.length }, { one: "result", other: "results" })} in ${{ files: fileCount.toLocaleString() }} ${plural({ fileCount }, { one: "file", other: "files" })}`
          )}
        </div>
      ) : null}

      {matches.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground">
          {search.isCheckingAccess
            ? gt`Checking file access…`
            : !search.canReadFiles
              ? search.error
              : search.hasQuery && !search.isPending && !search.error
                ? gt`No results found.`
                : gt`Type to search across your project.`}
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1" scrollFade>
          <div className="py-2">
            {groups.map((group) => {
              const path = splitPath(group.path);
              return (
                <section className="pb-2" key={group.path}>
                  <SharedTooltipTrigger
                    label={group.path}
                    render={
                      <div
                        className={cn(
                          "sticky top-0 z-10 flex h-8 items-center gap-2 bg-popover/95 px-3 text-xs backdrop-blur-sm",
                          props.inline && "gap-1.5 px-2",
                        )}
                      />
                    }
                  >
                    <PierreEntryIcon
                      pathValue={group.path}
                      kind="file"
                      theme={resolvedTheme}
                      className="size-3.5"
                    />
                    <span
                      className={cn(
                        "font-medium text-foreground",
                        props.inline
                          ? "min-w-0 flex-1 overflow-hidden mask-r-from-90% whitespace-nowrap"
                          : "truncate",
                      )}
                    >
                      {path.name}
                    </span>
                    {path.directory && !props.inline ? (
                      <span className="min-w-0 truncate text-muted-foreground">
                        {path.directory}
                      </span>
                    ) : null}
                    <span className="ml-auto shrink-0 rounded-full bg-muted px-1.5 py-0.5 tabular-nums text-3xs text-muted-foreground">
                      {matchCounts.get(group.path)}
                    </span>
                  </SharedTooltipTrigger>
                  {group.matches.map((match) => (
                    <button
                      type="button"
                      key={`${match.path}:${match.lineNumber}:${match.resultIndex}`}
                      ref={
                        scrollSelectionIntoView && match.resultIndex === selectedIndex
                          ? scrollSelectedRowIntoView
                          : undefined
                      }
                      className={cn(
                        "flex h-7 w-full min-w-0 scroll-mt-2 items-center gap-3 px-3 text-left font-mono text-xs hover:bg-accent/60 disabled:pointer-events-none",
                        props.inline && "scroll-mt-8 gap-2 px-2",
                        match.resultIndex === selectedIndex &&
                          "bg-accent text-accent-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
                      )}
                      disabled={!canOpenMatches}
                      onMouseEnter={() => {
                        setScrollSelectionIntoView(false);
                        setSelectedIndex(match.resultIndex);
                      }}
                      aria-label={
                        props.inline ? match.lineNumber + " " + match.lineContent : undefined
                      }
                      onClick={(event) => {
                        setSelectedIndex(match.resultIndex);
                        openMatch(match, event.detail !== 1);
                      }}
                    >
                      <span
                        className="shrink-0 text-right tabular-nums text-muted-foreground/70"
                        style={{ width: lineNumberWidth }}
                      >
                        {match.lineNumber}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 whitespace-pre",
                          props.inline ? "overflow-hidden mask-r-from-90%" : "truncate",
                        )}
                      >
                        <HighlightedSearchLine
                          active={match.resultIndex === selectedIndex}
                          match={props.inline ? compactMatch(match) : match}
                          path={group.path}
                          theme={renderedAppearance}
                        />
                      </span>
                    </button>
                  ))}
                </section>
              );
            })}
            {matches.length > visibleCount ? (
              <div ref={observeLoadMoreSentinel} className="h-8" aria-hidden="true" />
            ) : null}
          </div>
        </ScrollArea>
      )}
    </>
  );
  const label = gt`Search file contents in ${{ project: target.projectName }}`;
  if (props.inline) {
    return (
      <div
        role="search"
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229)
            return;
          event.preventDefault();
          event.stopPropagation();
          props.onDismiss();
        }}
      >
        <div className="flex shrink-0 flex-col gap-1 border-b border-border/60 p-2">
          <Input
            size="sm"
            ref={focusSearch}
            role="searchbox"
            aria-label={label}
            placeholder={gt`Search project contents`}
            value={query}
            disabled={!search.canReadFiles}
            spellCheck={false}
            onChange={(event) => {
              setQuery(event.target.value);
              props.onQuery(event.target.value);
            }}
            onKeyDown={onKeyDown}
          />
          <div className="flex items-center gap-0.5">{options}</div>
        </div>
        {results}
      </div>
    );
  }
  return (
    <CommandPaletteContent
      aria-label={label}
      escapeLabel={gt`Back`}
      footerActionLabel={gt`Open file`}
      inputAccessory={
        <div className="absolute inset-e-2.5 top-1/2 flex shrink-0 -translate-y-1/2 items-center gap-0.5 rounded-lg border bg-muted/30 p-0.5">
          {options}
        </div>
      }
      inputProps={{
        className: "pe-30",
        disabled: !search.canReadFiles,
        placeholder: gt`Search in ${{ project: target.projectName }}`,
        onKeyDown,
      }}
      mode="none"
      onValueChange={setQuery}
      panelSize="fill"
      testId="project-content-search"
      value={query}
    >
      {results}
    </CommandPaletteContent>
  );
}

export function ProjectContentSearchDialog(props: ProjectContentSearchDialogProps) {
  const target = useActiveProjectTarget();

  return target ? (
    <ProjectContentSearch
      key={`${target.environmentId}:${target.cwd}`}
      onOpenChange={props.onOpenChange}
      target={target}
    />
  ) : (
    <EmptyContentSearchDialog />
  );
}
