import { useStableCallback } from "~/hooks/useStableCallback";
import type { EnvironmentId } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { diffLines } from "diff";
import { useEffect, useState } from "react";
import { useEnvironmentQueryData } from "~/state/query";
import { reviewEnvironment } from "~/state/review";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsEnvironment } from "~/state/vcs";
import { fileStatusAt, worktreeStatuses } from "./fileTreeGitStatus";
import type { FileCommentLineAnnotation } from "./fileCommentAnnotations";

export interface ChangeBlock {
  kind: "added" | "modified" | "deleted";
  start: number;
  end: number;
  before: string;
  after: string;
}

const markedBlocks = new WeakMap<HTMLButtonElement, ChangeBlock>();

function blocksFor(base: string, current: string) {
  const blocks: ChangeBlock[] = [];
  const parts = diffLines(base, current, {
    stripTrailingCr: true,
    timeout: 30,
    maxEditLength: 5000,
  });
  if (!parts) return blocks;
  let line = 1;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!part.added && !part.removed) {
      line += part.count;
      continue;
    }
    const before = part.removed ? part.value : "";
    const next = parts[i + 1];
    const added = part.added ? part : next?.added ? parts[++i] : undefined;
    const count = added?.count ?? 0;
    const start = count ? line : Math.max(1, line - 1);
    blocks.push({
      kind: !added ? "deleted" : before ? "modified" : "added",
      start,
      end: count ? line + count - 1 : start,
      before,
      after: added?.value ?? "",
    });
    line += count;
  }
  return blocks;
}

export function useGitGutter(
  environmentId: EnvironmentId,
  cwd: string,
  path: string,
  text: string,
) {
  const data = useEnvironmentQueryData(
    text.length > 500_000
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: { cwd, includeRemote: false, omitWorkingTreeFiles: false },
        }),
  );
  const root = data?.workingTree.rootPath ?? cwd;
  const folder = workspaceRelativeFilePath(cwd, root);
  const file = folder === "." ? path : folder + "/" + path;
  const status = data && fileStatusAt(path, worktreeStatuses(cwd, data.workingTree));
  const fresh = status === "added" || status === "untracked";
  const head = data?.headSha ?? null;
  const key =
    status && status !== "ignored" && !fresh && folder !== null
      ? JSON.stringify([environmentId, root, file, head])
      : null;
  const read = useStableCallback(
    useAtomCommand(reviewEnvironment.diffFileContents, { reportFailure: false }),
  );
  const [loaded, setLoaded] = useState<{ key: string; text: string } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load the Git baseline only when the open path or revision changes
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    void read(
      {
        environmentId,
        input: {
          cwd: root,
          sourceKind: "working-tree",
          changeType: "change",
          baseRef: head,
          headRef: null,
          oldPath: file,
          newPath: file,
        },
      },
      { signal: controller.signal },
    ).then((result) => {
      if (!controller.signal.aborted && result._tag === "Success")
        setLoaded({ key, text: result.value.oldContents });
    });
    return () => controller.abort();
  }, [key, environmentId, root, file, head, read]);
  const base = fresh
    ? ""
    : loaded?.key === key && loaded.text.length <= 500_000
      ? loaded.text
      : null;
  const [blocks, setBlocks] = useState<ChangeBlock[]>([]);
  const [opened, setOpened] = useState<ChangeBlock | null>(null);
  const idle = base === null && !blocks.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounce line comparisons during typing and close stale changes
  useEffect(() => {
    if (idle) return;
    const timer = setTimeout(() => {
      setOpened(null);
      setBlocks(base === null ? [] : blocksFor(base, text));
    }, 100);
    return () => clearTimeout(timer);
  }, [base, text, idle]);
  const decorate = (host: HTMLElement) => {
    const shadow = host.shadowRoot;
    if (!shadow) return;
    if (!blocks.length) {
      for (const marker of shadow.querySelectorAll("[data-git-mark]")) marker.remove();
      return;
    }
    // Mounted gutter cells are ordered, even for a virtualized file.
    let index = 0;
    for (const cell of shadow.querySelectorAll<HTMLElement>("[data-column-number]")) {
      const line = Number(cell.dataset.columnNumber);
      while (index < blocks.length && blocks[index]!.end < line) index++;
      const candidate = blocks[index];
      const block = candidate && candidate.start <= line ? candidate : undefined;
      const old = cell.querySelector<HTMLButtonElement>("[data-git-mark]");
      if (!block) {
        old?.remove();
        continue;
      }
      const expanded = String(block === opened);
      if (old && markedBlocks.get(old) === block) {
        if (old.ariaExpanded !== expanded) old.ariaExpanded = expanded;
        continue;
      }
      const mark = old ?? cell.ownerDocument.createElement("button");
      markedBlocks.set(mark, block);
      mark.type = "button";
      mark.dataset.gitMark = block.kind;
      mark.setAttribute("aria-label", `+ / − L${block.start}–${block.end}`);
      mark.ariaExpanded = expanded;
      mark.onpointerdown = mark.onmousedown = (event) => {
        event.stopPropagation();
        event.preventDefault();
      };
      mark.onclick = (event) => {
        event.stopPropagation();
        setOpened((prev) => (prev === block ? null : block));
      };
      if (!old) cell.append(mark);
    }
  };
  return { opened, decorate, blocks };
}

export function withChangeBlock(
  annotations: FileCommentLineAnnotation[],
  block: ChangeBlock | null,
) {
  if (!block || annotations.some((item) => item.lineNumber === block.end)) return annotations;
  return [...annotations, { lineNumber: block.end, metadata: { entries: [] } }].sort(
    (a, b) => a.lineNumber - b.lineNumber,
  );
}

export function InlineChange({ block }: { block: ChangeBlock }) {
  return (
    <div className="max-h-64 overflow-auto border-y border-border font-mono text-xs leading-5 select-text">
      {block.before && (
        <pre className="whitespace-pre-wrap break-all bg-destructive/15 px-3 text-foreground">
          {block.before.replace(/\n$/, "").replace(/^/gm, "− ")}
        </pre>
      )}
      {block.after && (
        <pre className="whitespace-pre-wrap break-all bg-success/15 px-3 text-foreground">
          {block.after.replace(/\n$/, "").replace(/^/gm, "+ ")}
        </pre>
      )}
    </div>
  );
}
