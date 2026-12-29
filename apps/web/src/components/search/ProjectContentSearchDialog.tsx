import type { LegendListRef } from "@legendapp/list/react";
import { Spinner } from "~/components/ui/spinner";
import { AuthFilesystemReadScope, type ProjectContentMatch } from "@t3tools/contracts";

import { plural, T, useGT, useMessages } from "gt-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { useActiveProjectTarget, type ActiveProjectTarget } from "~/hooks/useActiveProjectTarget";
import { usePendingSearchPick } from "~/hooks/usePendingSearchPick";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useProjectContentSearch } from "~/state/queries";
import { readEnvironmentScope } from "~/state/session";

import { CommandPaletteContent } from "../CommandPaletteContent";
import { searchMatchPosition } from "../files/fileLineReveal";
import { Input } from "../ui/input";
import { Toggle } from "../ui/toggle";
import {
  buildContentSearchResults,
  ProjectContentSearchResults,
} from "./ProjectContentSearchResults";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ProjectContentSearchDialogProps {
  readonly onOpenChange: (open: boolean) => void;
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
  const [query, setQuery] = useState(props.inline ? props.initialQuery : "");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const listRef = useRef<LegendListRef | null>(null);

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
  const [searchResults, setSearchResults] = useState(() =>
    buildContentSearchResults(search.matches),
  );
  if (searchResults.source !== search.matches) {
    setSearchResults(buildContentSearchResults(search.matches));
  }
  const { matches, matchRows, headings, highlight } = searchResults;

  const openMatch = (match: ProjectContentMatch, keep = false) => {
    if (!canOpenMatches || !readEnvironmentScope(target.environmentId, AuthFilesystemReadScope)) {
      return;
    }
    if (props.inline) {
      props.onSelect(match, matches, keep);
      return;
    }
    props.onOpenChange(false);
    useRightPanelStore
      .getState()
      .openFile(target.threadRef, match.path, searchMatchPosition(match));
  };
  const fileCount = headings.length;
  const openSelected = () => {
    const match = matches[highlight.getState()];
    if (match) openMatch(match, true);
  };
  const pendingPick = usePendingSearchPick(query, search.isPending, openSelected, search.flush);
  const changeQuery = (value: string) => {
    pendingPick.cancel();
    setQuery(value);
    if (props.inline) props.onQuery(value);
  };
  const showSearchStatus =
    search.canReadFiles &&
    (search.hasQuery || search.isPending || search.error !== null || search.invalidRegex);

  const options = (
    <>
      <SearchOptionButton
        active={caseSensitive}
        disabled={!search.canReadFiles}
        label={gt`Match case`}
        onClick={() => {
          pendingPick.cancel();
          setCaseSensitive((current) => !current);
        }}
      >
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- match-case glyph; the label carries the meaning */}
        {"Aa"}
      </SearchOptionButton>
      <SearchOptionButton
        active={wholeWord}
        disabled={!search.canReadFiles}
        label={gt`Match whole word`}
        onClick={() => {
          pendingPick.cancel();
          setWholeWord((current) => !current);
        }}
      >
        <span className="underline decoration-2 underline-offset-2">ab</span>
      </SearchOptionButton>
      <SearchOptionButton
        active={useRegex}
        disabled={!search.canReadFiles}
        label={gt`Use regular expression`}
        onClick={() => {
          pendingPick.cancel();
          setUseRegex((current) => !current);
        }}
      >
        .*
      </SearchOptionButton>
    </>
  );
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length > 0) {
      event.preventDefault();
      if (!canOpenMatches) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = (highlight.getState() + step + matches.length) % matches.length;
      highlight.setState(index);
      if (index === 0) {
        void listRef.current?.scrollToOffset({ offset: 0, animated: false });
      } else {
        void listRef.current?.scrollIndexIntoView({
          index: matchRows[index]!,
          animated: false,
          // The sticky file name sits below the list's 8px inset.
          viewportMargin: { start: 40, end: 8 },
        });
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (search.isPending && search.hasQuery && search.canReadFiles) {
        pendingPick.defer(event.currentTarget);
      } else if (canOpenMatches) openSelected();
    }
  };
  const label = gt`Search file contents in ${{ project: target.projectName }}`;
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
        <ProjectContentSearchResults
          listRef={listRef}
          label={label}
          results={searchResults}
          inline={props.inline === true}
          canOpenMatches={canOpenMatches}
          onOpen={openMatch}
        />
      )}
    </>
  );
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
            onChange={(event) => changeQuery(event.target.value)}
            onBlur={pendingPick.cancel}
            onKeyDownCapture={pendingPick.cancel}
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
        onBlur: pendingPick.cancel,
        onKeyDownCapture: pendingPick.cancel,
        onKeyDown,
      }}
      mode="none"
      onValueChange={changeQuery}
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
