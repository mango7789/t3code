import type { GitStatus, GitStatusEntry } from "@pierre/trees";
import type { ProjectEntry, VcsStatusResult } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

export const fileBadges = {
  modified: { code: "M", color: "light-dark(#895503, #e2c08d)" },
  added: { code: "A", color: "light-dark(#587c0c, #81b88b)" },
  untracked: { code: "U", color: "light-dark(#007100, #73c991)" },
  deleted: { code: "D", color: "light-dark(#ad0707, #ff8074)" },
  renamed: { code: "R", color: "light-dark(#007100, #73c991)" },
};

const priority = { ignored: 0, untracked: 1, added: 2, renamed: 3, modified: 4, deleted: 5 };

type WorkingTree = VcsStatusResult["workingTree"];
const indexes = new WeakMap<
  WorkingTree,
  {
    cwd: string;
    statuses: ReadonlyMap<string, GitStatus>;
    newFolders: ReadonlySet<string>;
  }
>();

// Compute ancestors from the whole worktree, even when their children haven't been listed.
export function worktreeStatuses(cwd: string, tree: WorkingTree | undefined) {
  const cached = tree && indexes.get(tree);
  if (cached?.cwd === cwd) return cached;
  const statuses = new Map<string, GitStatus>();
  const newFolders = new Set<string>();
  const index = { cwd, statuses, newFolders };
  if (!tree) return index;
  indexes.set(tree, index);
  const relative = workspaceRelativeFilePath(cwd, tree.rootPath ?? cwd);
  if (relative === null) return index;
  const prefix = relative === "." ? "" : relative.replace(/\/+$/, "") + "/";
  for (const file of tree.files) {
    if (file.path.endsWith("/") && prefix.startsWith(file.path)) newFolders.add("");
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
  return index;
}

export function fileStatusAt(
  path: string,
  { statuses, newFolders }: ReturnType<typeof worktreeStatuses>,
) {
  const status = statuses.get(path);
  if (status || !newFolders.size) return status;
  if (newFolders.has("")) return "untracked";
  // Git reports a new directory as a single trailing-slash entry.
  for (
    let slash = path.lastIndexOf("/", path.length - 2);
    slash > 0;
    slash = path.lastIndexOf("/", slash - 1)
  ) {
    if (newFolders.has(path.slice(0, slash + 1))) return "untracked";
  }
}

export function fileTreeGitStatus(
  entries: readonly ProjectEntry[],
  changes: ReturnType<typeof worktreeStatuses>,
) {
  const result: GitStatusEntry[] = [];
  for (const entry of entries) {
    const path = entry.kind === "directory" ? entry.path + "/" : entry.path;
    const status = entry.ignored ? "ignored" : fileStatusAt(path, changes);
    if (status) result.push({ path, status });
  }
  return result;
}
