import type { GitStatus, GitStatusEntry } from "@pierre/trees";
import type { ProjectEntry, VcsStatusResult } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

const priority = { ignored: 0, untracked: 1, added: 2, renamed: 3, modified: 4, deleted: 5 };

// Compute ancestors from the whole worktree, even when their children haven't been listed.
export function worktreeStatuses(cwd: string, tree: VcsStatusResult["workingTree"] | undefined) {
  const statuses = new Map<string, GitStatus>();
  const newFolders = new Set<string>();
  if (!tree) return { statuses, newFolders };
  const relative = workspaceRelativeFilePath(cwd, tree.rootPath ?? cwd);
  if (relative === null) return { statuses, newFolders };
  const prefix = relative === "." ? "" : relative.replace(/\/+$/, "") + "/";
  for (const file of tree.files) {
    if (!file.path.startsWith(prefix)) continue;
    const path = file.path.slice(prefix.length);
    if (!path) continue;
    const status = file.status ?? (path.endsWith("/") ? "untracked" : "modified");
    statuses.set(path, status);
    if (status === "untracked" && path.endsWith("/")) newFolders.add(path);
    for (
      let slash = path.lastIndexOf("/", path.length - 2);
      slash > 0;
      slash = path.lastIndexOf("/", slash - 1)
    ) {
      const folder = path.slice(0, slash + 1);
      const previous = statuses.get(folder);
      if (previous && priority[previous] >= priority[status]) break;
      statuses.set(folder, status);
    }
  }
  return { statuses, newFolders };
}

export function fileTreeGitStatus(
  entries: readonly ProjectEntry[],
  { statuses, newFolders }: ReturnType<typeof worktreeStatuses>,
) {
  const result: GitStatusEntry[] = [];
  for (const entry of entries) {
    const path = entry.kind === "directory" ? entry.path + "/" : entry.path;
    let status = entry.ignored ? ("ignored" as const) : statuses.get(path);
    // Git reports a new directory as a single trailing-slash entry.
    if (!status && newFolders.size) {
      for (
        let slash = path.lastIndexOf("/", path.length - 2);
        slash > 0;
        slash = path.lastIndexOf("/", slash - 1)
      ) {
        if (newFolders.has(path.slice(0, slash + 1))) {
          status = "untracked";
          break;
        }
      }
    }
    if (status) result.push({ path, status });
  }
  return result;
}
