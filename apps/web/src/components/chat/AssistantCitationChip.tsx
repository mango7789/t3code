import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AssistantCitation, ResponseContextRecord } from "@t3tools/contracts";
import {
  assistantCitationLabel,
  serializeAssistantCitation,
} from "@t3tools/shared/assistantCitations";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, PencilIcon, QuoteIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  findAssistantCitationSourceAnchor,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import {
  assistantCitationRoute,
  openAssistantCitation,
} from "../../lib/assistantCitationNavigation";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { ContextChip, ContextChipAction, ContextChipLabel } from "../ContextChip";
import { PopoverTrigger } from "../ui/popover";
import {
  CitationCommentPopover,
  type CitationCommentActions,
} from "./AssistantCitationCommentEditor";
import { observeAssistantCitationCommentSource } from "./AssistantCitationSource";
import { textDirection } from "~/textDirection";

function useCitationSourceLinkProps(citation: AssistantCitation) {
  const navigate = useNavigate();
  const sourceThread = useQuietThreadShell(
    scopeThreadRef(citation.environmentId, citation.threadId),
  );
  return {
    ...assistantCitationRoute(citation, sourceThread),
    onClick: (event: ReactMouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      openAssistantCitation(navigate, citation, sourceThread);
    },
  };
}

const flat = (text: string) => text.replace(/\s+/g, " ");

export const citationCardClassName =
  "block min-w-0 rounded-lg bg-black/10 px-2.5 py-1.5 text-start text-sm text-muted-foreground! no-underline! wrap-break-word hover:bg-black/14 focus-visible:outline-2 focus-visible:outline-ring dark:bg-black/35 dark:hover:bg-black/50";

export function CitationCardTitle({ children }: { children: ReactNode }) {
  return (
    <span className="block truncate text-xs font-medium text-foreground/80" dir="auto">
      {children}
    </span>
  );
}

const excerptLinkClassName =
  "relative flex min-w-0 items-center gap-2 ps-2.5 text-start text-xs leading-normal font-normal text-foreground/70! no-underline! before:absolute before:inset-y-px before:start-0 before:w-[3px] before:rounded-full before:bg-info/60 hover:text-foreground! hover:before:bg-info focus-visible:outline-2 focus-visible:outline-ring";

function CitationExcerpt({ text }: { text: string }) {
  return (
    <span
      className="line-clamp-2 min-w-0 flex-1 text-pretty whitespace-normal wrap-anywhere"
      dir={textDirection(text)}
    >
      {flat(text)}
    </span>
  );
}

function responseSpacing(leading: boolean, trailing: boolean) {
  return cn("block", !leading && "mt-[0.65rem]", !trailing && "mb-[0.65rem]");
}

export function AssistantCitationEmbed({
  citation,
  leading,
  trailing,
}: {
  citation: AssistantCitation;
  leading: boolean;
  trailing: boolean;
}) {
  const gt = useGT();
  const linkProps = useCitationSourceLinkProps(citation);
  const { comment, ...quoted } = citation;
  return (
    // Copying the entire block includes the comment once; the link alone carries just the quote.
    <span
      data-markdown-copy={serializeAssistantCitation(citation)}
      className={responseSpacing(leading, trailing)}
    >
      <Link
        {...linkProps}
        data-markdown-copy={serializeAssistantCitation(quoted)}
        data-thread-find-ignore
        aria-label={
          citation.role === "user"
            ? gt`Go to your message: ${{ label: assistantCitationLabel(quoted) }}`
            : gt`Go to quoted response: ${{ label: assistantCitationLabel(quoted) }}`
        }
        className={excerptLinkClassName}
      >
        <CitationExcerpt text={citation.text} />
        <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0 text-info-foreground/65" />
      </Link>
      {comment ? (
        <span className="mt-1.5 block whitespace-pre-wrap" dir={textDirection(comment)}>
          {comment}
        </span>
      ) : null}
    </span>
  );
}

export function ResponseReplyCard({
  record,
  copyMarkdown,
  leading,
  trailing,
}: {
  record: ResponseContextRecord;
  copyMarkdown: string;
  leading: boolean;
  trailing: boolean;
}) {
  const gt = useGT();
  const linkProps = useCitationSourceLinkProps(record.citation);
  const title = record.subagents?.map((subagent) => subagent.title).join(", ");
  return (
    <span data-markdown-copy={copyMarkdown} className={responseSpacing(leading, trailing)}>
      <Link
        {...linkProps}
        data-markdown-copy={copyMarkdown}
        data-thread-find-ignore
        aria-label={
          record.citation.role === "user"
            ? gt`Go to your message: ${{ label: record.label }}`
            : gt`Go to the response this replies to: ${{ label: record.label }}`
        }
        className={citationCardClassName}
      >
        {title ? <CitationCardTitle>{title}</CitationCardTitle> : null}
        <span className="line-clamp-2" dir={textDirection(record.citation.text)}>
          {flat(record.citation.text)}
        </span>
      </Link>
    </span>
  );
}

/** The citation chip in the composer, with its comment editor. */
export function AssistantCitationChip({
  citation,
  commentEditor,
}: {
  citation: AssistantCitation;
  commentEditor?: CitationCommentActions & {
    sourceAnchor?: AssistantCitationSourceAnchor | undefined;
  };
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const sourceLinkProps = useCitationSourceLinkProps(citation);
  const [unavailableSourceAnchor, setUnavailableSourceAnchor] =
    useState<AssistantCitationSourceAnchor | null>(null);
  const commentOpen = commentEditor?.open ?? false;
  const sourceAnchor = commentEditor?.sourceAnchor;
  const activeSourceAnchor = sourceAnchor === unavailableSourceAnchor ? undefined : sourceAnchor;
  // The timeline virtualizes rows, so a vanished source is routine; the user may still be typing.
  const onSourceUnavailable = useEffectEvent(() => {
    if (sourceAnchor) setUnavailableSourceAnchor(sourceAnchor);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the cited DOM source while the comment editor is open and reacts when it disappears
  useEffect(() => {
    if (!commentOpen || sourceAnchor === unavailableSourceAnchor) return;
    const anchor = sourceAnchor ?? findAssistantCitationSourceAnchor(view.document, citation);
    if (!anchor) return;
    const stopObserving = observeAssistantCitationCommentSource({
      anchor,
      citation,
      onUnavailable: onSourceUnavailable,
    });
    if (!sourceAnchor) return stopObserving;
    // Base UI hides the popup once its anchor scrolls out of view, leaving focus in an unseen editor.
    const { range, viewport } = sourceAnchor;
    const checkInView = () => {
      const rects = range.getClientRects();
      const rect = rects.item(rects.length - 1) ?? range.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) onSourceUnavailable();
    };
    checkInView();
    viewport.addEventListener("scroll", checkInView, { capture: true, passive: true });
    return () => {
      viewport.removeEventListener("scroll", checkInView, { capture: true });
      stopObserving();
    };
  }, [citation, commentOpen, sourceAnchor, unavailableSourceAnchor, view]);
  const popupAnchor = activeSourceAnchor
    ? {
        contextElement: activeSourceAnchor.source,
        getBoundingClientRect: () => {
          const rects = activeSourceAnchor.range.getClientRects();
          const rect =
            rects.item(rects.length - 1) ?? activeSourceAnchor.range.getBoundingClientRect();
          // Code blocks and tables scroll sideways inside the message, so the cited
          // text can end in their hidden overflow. Base UI only shifts the popup while
          // it still touches the anchor, so clamp the anchor to the message's width.
          const bounds = activeSourceAnchor.source.getBoundingClientRect();
          const left = Math.min(Math.max(rect.left, bounds.left), bounds.right);
          const right = Math.max(Math.min(rect.right, bounds.right), left);
          return new DOMRect(left, rect.top, right - left, rect.height);
        },
      }
    : undefined;
  const { comment: savedComment, ...quoted } = citation;
  const comment = commentEditor && savedComment;
  const label = assistantCitationLabel(comment ? quoted : citation);
  const source = serializeAssistantCitation(citation);
  const composerSourceLink = (
    <Link
      {...sourceLinkProps}
      data-markdown-copy={source}
      className={
        comment
          ? cn(excerptLinkClassName, "col-span-2")
          : "inline-flex min-w-0 items-center gap-[0.2em] self-baseline text-inherit no-underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current rounded-sm"
      }
      aria-label={
        citation.role === "user"
          ? gt`Go to your message: ${{ label }}`
          : gt`View cited assistant text: ${{ label }}`
      }
    >
      {comment ? (
        <CitationExcerpt text={citation.text} />
      ) : (
        <>
          <QuoteIcon aria-hidden="true" />
          <ContextChipLabel className="max-w-[16em]" dir={textDirection(label)}>
            {label}
          </ContextChipLabel>
        </>
      )}
    </Link>
  );
  return (
    <ContextChip
      kind="citation"
      className={
        comment
          ? "grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1.5 font-normal leading-normal text-foreground"
          : undefined
      }
      contentEditable={false}
      data-assistant-citation-chip="true"
      data-markdown-copy={source}
    >
      {composerSourceLink}
      {comment ? (
        <span className="min-w-0 whitespace-pre-wrap wrap-anywhere" dir={textDirection(comment)}>
          {comment}
        </span>
      ) : null}
      {commentEditor ? (
        <CitationCommentPopover
          commentEditor={commentEditor}
          editorKey={source}
          environmentId={citation.environmentId}
          savedComment={citation.comment}
          speechOwnerKey={JSON.stringify([
            "citation",
            citation.environmentId,
            citation.threadId,
            citation.messageId,
            citation.start,
            citation.end,
          ])}
          side={activeSourceAnchor ? "bottom" : "top"}
          align="end"
          anchor={popupAnchor}
        >
          <PopoverTrigger
            aria-label={citation.comment ? gt`Edit citation comment` : gt`Add comment to citation`}
            data-citation-comment-trigger="true"
            render={
              <ContextChipAction className={comment ? "size-5 text-muted-foreground" : undefined} />
            }
          >
            <PencilIcon aria-hidden="true" />
          </PopoverTrigger>
        </CitationCommentPopover>
      ) : null}
    </ContextChip>
  );
}
