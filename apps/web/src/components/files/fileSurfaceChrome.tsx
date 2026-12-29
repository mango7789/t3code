import { Input } from "~/components/ui/input";
import { parseLineJump } from "./fileLineReveal";
import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { formatBytes } from "~/lib/formatBytes";
import { FileWarningIcon } from "lucide-react";
import { readFilePreviewSize } from "@t3tools/client-runtime/file-preview";
import type { ClientSettings } from "@t3tools/contracts/settings";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";

import { T, useGT, useMessages } from "gt-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Spinner } from "~/components/ui/spinner";
import { Button } from "~/components/ui/button";
import { Toggle } from "~/components/ui/toggle";
import { DIFF_SURFACE_THEME_UNSAFE_CSS } from "~/lib/diffRendering";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { cn, isMacPlatform } from "~/lib/utils";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

export const FILE_CRUMB_TRIGGER_CLASS =
  "relative mr-0.5 flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-0.5 text-muted-foreground outline-none pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-accent data-popup-open:text-foreground";

export const FILE_SURFACE_SUBHEADER_CLASS =
  "flex h-10 min-h-10 shrink-0 items-center gap-2 border-b border-border/60 bg-background px-3 in-data-[preview-panel-mode=inline]:mb-3 in-data-[preview-panel-mode=inline]:h-7 in-data-[preview-panel-mode=inline]:min-h-7 in-data-[preview-panel-mode=inline]:border-b-transparent";

export const FILE_PREVIEW_TOOLBAR_CLASS =
  "flex min-h-10 shrink-0 items-center gap-1 border-b border-border/60 px-3 py-1 text-xs text-muted-foreground";

export const FILE_LINK_REVEAL_ATTRIBUTE = "data-file-link-reveal";

// Invert the rendered cell so the character remains legible on either editor background.
export function editorCursorCSS(style: ClientSettings["codeCursorStyle"]) {
  const shape =
    style === "block"
      ? "left: 1px !important; width: 1ch !important; border-radius: 1.5px; background: rgb(255 255 255 / 88%) !important; mix-blend-mode: difference;"
      : "width: 2px; background: var(--code-foreground) !important;";
  // Pierre defaults to a touch caret below 480px, even in narrow desktop windows.
  // The inline scroll padding leaves room for the symbol after a jump to its first letter.
  return `
    [data-code] {
      scroll-padding-inline-end: min(12ch, 30%);
    }
    [data-editor-active-line]:not([data-selected-line]) {
      --diffs-computed-editor-active-line-bg: var(--diffs-computed-selected-line-bg);
    }
    [data-column-number][data-editor-active-line]:not([data-selected-line]) {
      color: var(--diffs-fg-number);
    }
    [data-editor-overlay] [data-caret] {
      ${shape}
      animation: none !important;
    }
    [data-editor-overlay]:has(> [data-selection-range]) > [data-caret] {
      display: none;
    }
    @media (any-pointer: fine) {
      [data-content]:not([data-composing]) { caret-color: transparent !important; }
      [data-content]:not([data-composing]):focus ~ [data-editor-overlay] [data-caret] {
        visibility: visible !important;
      }
    }
    @media (prefers-reduced-motion: no-preference) {
      @keyframes code-cursor-blink {
        50% { opacity: 0; }
      }
      [data-content]:not([data-composing]):focus ~ [data-editor-overlay] [data-caret] {
        animation: code-cursor-blink 1s step-end 15 !important;
      }
    }
  `;
}

// Each move replaces the caret node. Only animate single-caret moves in the focused overlay.
export function observeCursorMotion(surface: HTMLElement | null, onSelectionChange: () => void) {
  const root = surface?.querySelector("diffs-container")?.shadowRoot;
  const overlay = root?.querySelector("[data-editor-overlay]");
  const view = surface?.ownerDocument.defaultView;
  if (!overlay || !view) return;
  const reduced = view.matchMedia("(prefers-reduced-motion: reduce)");
  const observer = new view.MutationObserver((changes) => {
    onSelectionChange();
    if (reduced.matches || !overlay.matches("[data-content]:not([data-composing]):focus ~ *"))
      return;
    let previous: HTMLElement | undefined;
    for (const change of changes) {
      for (const node of change.removedNodes) {
        if (node instanceof view.HTMLElement && node.hasAttribute("data-caret")) {
          if (previous) return;
          previous = node;
        }
      }
    }
    if (!previous) return;
    const carets = overlay.querySelectorAll<HTMLElement>("[data-caret]");
    const next = carets[0];
    if (!next || carets.length !== 1 || next.style.transform === previous.style.transform) return;
    next.animate([{ transform: previous.style.transform }, { transform: next.style.transform }], {
      duration: 80,
      easing: "ease-out",
    });
  });
  observer.observe(overlay, { childList: true });
  return observer;
}

export const FILE_LINK_REVEAL_UNSAFE_CSS = `
  ${DIFF_SURFACE_THEME_UNSAFE_CSS}

  diffs-container {
    --diffs-bg: var(--code-background, var(--background)) !important;
    --diffs-light-bg: var(--code-background, var(--background)) !important;
    --diffs-dark-bg: var(--code-background, var(--background)) !important;
    background-color: var(--code-background, var(--background)) !important;
    color: var(--code-foreground, var(--foreground)) !important;
  }

  /* Keep Git buttons clear of the panel's resize handle and the line number. */
  :host { --git-inset: 4px; --git-hit-width: 10px; }
  @media (any-pointer: coarse) { :host { --git-inset: 8px; --git-hit-width: 16px; } }
  [data-column-number] { padding-inline-start: calc(var(--git-inset) + var(--git-hit-width)); }
  :host([data-file-folds]) [data-column-number] { padding-inline-end: 11px; }
  [data-fold-line] {
    position: absolute; top: 0; right: calc(1px - 1ch); z-index: 3;
    width: 16px; height: 1lh; padding: 0; border: 0;
    display: grid; place-items: center; font: inherit; color: var(--diffs-fg-number);
    background: transparent; cursor: pointer; opacity: 0.7;
  }
  [data-fold-line]::before {
    content: ""; width: 7px; height: 7px;
    border: solid currentColor; border-width: 0 1px 1px 0;
    transform: translateY(-3px) rotate(45deg);
  }
  [data-fold-line][aria-expanded="false"]::before {
    transform: translate(-2px, -0.5px) rotate(-45deg);
  }
  @media (hover: hover) {
    [data-fold-line][aria-expanded="true"]:not(:focus-visible) { opacity: 0; }
    [data-gutter]:hover [data-fold-line][aria-expanded="true"],
    [data-column-number]:hover [data-fold-line][aria-expanded="true"] { opacity: 0.7; }
  }
  [data-fold-line]:disabled { cursor: default; opacity: 0.3 !important; }
  [data-line] {
    --guide-color: color-mix(in srgb, var(--code-foreground, var(--foreground)) 16%, transparent);
    background: var(--file-guides, none);
    background-origin: content-box;
  }
  [data-definition-link] { cursor: pointer; }
  ::highlight(t3-selected-word) { background-color: light-dark(#477bd737, #80baff45); }
  ::highlight(t3-project-match) { background-color: var(--app-theme-search-match-background, #fef08a); color: var(--app-theme-search-match-foreground, #171717); }
  ::highlight(t3-project-active) { background-color: var(--app-theme-search-match-active-background, #fb923c); color: var(--app-theme-search-match-active-foreground, #171717); }
  ::highlight(t3-definition) { color: light-dark(#064ab5, #69baff); text-decoration: underline; }
  ::highlight(t3-bracket-0) { color: var(--t3-bracket-0); }
  ::highlight(t3-bracket-1) { color: var(--t3-bracket-1); }
  ::highlight(t3-bracket-2) { color: var(--t3-bracket-2); }
  [data-line]:is([data-jump-line], [${FILE_LINK_REVEAL_ATTRIBUTE}]) {
    background-clip: content-box;
  }
  [data-line]:is([data-jump-line], [${FILE_LINK_REVEAL_ATTRIBUTE}])::after {
    padding-inline: inherit;
    background-clip: content-box;
  }
  [data-jump-line] { --diffs-line-bg: color-mix(in srgb, var(--diffs-bg) 82%, #408ad6); }
  [data-folded] {
    --diffs-line-bg: color-mix(in srgb, var(--diffs-bg) 92%, #408ad6);
  }
  [data-folded] > span:last-child::after {
    content: ""; display: inline-block; vertical-align: middle;
    width: 15px; height: 4px; margin-inline-start: 0.6ch;
    color: var(--code-foreground, var(--foreground)); opacity: 0.55;
    background: radial-gradient(circle, currentColor 1px, transparent 1.5px) 0 center / 5px 4px repeat-x;
  }
  [data-column-number]:has(> [data-git-mark]) { position: relative; }
  [data-git-mark] {
    position: absolute; inset: 0 auto 0 var(--git-inset); width: var(--git-hit-width); z-index: 3;
    cursor: pointer; padding: 0; border: none; background: transparent; box-sizing: border-box;
    border-left: 4px solid light-dark(#2090d3, #1b81a8);
  }
  [data-git-mark="added"] { border-color: light-dark(#48985d, #487e02); }
  [data-git-mark="deleted"] { border-color: light-dark(#cf332b, #ff7468); }
  [data-git-mark]:hover { border-left-width: 6px; }
  /* Tint through --diffs-line-bg, not background-color. The editor paints row
     tints on a layer below its text selection; a background on the row itself
     covers the selection and makes selected text on this line invisible. */
  [${FILE_LINK_REVEAL_ATTRIBUTE}][data-line] {
    --diffs-line-bg: light-dark(
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 82%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      ),
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 75%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      )
    ) !important;
  }
`;

export function isLineJumpShortcut(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    !event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== "g" ||
    event.isComposing
  )
    return false;
  return !event
    .composedPath()
    .some(
      (node) =>
        isElementOfAnyWindow(node) &&
        node.matches("input,textarea,[data-search-panel],[data-diff-comment-annotation]"),
    );
}

export function LineJump({
  count,
  lines,
  onDismiss,
  onJump,
}: {
  count: number;
  lines?: readonly string[] | undefined;
  onDismiss: () => void;
  onJump: (line?: number, character?: number) => void;
}) {
  const gt = useGT();
  const label = gt`Go to line`;
  return (
    <div className="absolute inset-x-2 top-1 z-20 ml-auto max-w-44 rounded-md border border-border bg-popover p-1 shadow-md">
      <Input
        nativeInput
        autoFocus
        size="sm"
        inputMode={lines ? "text" : "numeric"}
        type="text"
        aria-label={label}
        placeholder={lines ? gt`Line:column · 1–${{ count }}` : `${label} · 1–${count}`}
        onBlur={onDismiss}
        onChange={(event) => event.currentTarget.removeAttribute("aria-invalid")}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === "Escape") {
            event.preventDefault();
            onJump();
            return;
          }
          if (event.key !== "Enter") return;
          event.preventDefault();
          const target = parseLineJump(event.currentTarget.value, count, lines);
          if (target) onJump(target.line, target.character);
          else event.currentTarget.setAttribute("aria-invalid", "true");
        }}
      />
    </div>
  );
}

export function PageJump({
  current,
  count,
  total = count,
  showPage,
  onFinish,
}: {
  current: number;
  count: number;
  total?: string | number;
  showPage: (index: number) => void;
  onFinish: () => void;
}) {
  const gt = useGT();
  const [editingPage, setEditingPage] = useState(false);
  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="relative mr-auto flex h-6 shrink-0 items-center rounded-md px-1 text-xs font-medium whitespace-nowrap tabular-nums has-[button:hover]:bg-accent"
    >
      <span
        className="flex h-5 items-center"
        style={{ width: `calc(${String(count).length}ch + 0.5rem)` }}
      >
        {editingPage ? (
          <input
            className="h-full w-full min-w-0 rounded-sm bg-primary/5 px-1 text-right ring-1 ring-ring/60 outline-none ring-inset"
            inputMode="numeric"
            enterKeyHint="go"
            aria-label={gt`Page number`}
            defaultValue={current + 1}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => setEditingPage(false)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key !== "Enter" && event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              if (event.key === "Enter") {
                const value = event.currentTarget.value.trim();
                const page = Number(value);
                if (!/^\d+$/.test(value) || page < 1 || page > count) {
                  event.currentTarget.select();
                  return;
                }
                showPage(page - 1);
              }
              setEditingPage(false);
              onFinish();
            }}
          />
        ) : (
          <button
            type="button"
            className="h-full w-full cursor-pointer px-1 text-right after:absolute after:inset-0 focus-visible:rounded-sm focus-visible:-outline-offset-2"
            aria-label={gt`Go to page` + " · " + (current + 1)}
            onClick={() => setEditingPage(true)}
          >
            {current + 1}
          </button>
        )}
      </span>
      <span>
        {" / "}
        {total}
      </span>
    </div>
  );
}

export function FileSurfaceAction(props: {
  readonly label: string;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  /** Keeps a disabled button focusable, so pressing it does not drop keyboard focus. */
  readonly focusableWhenDisabled?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const pressed = props.pressed;
  const disabled = props.disabled ?? false;
  const focusable = disabled && props.focusableWhenDisabled === true;
  return (
    <SharedTooltipTrigger
      render={
        pressed === undefined ? (
          <Button
            type="button"
            className="shrink-0"
            disabled={disabled && !focusable}
            aria-disabled={focusable || undefined}
            onClick={focusable ? undefined : props.onPress}
            aria-label={props.label}
            variant="ghost"
            size="icon-sm"
          >
            {props.children}
          </Button>
        ) : (
          <Toggle
            className="shrink-0"
            pressed={pressed}
            disabled={props.disabled ?? false}
            onPressedChange={props.onPress}
            aria-label={props.label}
            variant="ghost"
            size="sm"
          >
            {props.children}
          </Toggle>
        )
      }
      label={props.label}
    />
  );
}

export function FileSurfaceNotice(props: { readonly children: ReactNode }) {
  return (
    <div role="status" className="shrink-0 px-3 py-1 text-2xs text-muted-foreground">
      {props.children}
    </div>
  );
}

export function FileSizeNotice({
  bytes,
  limit,
  onRefresh,
}: {
  bytes: number | undefined;
  limit: number;
  onRefresh?: () => void;
}) {
  const gt = useGT();
  return (
    <div
      role="status"
      data-file-size-notice=""
      className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-2 overflow-auto px-4 py-3 text-center text-sm"
    >
      <FileWarningIcon className="size-7 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="font-medium">{gt`File too large to preview`}</p>
      <p className="text-xs text-muted-foreground">
        {bytes !== undefined
          ? gt`${{ size: formatBytes(bytes) }} · Preview limit ${{ limit: formatBytes(limit) }}`
          : gt`Preview limit ${{ limit: formatBytes(limit) }}`}
      </p>
      {onRefresh ? (
        <Button type="button" size="xs" variant="outline" onClick={onRefresh}>{gt`Refresh`}</Button>
      ) : null}
    </div>
  );
}

export function FileSurfaceLoading(props: { readonly className?: string }) {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-label={gt`Loading file`}
      className={cn(
        "flex min-h-0 flex-1 items-center justify-center text-muted-foreground",
        props.className,
      )}
    >
      <Spinner size="lg" />
    </div>
  );
}

interface FileDownloadSize {
  readonly src?: string | undefined;
  readonly sizeBytes?: number | undefined;
}

function FilePreviewDownloadSize({ src, sizeBytes }: FileDownloadSize) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const [headerSize, setHeaderSize] = useState<number>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read missing file metadata without downloading the body.
  useEffect(() => {
    if ((sizeBytes ?? 0) > 0 || !src) return;
    const controller = new AbortController();
    void readFilePreviewSize(src, controller.signal).then((size) => {
      if (!controller.signal.aborted) setHeaderSize(size);
    });
    return () => controller.abort();
  }, [src, sizeBytes]);
  const size = (sizeBytes || headerSize) ?? 0;
  return size > 0 ? (
    <p className="text-muted-foreground tabular-nums">
      {formatAttachmentSize(size, messages, locale)}
    </p>
  ) : null;
}

export function FileSurfaceFailure(props: {
  readonly message: string;
  readonly onRetry?: (() => void) | undefined;
  readonly onLoadAnyway?: (() => void) | undefined;
  readonly downloadSize?: FileDownloadSize | undefined;
  readonly actions?: ReactNode;
}) {
  const action = props.onLoadAnyway ?? props.onRetry;
  return (
    <div
      role="alert"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-xs leading-relaxed"
    >
      <div className="space-y-1">
        <p className="text-destructive">{props.message}</p>
        {props.onLoadAnyway && props.downloadSize ? (
          <FilePreviewDownloadSize key={props.downloadSize.src} {...props.downloadSize} />
        ) : null}
      </div>
      {action || props.actions ? (
        <div className="flex items-center gap-1">
          {action ? (
            <Button type="button" size="xs" variant="outline" onClick={action}>
              {props.onLoadAnyway ? <T>Load anyway</T> : <T>Try again</T>}
            </Button>
          ) : null}
          {props.actions}
        </div>
      ) : null}
    </div>
  );
}

export function isScopedSelectAllEvent(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return false;
  const mac = isMacPlatform(navigator.platform);
  // React bubbles keys from portaled children (the image dialog) through this surface.
  return (
    event.key.toLowerCase() === "a" &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    isElementOfAnyWindow(event.target) &&
    event.currentTarget.contains(event.target)
  );
}

/** Cmd/Ctrl+A inside a preview selects only that preview, not the whole app. */
export function selectRenderedContentOnSelectAll(event: ReactKeyboardEvent<HTMLElement>) {
  // composedPath()[0] sees inputs inside shadow roots, such as a code cell's Find bar.
  const origin = event.nativeEvent.composedPath()[0];
  if (
    !isScopedSelectAllEvent(event) ||
    (origin && isElementOfAnyWindow(origin) && origin.matches("input, textarea"))
  ) {
    return;
  }
  event.preventDefault();
  event.currentTarget.ownerDocument.getSelection()?.selectAllChildren(event.currentTarget);
}
