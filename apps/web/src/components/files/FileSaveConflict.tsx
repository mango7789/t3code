import { PROJECT_COMPARISON_MAX_BYTES, type ProjectReadFileResult } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Download, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FileComparisonContents } from "./FileComparison";
import { useComparisonFileQuery } from "./projectFilesQueryState";
import {
  resolveFileSaveConflict,
  type FilePendingListener,
  type FileSaveTarget,
} from "./fileSaveSessions";

function downloadDraft(view: Window, draft: ProjectReadFileResult) {
  const link = view.document.createElement("a");
  const url = URL.createObjectURL(new Blob([draft.contents], { type: "text/plain;charset=utf-8" }));
  link.href = url;
  link.download = draft.relativePath.split(/[\\/]/).at(-1) || "draft.txt";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function FileSaveConflict({
  target,
  draft,
  disk: preview,
  canWrite,
  pending: reading,
  refresh,
  onPendingChange,
  onResolved,
}: {
  target: FileSaveTarget;
  draft: ProjectReadFileResult;
  disk: ProjectReadFileResult | null;
  canWrite: boolean;
  pending: boolean;
  refresh: () => void;
  onPendingChange: FilePendingListener;
  onResolved: () => void;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const wide = useMediaQuery("md");
  const [open, setOpen] = useState(false);
  const name = target.relativePath;
  // Only fetch the larger disk copy when the user actually opens the comparison.
  const needsFull = preview?.truncated && preview.byteLength <= PROJECT_COMPARISON_MAX_BYTES;
  const review = useComparisonFileQuery(
    target.environmentId,
    target.cwd,
    open && needsFull ? name : null,
  );
  const disk = open && needsFull ? review.conflictingFile : preview;
  const pending = reading || review.isPending;
  const available = disk && !disk.truncated;
  const overwriteVersion =
    canWrite && available && !disk.readOnly ? disk.contentVersion : undefined;
  const resolve = async (choice: { discard: true } | { overwriteVersion: string }) => {
    const consequence =
      "discard" in choice ? gt`Discard unsaved changes?` : gt`Overwrite the changes on disk?`;
    if (!(await requestConfirmDialog(consequence, { title: name, variant: "destructive" }, view)))
      return;
    const resolved = resolveFileSaveConflict(target, draft, choice, onPendingChange);
    if (!resolved || "discard" in choice) refresh();
    if (resolved) onResolved();
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-warning/10 px-3 py-1.5 text-xs">
      <div role="status" className="flex min-w-0 flex-1 items-center gap-2">
        <TriangleAlert className="size-3.5 shrink-0 text-warning-foreground" />
        <span>{gt`File changed on disk. Autosave paused.`}</span>
      </div>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next && !needsFull) refresh();
          setOpen(next);
        }}
      >
        <DialogTrigger
          render={<Button variant="outline" size="xs" />}
        >{gt`Review changes`}</DialogTrigger>
        <DialogPopup className={available ? "max-h-[80dvh] max-w-5xl overflow-hidden" : ""}>
          <DialogHeader>
            <DialogTitle className="me-8">
              <SharedTooltipTrigger label={name} render={<span className="block truncate" />}>
                {name}
              </SharedTooltipTrigger>
            </DialogTitle>
            <DialogDescription>
              {pending
                ? gt`Loading…`
                : available
                  ? gt`Disk → Draft`
                  : disk?.truncated
                    ? gt`File too large to compare`
                    : gt`The disk copy is unavailable.`}
            </DialogDescription>
          </DialogHeader>
          {open && available ? (
            disk.contents === draft.contents ? (
              <div
                role="status"
                className="m-auto text-sm text-muted-foreground"
              >{gt`Files are identical`}</div>
            ) : (
              <FileComparisonContents
                before={{ name, contents: disk.contents }}
                after={{ name, contents: draft.contents }}
                unified={!wide}
              />
            )
          ) : null}
          <DialogFooter>
            <Button
              variant="ghost"
              className="sm:me-auto"
              onClick={() => downloadDraft(view, draft)}
            >
              <Download />
              {gt`Download draft`}
            </Button>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => void resolve({ discard: true })}
            >
              {available ? gt`Use disk version` : gt`Discard draft`}
            </Button>
            {overwriteVersion ? (
              <Button
                onClick={() => void resolve({ overwriteVersion })}
              >{gt`Save draft to disk`}</Button>
            ) : !available ? (
              <Button
                disabled={pending}
                onClick={needsFull ? review.refresh : refresh}
              >{gt`Retry`}</Button>
            ) : null}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
