import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useLinkTitle } from "./linkTitles";
import { FaviconBitmap } from "../FaviconBitmap";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { faviconKey } from "~/browserFaviconLogic";
import { useBrowserFaviconStore } from "~/browserFaviconStore";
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
  environmentId: EnvironmentId | null | undefined;
  projectId: ProjectId | undefined;
};

// Drafts only use local icons. Never send unsubmitted domains to the favicon service.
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
    <>
      <LinkIcon origin={url.origin} environmentId={environmentId} projectId={projectId} draft />
      {compact && (
        <SharedTooltipTrigger
          label={url.href}
          render={
            <span
              data-composer-link-title=""
              className="cursor-text text-primary"
              onMouseDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                edit();
              }}
            />
          }
        >
          {title}
        </SharedTooltipTrigger>
      )}
    </>
  );
}

export function UserLinkTitle({ url, ...props }: LinkIconProps & { url: URL }) {
  const label = useLinkTitle(url);
  return (
    <MarkdownExternalLinkContent {...props} plainText={label}>
      {label}
    </MarkdownExternalLinkContent>
  );
}

const LinkIcon = memo(function LinkIcon({
  origin,
  environmentId,
  projectId,
  draft,
}: LinkIconProps & { draft?: boolean }) {
  const key =
    environmentId && projectId
      ? faviconKey(scopedProjectKey(scopeProjectRef(environmentId, projectId)), origin, null)
      : null;
  const cached = useBrowserFaviconStore((state) => (key ? state.byKey[key]?.dataUrl : undefined));
  const [failed, setFailed] = useState<string | null>(null);
  const { brand, captured } = siteIcon(
    new URL(origin).hostname,
    MARKDOWN_LINK_FAVICON_CLASS_NAME,
    cached,
  );
  const source = captured ?? (draft || brand ? null : faviconUrlForOrigin(origin));
  return (
    <span className={draft ? "me-[0.2em]" : "ms-[0.25em] me-[0.2em]"} aria-hidden>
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
