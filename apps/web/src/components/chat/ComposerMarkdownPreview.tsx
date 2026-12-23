import { T, useGT } from "gt-react";
import { BookOpenIcon } from "lucide-react";
import type { RefObject } from "react";

import ChatMarkdown from "../ChatMarkdown";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import {
  ComposerContextRecordsContext,
  ComposerContextReferenceChip,
  type ComposerDraftContextRecords,
} from "../composerContextPresentation";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { composerFloatingLayerProps } from "./composerEventScope";

const extensions = { userMessage: true, leadingWhitespace: true };

export function ComposerMarkdownPreview({
  text,
  cwd,
  records,
  editorRef,
}: {
  text: string;
  cwd: string | undefined;
  records: ComposerDraftContextRecords;
  editorRef: RefObject<ComposerPromptEditorHandle | null>;
}) {
  const gt = useGT();
  const label = gt`Markdown preview`;
  return (
    <Dialog>
      <SharedTooltipTrigger
        label={label}
        render={
          <DialogTrigger
            render={<Button type="button" variant="ghost" size="icon-sm" aria-label={label} />}
          />
        }
      >
        <BookOpenIcon />
      </SharedTooltipTrigger>
      <DialogPopup
        {...composerFloatingLayerProps}
        className="max-h-[85dvh] max-w-3xl"
        finalFocus={() => {
          editorRef.current?.focus();
          return false;
        }}
      >
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {text.trim() ? (
            <ComposerContextRecordsContext value={records}>
              <ChatMarkdown
                text={text}
                cwd={cwd}
                className="user-message-markdown chat-message-body"
                lineBreaks
                parseRawHtml={false}
                extensions={extensions}
                renderContextReference={(reference) => (
                  <ComposerContextReferenceChip {...reference} />
                )}
              />
            </ComposerContextRecordsContext>
          ) : (
            <p className="text-sm text-muted-foreground">
              <T>Nothing to preview.</T>
            </p>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
