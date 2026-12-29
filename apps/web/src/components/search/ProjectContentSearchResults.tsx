import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type { ProjectContentMatch } from "@t3tools/contracts";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { createStore, useStore } from "zustand";

import { useLegendListScrollFade } from "~/hooks/useLegendListRef";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useRenderedAppearance, useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";

import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HighlightedSearchLine } from "./HighlightedSearchLine";

type SearchRow =
  | { kind: "file"; path: string; count: number }
  | { kind: "match"; match: ProjectContentMatch; index: number; last: boolean };

/** Keep keyboard order identical to the grouped display even when the server interleaves files. */
export function buildContentSearchResults(input: readonly ProjectContentMatch[]) {
  const groups = new Map<string, ProjectContentMatch[]>();
  let digits = 2;
  for (const match of input) {
    const group = groups.get(match.path);
    if (group) group.push(match);
    else groups.set(match.path, [match]);
    digits = Math.max(digits, String(match.lineNumber).length);
  }
  const rows: SearchRow[] = [];
  const headings: number[] = [];
  const matchRows: number[] = [];
  const matches: ProjectContentMatch[] = [];
  for (const [path, group] of groups) {
    headings.push(rows.length);
    rows.push({ kind: "file", path, count: group.length });
    for (const match of group) {
      matchRows.push(rows.length);
      rows.push({ kind: "match", match, index: matches.length, last: match === group.at(-1) });
      matches.push(match);
    }
  }
  return {
    source: input,
    rows,
    headings,
    matchRows,
    matches,
    digits,
    highlight: createStore(() => 0),
  };
}

function splitPath(path: string): { readonly name: string; readonly directory: string } {
  const separator = path.lastIndexOf("/");
  return separator === -1
    ? { name: path, directory: "" }
    : { name: path.slice(separator + 1), directory: path.slice(0, separator) };
}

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

type ContentSearchResults = ReturnType<typeof buildContentSearchResults>;
type ResultRowProps = {
  results: ContentSearchResults;
  canOpenMatches: boolean;
  inline: boolean;
  onOpen: (match: ProjectContentMatch, keep: boolean) => void;
};

function SearchResultRow(
  props: ResultRowProps & {
    row: Extract<SearchRow, { kind: "match" }>;
    renderedAppearance: ReturnType<typeof useRenderedAppearance>;
    lineNumberWidth: string;
  },
) {
  const {
    results,
    row,
    inline,
    canOpenMatches,
    onOpen: open,
    renderedAppearance,
    lineNumberWidth,
  } = props;
  const { match } = row;
  const active = useStore(results.highlight, (index) => index === row.index);
  return (
    <div className={row.last ? "pb-2" : undefined}>
      <button
        type="button"
        role="option"
        aria-posinset={row.index + 1}
        aria-setsize={results.matches.length}
        aria-selected={active}
        className={cn(
          "flex h-7 w-full min-w-0 scroll-mt-10 items-center gap-3 px-3 text-left font-mono text-xs hover:bg-accent/60 disabled:pointer-events-none",
          inline && "gap-2 px-2",
          active &&
            "bg-accent text-accent-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
        )}
        disabled={!canOpenMatches}
        onMouseMove={() => {
          results.highlight.setState(row.index);
        }}
        aria-label={inline ? match.lineNumber + " " + match.lineContent : undefined}
        onClick={(event) => {
          results.highlight.setState(row.index);
          open(match, event.detail !== 1);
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
            inline ? "overflow-hidden mask-r-from-90%" : "truncate",
          )}
        >
          <HighlightedSearchLine
            match={inline ? compactMatch(match) : match}
            path={match.path}
            theme={renderedAppearance}
          />
        </span>
      </button>
    </div>
  );
}

export function ProjectContentSearchResults(
  props: ResultRowProps & {
    listRef: RefObject<LegendListRef | null>;
    label: string;
  },
) {
  const { listRef, results, inline, canOpenMatches } = props;
  const open = useStableCallback(props.onOpen);
  const { resolvedTheme } = useTheme();
  const renderedAppearance = useRenderedAppearance();
  const { scrollRef, updateScrollFade, scrollFade } = useLegendListScrollFade(listRef);
  const lineNumberWidth = inline ? `${results.digits}ch` : `max(2.5rem, ${results.digits}ch)`;

  const previous = useRef(results);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- LegendList applies data changes in a microtask. Reset the viewport once the new rows are in place.
  useLayoutEffect(() => {
    if (previous.current === results) return;
    previous.current = results;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void listRef.current?.scrollToOffset({ offset: 0, animated: false });
    });
    return () => {
      cancelled = true;
    };
  }, [listRef, results]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" role="listbox" aria-label={props.label}>
      <LegendList<SearchRow>
        ref={scrollRef}
        data={results.rows}
        stickyHeaderIndices={results.headings}
        keyExtractor={(row) =>
          row.kind === "file"
            ? `file:${row.path}`
            : `match:${row.match.path}:${row.match.lineNumber}:${row.index}`
        }
        getItemType={(row) => (row.kind === "file" ? "file" : row.last ? "last" : "match")}
        estimatedItemSize={28}
        drawDistance={112}
        recycleItems
        maintainVisibleContentPosition={false}
        extraData={{
          results,
          canOpenMatches,
          inline,
          resolvedTheme,
          renderedAppearance,
          lineNumberWidth,
        }}
        renderItem={({ item: row }) => {
          if (row.kind === "file") {
            const path = splitPath(row.path);
            return (
              <SharedTooltipTrigger
                label={row.path}
                render={
                  <div
                    className={cn(
                      "flex h-8 items-center gap-2 bg-popover/95 px-3 text-xs backdrop-blur-sm",
                      inline && "gap-1.5 px-2",
                    )}
                  />
                }
              >
                <PierreEntryIcon
                  pathValue={row.path}
                  kind="file"
                  theme={resolvedTheme}
                  className="size-3.5"
                />
                <span
                  className={cn(
                    "font-medium text-foreground",
                    inline
                      ? "min-w-0 flex-1 overflow-hidden mask-r-from-90% whitespace-nowrap"
                      : "truncate",
                  )}
                >
                  {path.name}
                </span>
                {path.directory && !inline ? (
                  <span className="min-w-0 truncate text-muted-foreground">{path.directory}</span>
                ) : null}
                <span className="ml-auto shrink-0 rounded-full bg-muted px-1.5 py-0.5 tabular-nums text-3xs text-muted-foreground">
                  {row.count}
                </span>
              </SharedTooltipTrigger>
            );
          }
          return (
            <SearchResultRow
              row={row}
              results={results}
              inline={inline}
              canOpenMatches={canOpenMatches}
              onOpen={open}
              renderedAppearance={renderedAppearance}
              lineNumberWidth={lineNumberWidth}
            />
          );
        }}
        onScroll={updateScrollFade}
        onLayout={updateScrollFade}
        onReady={updateScrollFade}
        style={{ paddingTop: 8, paddingBottom: 8 }}
        className={cn(
          "min-h-0 flex-1 overflow-x-hidden overscroll-y-contain",
          getVirtualizedScrollFadeClassName(scrollFade),
        )}
      />
    </div>
  );
}
