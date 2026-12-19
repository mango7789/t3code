import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ExternalLink,
  MousePointerClick,
  PictureInPicture2,
  Globe,
  Search,
  X,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useState,
  useId,
  useLayoutEffect,
} from "react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { parseAddressBarUrl } from "@t3tools/shared/preview";
import { useClientSettings } from "~/hooks/useSettings";
import { useRecentBrowserHistory, type BrowserHistoryEntry } from "~/browserHistoryStore";
import { PreviewFaviconIcon } from "./PreviewFaviconIcon";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Tooltip, TooltipTrigger } from "~/components/ui/tooltip";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { preloadThreadPreviewMiniPlayer } from "./ThreadPreviewMiniPlayerHost";

interface Props {
  historyEnabled: boolean;
  threadRef: ScopedThreadRef;
  onRemoveRecent: (url: string) => void;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  refreshDisabled: boolean;
  inputDisabled?: boolean | undefined;
  /** Owned by the caller so its shortcut handler can focus the address bar directly. */
  urlInputRef: RefObject<HTMLInputElement | null>;
  onBack: () => void;
  onForward: () => void;
  onRefresh: () => void;
  onStopLoading: () => void;
  onSubmit: (url: string) => void;
  onOpenInBrowser?: (() => void) | undefined;
  onCapture?: ((record: boolean) => void) | undefined;
  captureDisabled?: boolean | undefined;
  recording?: boolean | undefined;
  onPictureInPicture?: (() => void) | undefined;
  pictureInPicture?: boolean | undefined;
  pictureInPictureDisabled?: boolean | undefined;
  onPickElement?: (() => void) | undefined;
  pickActive?: boolean | undefined;
  pickDisabled?: boolean | undefined;
  pickDisabledReason?: string | undefined;
  trailingActions?: ReactNode;
  leadingActions?: ReactNode;
}

function addressMatches(history: readonly BrowserHistoryEntry[], input: string) {
  const query = input.trim().toLowerCase();
  if (!query) return history.slice(0, 6);
  const prefix: BrowserHistoryEntry[] = [];
  const other: BrowserHistoryEntry[] = [];
  for (const entry of history) {
    const url = entry.url.toLowerCase();
    const label = url.replace(/^https?:\/\//, "");
    if (
      label.startsWith(query) ||
      label.startsWith("www." + query) ||
      (url.startsWith(query) && query.includes("://"))
    ) {
      prefix.push(entry);
      if (prefix.length === 6) break;
    } else if (
      other.length < 6 &&
      (label.includes(query) || entry.title?.toLowerCase().includes(query))
    ) {
      other.push(entry);
    }
  }
  return [...prefix, ...other].slice(0, 6);
}

function addressLabel(url: string) {
  return url.replace(/^https?:\/\//, "").replace(/^([^/]+)\/$/, "$1");
}

const NOOP = () => {};

export function PreviewChromeRow({
  historyEnabled,
  threadRef,
  onRemoveRecent,
  url,
  loading,
  canGoBack,
  canGoForward,
  refreshDisabled,
  inputDisabled,
  urlInputRef: inputRef,
  onBack,
  onForward,
  onRefresh,
  onStopLoading,
  onSubmit,
  onOpenInBrowser,
  onCapture,
  captureDisabled,
  recording,
  onPictureInPicture,
  pictureInPicture,
  pictureInPictureDisabled,
  onPickElement,
  pickActive,
  pickDisabled,
  pickDisabledReason,
  trailingActions,
  leadingActions,
}: Props) {
  const gt = useGT();
  const listId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [inputFocused, setInputFocused] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [complete, setComplete] = useState(false);
  const history = useRecentBrowserHistory(historyEnabled && inputFocused);
  const raw = draft?.trim() ?? "";
  const matches = inputFocused && (raw || selection !== null) ? addressMatches(history, raw) : [];
  const first = matches[0];
  const address = first ? addressLabel(first.url) : "";
  const label = draft?.toLowerCase().startsWith("www.") ? address : address.replace(/^www[.]/i, "");
  const suffix =
    complete && draft && label.toLowerCase().startsWith(draft.toLowerCase())
      ? label.slice(draft.length)
      : "";
  const inline = suffix && first ? first.url : null;
  const selected = selection ?? inline;
  const value = selection
    ? addressLabel(selection)
    : draft === null
      ? url
      : draft + (selected === inline ? suffix : "");
  const searchEngine = useClientSettings((settings) => settings.browserSearchEngine);
  let addressLike = false;
  if (inputFocused && raw) {
    try {
      addressLike = parseAddressBarUrl(raw) !== null;
    } catch {
      addressLike = true;
    }
  }
  const options = matches.map((entry) => entry.url);
  if (inputFocused && raw && (!addressLike || matches.length))
    options.splice(inline ? 1 : 0, 0, "");
  const active = selected !== null ? options.indexOf(selected) : raw ? options.indexOf("") : -1;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- select the suggested suffix after React updates the controlled input
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (suffix && selected === inline && selection === null)
      input?.setSelectionRange(value.length - suffix.length, value.length);
    if (active >= 0)
      input?.ownerDocument
        .getElementById(listId + "-" + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [inputRef, suffix, value, active, selected, selection, inline, listId]);

  const submit = (event?: FormEvent | KeyboardEvent, target?: string) => {
    event?.preventDefault();
    const next = (target ?? options[active]) || (draft ?? url).trim();
    if (!next) return;
    onSubmit(next);
    inputRef.current?.blur();
  };

  return (
    <div className="relative">
      <form
        onSubmit={submit}
        className="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2 in-data-[preview-panel-mode=inline]:mb-3 in-data-[preview-panel-mode=inline]:h-7 in-data-[preview-panel-mode=inline]:min-h-7 in-data-[preview-panel-mode=inline]:border-b-transparent"
        data-surface-subheader
      >
        <div className="flex items-center gap-0.5" role="group" aria-label={gt`Navigation`}>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={canGoBack ? onBack : NOOP}
                disabled={!canGoBack}
                aria-label={gt({ context: "browser navigation" })`Back`}
                type="button"
              />
            }
            label={
              <>
                <T context="browser navigation">Back</T>
              </>
            }
          >
            <ArrowLeft />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={canGoForward ? onForward : NOOP}
                disabled={!canGoForward}
                aria-label={gt({ context: "browser navigation" })`Forward`}
                type="button"
              />
            }
            label={
              <>
                <T context="browser navigation">Forward</T>
              </>
            }
          >
            <ArrowRight />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={refreshDisabled ? NOOP : loading ? onStopLoading : onRefresh}
                disabled={refreshDisabled}
                aria-label={loading ? gt({ context: "stop loading the page" })`Stop` : gt`Refresh`}
                type="button"
              />
            }
            label={loading ? gt({ context: "stop loading the page" })`Stop` : gt`Refresh`}
          >
            <RefreshIcon refreshing={loading} />
          </SharedTooltipTrigger>
        </div>

        {leadingActions}

        <div className="relative flex min-w-0 flex-1">
          <InputGroup variant="ghost" className="group/address h-7">
            <Tooltip>
              <TooltipTrigger
                render={
                  <InputGroupInput
                    ref={inputRef}
                    role="combobox"
                    aria-autocomplete="both"
                    aria-expanded={options.length > 0}
                    aria-controls={options.length ? listId : undefined}
                    aria-activedescendant={active >= 0 ? listId + "-" + active : undefined}
                    autoComplete="off"
                    value={inputFocused ? value : url}
                    onChange={(event) => {
                      const field = event.currentTarget;
                      const native = event.nativeEvent as InputEvent;
                      setDraft(field.value);
                      setSelection(null);
                      setComplete(
                        native.inputType === "insertText" &&
                          !native.isComposing &&
                          field.selectionStart === field.value.length,
                      );
                    }}
                    onFocus={() => {
                      setDraft(null);
                      setSelection(null);
                      setComplete(false);
                      setInputFocused(true);
                      queueMicrotask(() => inputRef.current?.select());
                    }}
                    onBlur={() => {
                      setInputFocused(false);
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) {
                        // A trusted Enter would still submit the form implicitly.
                        if (event.key === "Enter") event.preventDefault();
                        return;
                      }
                      if (
                        !raw &&
                        selection === null &&
                        history.length &&
                        (event.key === "ArrowDown" || event.key === "ArrowUp")
                      ) {
                        event.preventDefault();
                        const recent = addressMatches(history, "");
                        setDraft("");
                        setSelection(recent.at(event.key === "ArrowDown" ? 0 : -1)?.url ?? null);
                        return;
                      }
                      if (
                        options.length &&
                        (event.key === "ArrowDown" || event.key === "ArrowUp")
                      ) {
                        event.preventDefault();
                        const next =
                          event.key === "ArrowDown"
                            ? active + 1
                            : active < 0
                              ? options.length - 1
                              : active - 1;
                        setSelection(options[(next + options.length) % options.length] ?? null);
                        return;
                      }
                      if (
                        event.key === "ArrowRight" &&
                        !selection &&
                        selected === inline &&
                        suffix
                      ) {
                        event.preventDefault();
                        setDraft(value);
                        setSelection(inline);
                        setComplete(false);
                        return;
                      }
                      if (event.key === "Enter") submit(event);
                      if (event.key === "Escape") {
                        event.preventDefault();
                        setDraft(null);
                        inputRef.current?.blur();
                      }
                    }}
                    placeholder={gt`Search or enter URL`}
                    aria-label={gt`Search or enter URL`}
                    spellCheck={false}
                    disabled={inputDisabled}
                    data-preview-url-input
                    size="sm"
                  />
                }
              />
            </Tooltip>
            {onOpenInBrowser && !inputFocused ? (
              <InputGroupAddon align="inline-end">
                {}
                <span className="pointer-events-none flex opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/address:pointer-events-auto group-hover/address:opacity-100">
                  <SharedTooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={onOpenInBrowser}
                        aria-label={gt`Open in system browser`}
                        type="button"
                      />
                    }
                    label={
                      <>
                        <T>Open in system browser</T>
                      </>
                    }
                  >
                    <ExternalLink />
                  </SharedTooltipTrigger>
                </span>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
          {options.length > 0 && (
            <div
              id={listId}
              role="listbox"
              aria-label={gt`Search or enter URL`}
              className="@container/history absolute inset-x-0 top-full z-50 mt-1.5 max-h-[45vh] overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              onMouseDown={(event) => event.preventDefault()}
            >
              {options.map((target, index) => {
                const entry = matches.find((item) => item.url === target);
                const text = entry ? addressLabel(entry.url) : raw;
                return (
                  <div
                    key={target}
                    className={cn(
                      "group relative flex min-w-0 items-center rounded-lg hover:bg-accent/60",
                      active === index && "bg-accent text-accent-foreground",
                    )}
                  >
                    <button
                      type="button"
                      role="option"
                      id={listId + "-" + index}
                      tabIndex={-1}
                      aria-selected={active === index}
                      onClick={() => submit(undefined, target)}
                      className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1.5 text-left text-sm @xs/history:gap-2 @xs/history:px-2"
                    >
                      {entry ? (
                        <PreviewFaviconIcon
                          threadRef={threadRef}
                          url={entry.url}
                          className="size-4"
                        />
                      ) : addressLike ? (
                        <Globe className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <Search className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col @sm/history:flex-row @sm/history:items-baseline @sm/history:gap-2">
                        <span className="truncate">{entry?.title || text}</span>
                        {((!entry && !addressLike) || entry?.title) && (
                          <span className="truncate text-xs text-muted-foreground @sm/history:max-w-[52%]">
                            {entry
                              ? text.replace(/^www[.]/i, "")
                              : searchEngine === "google"
                                ? gt`Google Search`
                                : gt`Search`}
                          </span>
                        )}
                      </span>
                    </button>
                    {entry && (
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={gt`Remove ${{ url: text }} from history`}
                        className="mr-1 hidden size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-background group-hover:grid pointer-coarse:grid @xs/history:grid @xs/history:opacity-0 @xs/history:group-hover:opacity-100 @xs/history:pointer-coarse:opacity-100"
                        onClick={() => {
                          setComplete(false);
                          setSelection(null);
                          onRemoveRecent(entry.url);
                        }}
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {onPickElement ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant={pickActive ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={onPickElement}
                disabled={pickDisabled}
                aria-label={pickActive ? gt`Cancel annotation` : gt`Annotate preview`}
                aria-pressed={pickActive ? "true" : "false"}
                type="button"
              />
            }
            label={
              pickDisabled && pickDisabledReason
                ? pickDisabledReason
                : pickActive
                  ? gt`Cancel annotation (Esc)`
                  : gt`Annotate elements, regions, and drawings`
            }
          >
            <MousePointerClick className={cn(pickActive && "text-primary")} />
          </SharedTooltipTrigger>
        ) : null}
        {onCapture ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant={recording ? "secondary" : "ghost"}
                size="icon-xs"
                onClick={(event) => onCapture(event.shiftKey)}
                aria-label={recording ? gt`Stop recording` : gt`Capture screenshot`}
                type="button"
                className="relative"
                disabled={captureDisabled}
              />
            }
            label={recording ? gt`Stop recording` : gt`Screenshot · Shift-click to record`}
          >
            <Camera className={cn(recording && "text-destructive")} />
            {recording ? (
              <span className="absolute right-0.5 top-0.5 size-1.5 motion-safe:animate-status-pulse rounded-full bg-destructive" />
            ) : null}
          </SharedTooltipTrigger>
        ) : null}
        {onPictureInPicture ? (
          <SharedTooltipTrigger
            render={
              <Button
                variant={pictureInPicture ? "secondary" : "ghost"}
                size="icon-xs"
                onPointerEnter={
                  pictureInPictureDisabled ? undefined : preloadThreadPreviewMiniPlayer
                }
                onFocus={pictureInPictureDisabled ? undefined : preloadThreadPreviewMiniPlayer}
                onClick={onPictureInPicture}
                aria-label={
                  pictureInPicture ? gt`Close floating preview` : gt`Float preview over chat`
                }
                aria-pressed={pictureInPicture ? "true" : "false"}
                type="button"
                disabled={pictureInPictureDisabled}
              />
            }
            label={pictureInPicture ? gt`Close floating preview` : gt`Float preview over chat`}
          >
            <PictureInPicture2 className={cn(pictureInPicture && "text-primary")} />
          </SharedTooltipTrigger>
        ) : null}
        {trailingActions}
      </form>
      <div
        aria-hidden
        data-loading={loading}
        className="preview-loading-progress pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 w-full origin-left rounded-r-full bg-primary"
        style={{ boxShadow: "0 0 6px 1px var(--color-ring)" }}
      />
    </div>
  );
}
