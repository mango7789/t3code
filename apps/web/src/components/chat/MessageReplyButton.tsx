import type { TurnItemId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ReplyIcon } from "lucide-react";
import { use } from "react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { readResponseSubagents } from "../../state/entities";
import type { ChatMessage } from "../../types";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TimelineRowCtx } from "./timelineRowContext";

export function MessageReplyButton({
  message,
  itemId,
}: {
  message: ChatMessage;
  itemId: TurnItemId;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const view = useOwnerWindow();
  const user = message.role === "user";
  const label = user ? gt`Reply to this message` : gt`Reply to this response`;
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...view.document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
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
        citation: {
          version: 1,
          ...(user ? { role: "user" } : {}),
          ...threadRef,
          messageId: message.id,
          ...opening,
        },
        itemId,
        subagents: user ? [] : readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button type="button" size="xs" variant="ghost-muted" onClick={reply} aria-label={label} />
      }
      label={label}
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}
