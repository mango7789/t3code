import type { DesktopSshFilePreview } from "@t3tools/contracts";
import { lazy, Suspense, useState, type ComponentProps } from "react";
import { useGT, useMessages } from "gt-react";
import type { MarkdownFileLinkMeta } from "../../markdown-links";
import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogDescription } from "../ui/dialog";
import { previewFailureText } from "../files/previewFailureMessages";
import { MarkdownFileLink } from "./MarkdownFileLink";

const LargeTextViewer = lazy(() => import("../files/LargeTextViewer"));

export function SshFileLink({
  meta,
  localPath,
  onLocal,
  ...link
}: Pick<
  ComponentProps<typeof MarkdownFileLink>,
  "threadRef" | "spoken" | "copyMarkdown" | "theme" | "label" | "children"
> & {
  meta: MarkdownFileLinkMeta;
  localPath: string | null;
  onLocal: (path: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [preview, setPreview] = useState<DesktopSshFilePreview | "loading">(null);
  const open = async () => {
    const read = window.desktopBridge?.previewSshFile;
    if (!read || preview !== null) return;
    setPreview("loading");
    try {
      const result = await read(meta.filePath, localPath);
      if (result?.kind === "local") {
        setPreview(null);
        if (localPath) onLocal(localPath);
      } else {
        setPreview(result);
      }
    } catch {
      setPreview({ kind: "error", code: "read-failed" });
    }
  };
  return (
    <>
      <MarkdownFileLink
        {...link}
        label={preview === "loading" ? gt`Loading` : link.label}
        environmentId={null}
        href={meta.targetPath}
        targetPath={meta.targetPath}
        iconPath={meta.filePath}
        workspaceRelativePath={null}
        panelPath={meta.filePath}
        line={meta.line}
        openInEditorMenuLabel="SSH"
        onOpenInPanel={() => void open()}
        resolveCopyPaths={async () => ({
          fullPath: meta.targetPath,
          relativePath: meta.targetPath,
        })}
        resolveDragPath={async () => meta.filePath}
      />
      {preview !== null && preview !== "loading" && preview.kind !== "local" ? (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) setPreview(null);
          }}
        >
          <DialogPopup className="max-w-5xl">
            <DialogHeader>
              <DialogTitle>
                {preview.kind === "file" ? preview.host : "SSH"} · {meta.basename}
              </DialogTitle>
              <DialogDescription>{meta.targetPath}</DialogDescription>
            </DialogHeader>
            {preview.kind === "file" ? (
              <div className="flex h-[70vh] min-h-0 flex-col overflow-hidden">
                <Suspense fallback={gt`Loading`}>
                  <LargeTextViewer
                    name={meta.basename}
                    text={preview.text}
                    delimiter={null}
                    revealLine={meta.line ?? null}
                  />
                </Suspense>
              </div>
            ) : (
              <div role="alert" className="px-6 pb-6 text-sm text-destructive-foreground">
                {preview.code === "no-hosts"
                  ? gt`Failed to discover SSH hosts.`
                  : previewFailureText({ code: preview.code, message: "" }, messages)}
              </div>
            )}
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
