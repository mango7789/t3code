import type { DesktopSshFilePreview } from "@t3tools/contracts";
import { useState, type ComponentProps } from "react";
import { useGT, useMessages } from "gt-react";
import type { MarkdownFileLinkMeta } from "../../markdown-links";
import { useRightPanelStore } from "../../rightPanelStore";
import { previewFailureText } from "../files/previewFailureMessages";
import { MarkdownFileLink } from "./MarkdownFileLink";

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
  const [directory, setDirectory] = useState(false);
  const open = async () => {
    const read = window.desktopBridge?.previewSshFile;
    if (!read || preview === "loading") return;
    setPreview("loading");
    try {
      const result = await read(meta.filePath, localPath, meta.sshHost);
      if ((result?.kind === "file" || result?.kind === "directory") && link.threadRef) {
        setDirectory(result.kind === "directory");
        const path = result.path.split("/").map(encodeURIComponent).join("/");
        useRightPanelStore
          .getState()
          .openFile(
            link.threadRef,
            `ssh://${result.host}${path}`,
            meta.line,
            "kept",
            result.kind === "file" ? result.text : result,
          );
        setPreview(null);
        return;
      }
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
        label={
          preview === "loading"
            ? gt`Loading`
            : meta.sshHost
              ? `${meta.sshHost} · ${link.label}`
              : link.label
        }
        environmentId={null}
        href={meta.targetPath}
        targetPath={meta.targetPath}
        iconPath={meta.filePath}
        directory={directory || meta.filePath.endsWith("/")}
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
      {preview && preview !== "loading" && preview.kind === "error" ? (
        <span role="alert" className="ms-1 text-xs text-destructive-foreground">
          {preview.code === "no-hosts"
            ? gt`Failed to discover SSH hosts.`
            : previewFailureText({ code: preview.code, message: "" }, messages)}
        </span>
      ) : null}
    </>
  );
}
