import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { prefetchLink, useLinkTitle } from "./linkTitles";
import { FaviconBitmap } from "../FaviconBitmap";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { chatFavicon, useBrowserFaviconStore } from "~/browserFaviconStore";
import { ComposerContextActionsContext } from "../composerContextActions";
import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { GlobeIcon } from "lucide-react";
import { Children, memo, use, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { siteIcon } from "../siteIcon";

// Inline-level and selectable: triple-click selection stops at block-level and select-none boxes.
const MARKDOWN_LINK_FAVICON_CLASS_NAME = "inline-block size-[14px] [vertical-align:-0.125em]";

type LinkIconProps = {
  origin: string;
  titleUrl?: string | undefined;
  environmentId: EnvironmentId | null | undefined;
  projectId: ProjectId | undefined;
};

// Never send unsubmitted domains to a third-party favicon service.
export function ComposerLinkIcon({
  url,
  compact,
  edit,
}: {
  url: URL;
  compact: boolean;
  edit: () => void;
}) {
  const { environmentId, projectId } = use(ComposerContextActionsContext);
  const title = useLinkTitle(url);
  return (
    <SharedTooltipTrigger
      label={url.href}
      render={
        <a
          href={url.href}
          data-composer-link-widget=""
          aria-label={compact ? undefined : url.href}
          className="cursor-pointer text-primary hover:underline"
          draggable={false}
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            if (event.altKey) edit();
          }}
        />
      }
    >
      <LinkIcon
        origin={url.origin}
        environmentId={environmentId}
        projectId={projectId}
        draft
        titleUrl={compact ? url.href : undefined}
      />
      {compact && <span data-composer-link-title="">{title}</span>}
    </SharedTooltipTrigger>
  );
}

export function AutoLinkTitle({
  url,
  fallback,
  ...props
}: LinkIconProps & { url: URL; fallback?: string | undefined }) {
  const label = useLinkTitle(url, fallback);
  return (
    <MarkdownExternalLinkContent {...props} titleUrl={url.href} plainText={label}>
      {label}
    </MarkdownExternalLinkContent>
  );
}

const LinkIcon = memo(function LinkIcon({
  origin,
  environmentId,
  projectId,
  draft,
  titleUrl,
}: LinkIconProps & { draft?: boolean }) {
  const projectKey =
    environmentId && projectId
      ? scopedProjectKey(scopeProjectRef(environmentId, projectId))
      : undefined;
  const cached = useBrowserFaviconStore((state) => chatFavicon(state.byKey, origin, projectKey));
  const [failed, setFailed] = useState<string | null>(null);
  const { brand, captured } = siteIcon(
    new URL(origin).hostname,
    MARKDOWN_LINK_FAVICON_CLASS_NAME,
    cached,
  );
  const desktop = !!window.desktopBridge?.readLinkMetadata;
  const source = captured ?? (desktop || draft || brand ? null : faviconUrlForOrigin(origin));
  function prefetch(node: HTMLSpanElement | null) {
    if (!node || !desktop || (draft && !titleUrl) || (!titleUrl && (brand || cached))) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        prefetchLink(origin, titleUrl, !brand && !cached);
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }
  return (
    <span ref={prefetch} className={draft ? "me-[0.2em]" : "ms-[0.25em] me-[0.2em]"} aria-hidden>
      {source && source !== failed ? (
        <FaviconBitmap
          src={source}
          alt=""
          loading="lazy"
          draggable={false}
          referrerPolicy="no-referrer"
          className={cn(MARKDOWN_LINK_FAVICON_CLASS_NAME, "rounded-sm")}
          onError={() => setFailed(source)}
        />
      ) : (
        (brand ?? <GlobeIcon className={MARKDOWN_LINK_FAVICON_CLASS_NAME} />)
      )}
    </span>
  );
});

function leadingExternalLinkTextLength(text: string): number {
  const protocol = /^(?:https?:\/\/)/i.exec(text)?.[0];
  if (protocol) return protocol.length;
  // A whole code point, so a surrogate pair is not split across elements.
  return Array.from(text.slice(0, 2))[0]?.length ?? 0;
}

// Keep short labels such as PR numbers intact in narrow table columns.
function breakableExternalLinkText(text: string): ReactNode[] {
  return Array.from(text.matchAll(/\s+|\S+/g), ({ 0: word, index: start }) =>
    word.length <= 16 ? (
      word
    ) : (
      <span key={start} className="[overflow-wrap:anywhere]">
        {word}
      </span>
    ),
  );
}

export function MarkdownExternalLinkContent({
  plainText,
  children,
  ...iconProps
}: LinkIconProps & {
  plainText: string | null;
  children: ReactNode;
}) {
  if (plainText) {
    const leadingLength = leadingExternalLinkTextLength(plainText);
    return (
      <>
        <span className="whitespace-nowrap">
          <LinkIcon {...iconProps} />
          {plainText.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(plainText.slice(leadingLength))}
      </>
    );
  }

  const childNodes = Children.toArray(children);
  const firstChild = childNodes[0];

  if (typeof firstChild === "string" && firstChild.length > 0) {
    const leadingLength = leadingExternalLinkTextLength(firstChild);
    return (
      <>
        <span className="whitespace-nowrap">
          <LinkIcon {...iconProps} />
          {firstChild.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(firstChild.slice(leadingLength))}
        {childNodes.slice(1)}
      </>
    );
  }

  return (
    <>
      <span className="[overflow-wrap:anywhere]">
        <LinkIcon {...iconProps} />
        {firstChild}
      </span>
      {childNodes.slice(1)}
    </>
  );
}
