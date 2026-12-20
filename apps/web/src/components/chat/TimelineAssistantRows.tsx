import { useCheckpointDiff } from "../../state/queries";
import { recoveredDiffFiles } from "../../lib/diffRendering";
import {
  absoluteDiffPath,
  shortDiffPath,
  hasLineChanges,
  turnLineChanges,
} from "../../lib/turnFiles";
import { useTurnChanges } from "../../state/recordedEdits";
import { useIsClientHostEnvironment } from "../../state/clientHostEnvironment";
import { parseSshFileHref, replyFileSource, replySshHomeHost } from "../../markdown-links";
import { SshFileLink } from "./SshFileLink";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { ReadAloudButton, toastReadAloudError } from "./ReadAloudButton";
import {
  clearReadAloudHover,
  hoverReadAloudWord,
  jumpReadAloudOnClick,
  readAloudHighlightRoot,
} from "../../speech/readAloudHighlight";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { MessageId, type RunId, type TurnItemId } from "@t3tools/contracts";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { agentWorkingDirectories } from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages } from "gt-react";
import { use, useState } from "react";
import { type ChatMessage, type TurnDiffSummary } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { repositoryFilePath } from "@t3tools/client-runtime/state/thread-repositories";
import { useDiffPanelStore } from "../../diffPanelStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { FilesIcon, ChevronDownIcon, ArrowUpRightIcon, GitForkIcon, ReplyIcon } from "lucide-react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { readResponseSubagents, useAssistantMessageText } from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const ASSISTANT_MESSAGE_MARKDOWN = { assistantMessage: true };

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const readAloudId = `${ctx.routeThreadKey}:${row.message.id}`;
  const messageText =
    !row.message.streaming && !row.suppressEmptyResponse && text.trim().length === 0
      ? gt`(empty response)`
      : text;

  return (
    <>
      <div className="relative min-w-0 px-1 py-0.5">
        <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
        <div
          data-thread-find-text="true"
          ref={readAloudHighlightRoot(readAloudId)}
          onMouseMove={(event) => hoverReadAloudWord(readAloudId, event.nativeEvent)}
          onMouseLeave={() => clearReadAloudHover(readAloudId)}
          onClick={(event) => {
            const reading = jumpReadAloudOnClick(readAloudId, text, event.nativeEvent);
            if (reading)
              void reading.then(() => toastReadAloudError(readAloudId, gt`Could not read aloud`));
          }}
        >
          <AssistantCitationSource
            messageId={row.message.id}
            {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
            itemKey={row.id}
            request={ctx.citationRequest}
            listRef={ctx.listRef}
          >
            <ChatMarkdown
              className="chat-message-body"
              text={messageText}
              extensions={ASSISTANT_MESSAGE_MARKDOWN}
              renderInsights
              previewMarkdownFences
              cwd={ctx.markdownCwd}
              agentSshHost={
                !row.message.streaming &&
                messageText.includes("~/") &&
                ctx.threadRef &&
                row.projectedItem
                  ? replySshHomeHost(
                      messageText,
                      readThreadTurnItems(ctx.threadRef),
                      row.projectedItem,
                    )
                  : null
              }
              agentFileSource={(path, homeDirectory) =>
                ctx.threadRef && row.projectedItem
                  ? replyFileSource(
                      readThreadTurnItems(ctx.threadRef),
                      row.projectedItem,
                      path,
                      homeDirectory,
                    )
                  : null
              }
              agentDirectories={() =>
                ctx.threadRef && row.projectedItem && ctx.markdownCwd
                  ? agentWorkingDirectories(
                      readThreadTurnItems(ctx.threadRef),
                      row.projectedItem,
                      ctx.markdownCwd,
                    )
                  : []
              }
              threadRef={ctx.threadRef ?? undefined}
              isStreaming={Boolean(row.message.streaming)}
              streamingId={row.message.id}
              lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
              skills={ctx.skills}
              headingLevelOffset={MESSAGE_HEADING_LEVEL}
              onUseArtifactTemplate={ctx.onUseArtifactTemplate}
              onRunShellCommand={ctx.onRunShellCommand}
              onImageExpand={ctx.onImageExpand}
              mediaSizes={row.message.mediaSizes}
            />
          </AssistantCitationSource>
        </div>
        {!row.showAssistantMeta &&
        !row.assistantMetaBelow &&
        row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {row.showAssistantMeta ? (
          <>
            {row.message.runId && !row.message.streaming ? (
              <TurnChangesCard runId={row.message.runId} summary={row.turnChanges} />
            ) : null}
            <AssistantMessageMeta
              className="mt-1.5"
              projectedItem={row.projectedItem}
              message={row.message}
              showCopyButton={row.showAssistantCopyButton}
              copyStreaming={row.assistantCopyStreaming}
            />
          </>
        ) : null}
      </div>
    </>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <ChatMarkdown
          className="chat-message-body"
          text={row.text}
          extensions={ASSISTANT_MESSAGE_MARKDOWN}
          previewMarkdownFences
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onRunShellCommand={ctx.onRunShellCommand}
          onImageExpand={ctx.onImageExpand}
        />
      </AssistantCitationSource>
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt`Fork from this response`}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "motion-safe:animate-pulse")} />
    </SharedTooltipTrigger>
  );
}

function ChangeCounts({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="inline-flex shrink-0 gap-1.5 font-mono tabular-nums" dir="ltr">
      <span className="text-success-foreground">+{additions}</span>
      <span className="text-error-foreground">−{deletions}</span>
    </span>
  );
}

function RemoteWrite({ path }: { path: string }) {
  const { threadRef, canOperateThread, resolvedTheme } = use(TimelineRowCtx);
  const local = useIsClientHostEnvironment(threadRef?.environmentId ?? null);
  const meta = parseSshFileHref(path);
  return (
    <div className="break-all px-2 py-1.5 font-mono" dir="ltr">
      {meta && threadRef && local && canOperateThread && window.desktopBridge?.previewSshFile ? (
        <SshFileLink
          meta={meta}
          threadRef={threadRef}
          localPath={null}
          onLocal={() => {}}
          theme={resolvedTheme}
          label={path}
          spoken={false}
          copyMarkdown={path}
        >
          {path}
        </SshFileLink>
      ) : (
        path
      )}
    </div>
  );
}

export function TurnChangesCard(props: { runId: RunId; summary: TurnDiffSummary | undefined }) {
  const source = use(TimelineRowCtx).restartCards?.get(props.runId);
  if (source === null) return null;
  const summary = source ?? props.summary;
  if (summary?.recovered) return <RestartChangesCard summary={summary} />;
  if (source) return <TurnChangesContent runId={source.runId} summary={source} />;
  return <TurnChangesContent {...props} />;
}

function RestartChangesCard({ summary }: { summary: TurnDiffSummary }) {
  const { threadRef } = use(TimelineRowCtx);
  const result = useCheckpointDiff({
    environmentId: threadRef?.environmentId ?? null,
    threadId: threadRef?.threadId ?? null,
    fromTurnCount: summary.checkpointTurnCount - 1,
    toTurnCount: summary.checkpointTurnCount,
    ignoreWhitespace: false,
    cacheScope: `turn:${summary.runId}`,
  });
  if (!result.data && !result.error) return null;
  return (
    <TurnChangesContent
      runId={summary.runId}
      summary={{ ...summary, files: recoveredDiffFiles(result.data?.diff) }}
    />
  );
}

function TurnChangesContent({
  runId,
  summary: checkpoint,
}: {
  runId: RunId;
  summary: TurnDiffSummary | undefined;
}) {
  const { threadRef, turnEdits, diffRoot, workspaceRoot, markdownCwd, resolvedTheme } =
    use(TimelineRowCtx);
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const cwd = workspaceRoot ?? markdownCwd;
  const root = diffRoot ?? cwd;
  const [requested, setRequested] = useState(false);
  const { summary, extras, recorded } = useTurnChanges(
    threadRef?.environmentId,
    cwd,
    root,
    turnEdits?.get(runId),
    checkpoint,
    requested || "small",
  );
  if (!threadRef) return null;
  const { rootFiles, repositories, totals } = turnLineChanges(summary ?? { files: [] });
  let additions = totals.additions,
    deletions = totals.deletions,
    complete = true;
  const supplemental = [];
  for (const [path, edits] of extras) {
    const patch = recorded.files.get(path);
    if (patch?.patch === "") continue;
    const stats = patch ?? (edits.length === 1 ? edits[0]?.stats : undefined);
    if (stats) {
      if (!hasLineChanges(stats)) continue;
      additions += stats.additions;
      deletions += stats.deletions;
    } else complete = false;
    supplemental.push({ path, stats, previewOnly: edits.some((edit) => edit.pathOnly) });
  }
  const count = totals.count + supplemental.length;
  if (!count) return null;
  const open = (file?: string) => {
    const store = useDiffPanelStore.getState();
    if (file === undefined) store.selectTurnRepository(threadRef, runId, null);
    else store.selectTurn(threadRef, runId, file);
    useRightPanelStore.getState().open(threadRef, "diff");
  };
  const fileRow = (
    path: string,
    displayPath: string,
    stats?: { additions: number; deletions: number },
  ) => (
    <button
      key={displayPath}
      type="button"
      className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => open(path)}
    >
      <PierreEntryIcon pathValue={path} kind="file" theme={resolvedTheme} className="size-3.5" />
      <SharedTooltipTrigger
        render={<span dir="ltr" className="min-w-0 flex-1 wrap-anywhere font-mono" />}
        label={
          <span dir="ltr" className="wrap-anywhere">
            {displayPath}
          </span>
        }
      >
        {shortDiffPath(displayPath, cwd)}
      </SharedTooltipTrigger>
      {stats ? (
        <ChangeCounts additions={stats.additions} deletions={stats.deletions} />
      ) : (
        <ArrowUpRightIcon className="size-3.5 shrink-0" />
      )}
    </button>
  );
  return (
    <div className="mt-2 max-w-xl overflow-hidden rounded-xl border border-border/70 bg-card text-xs">
      <div className="flex items-center gap-1 p-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            setRequested(true);
            setExpanded(!expanded);
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <FilesIcon className="size-4 text-muted-foreground" />
          <span className="truncate font-medium">{gt`Changes`}</span>
          <span className="rounded-md bg-muted px-1.5 tabular-nums">{count}</span>
          {complete ? <ChangeCounts additions={additions} deletions={deletions} /> : null}
          <ChevronDownIcon
            className={cn("ms-auto size-3.5 text-muted-foreground", expanded && "rotate-180")}
          />
        </button>
        {totals.count || supplemental.some((file) => !file.previewOnly) ? (
          <Button variant="ghost" size="xs" onClick={() => open()}>
            {gt`Open diff`}
            <ArrowUpRightIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>
      {expanded ? (
        <div className="max-h-60 overflow-auto border-t p-1">
          {rootFiles.map((file) => fileRow(file.path, absoluteDiffPath(file.path, root), file))}
          {repositories.map((repo) =>
            repo.files.map((file) =>
              fileRow(
                repositoryFilePath(repo.relativePath ?? repo.name, file.path),
                absoluteDiffPath(file.path, repo.cwd),
                file,
              ),
            ),
          )}
          {supplemental.map(({ path, stats, previewOnly }) =>
            previewOnly ? <RemoteWrite key={path} path={path} /> : fileRow(path, path, stats),
          )}
          {(summary?.filesTotal && hasLineChanges(summary.filesTotal)) ||
          repositories.some((repo) => repo.filesTotal) ? (
            <Button variant="ghost" size="xs" onClick={() => open()}>{gt`Show more`}</Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      {row.message.runId && !row.message.streaming ? (
        <TurnChangesCard runId={row.message.runId} summary={row.turnChanges} />
      ) : null}
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        alwaysVisible
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-xs tabular-nums transition-opacity duration-200",
        alwaysVisible
          ? "opacity-100"
          : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100",
        className,
      )}
    >
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <AssistantStatusBadge status={projectedItem.item.status} />
      ) : null}
      <AssistantCopyButton
        message={message}
        showCopyButton={showCopyButton}
        streaming={copyStreaming}
      />
      {projectedItem?.item.type === "assistant_message" ? (
        <AssistantForkButton projectedItem={projectedItem} />
      ) : null}
      {!message.streaming && projectedItem ? (
        <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
      ) : null}
      {!copyStreaming && message.text?.trim() && (
        <ReadAloudButton id={`${ctx.routeThreadKey}:${message.id}`} text={message.text} />
      )}
      {!message.streaming && (
        <SharedTooltipTrigger
          render={<p className="text-muted-foreground text-xs tabular-nums" />}
          label={formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(message.updatedAt, ctx.timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      )}
    </div>
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const opening = captureAssistantMessageOpening(source ?? null, message.text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        subagents: readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={reply}
          aria-label={gt`Reply to this response`}
        />
      }
      label={
        <>
          <T>Reply to this response</T>
        </>
      }
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

function AssistantStatusBadge({ status }: { status: string }) {
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {status}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
        findActive={ctx.findActive}
        citationSource={{
          messageId: MessageId.make(row.id),
          ...(ctx.threadRef ? { threadRef: ctx.threadRef } : {}),
          itemKey: row.id,
          request: ctx.citationRequest,
          listRef: ctx.listRef,
        }}
      />
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="html-preview-lane min-w-0 px-1">
      <HtmlRenderFrame
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef ?? undefined}
        onFullscreenChange={onFullscreenChange}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);

  return (
    <div className="min-w-0 px-1">
      <McpAppFrame
        key={row.mcpApp.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={row.sourceThreadId}
        conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
        itemId={row.itemId}
        revision={row.revision}
        app={row.mcpApp}
        onSendMessage={ctx.onSendAppMessage}
        awaitingUser={awaitingUser}
        onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
      />
    </div>
  );
}
