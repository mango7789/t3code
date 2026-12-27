import { diffFileTreePositions } from "@t3tools/client-runtime/diff-file-order";
import type { FileDiffMetadata } from "@pierre/diffs";
import type {
  FileTreeBatchOperation,
  FileTreeIconConfig,
  FileTreeSortComparator,
  GitStatus,
} from "@pierre/trees";

import { resolveFileDiffPath } from "~/lib/diffRendering";
import { basenameOfPath } from "~/pierre-icons";

import { materialFileIcon, materialTreeIcons } from "../files/materialIcons";

export interface DiffFileTreeEntry {
  readonly path: string;
  readonly status: GitStatus;
}

function toGitStatus(file: FileDiffMetadata): GitStatus {
  switch (file.type) {
    case "new":
      return "added";
    case "deleted":
      return "deleted";
    case "rename-pure":
    case "rename-changed":
      return "renamed";
    case "change":
      return "modified";
  }
}

export function diffFileTreeEntries(
  files: ReadonlyArray<FileDiffMetadata>,
): ReadonlyArray<DiffFileTreeEntry> {
  const statusByPath = new Map<string, GitStatus>();
  for (const file of files) {
    const path = resolveFileDiffPath(file);
    const status = toGitStatus(file);
    const previous = statusByPath.get(path);
    statusByPath.set(path, previous === undefined || previous === status ? status : "modified");
  }
  return [...statusByPath].map(([path, status]) => ({ path, status }));
}

// Pierre cannot store a file and a directory at the same path. Give only those
// files an invisible suffix, keeping real paths at the diff/viewer boundary.
export function diffFileTreeModel(paths: ReadonlyArray<string>, theme: "light" | "dark" = "dark") {
  const positions = diffFileTreePositions(paths);
  const directoryPaths: string[] = [];
  for (const path of positions.keys()) {
    if (path.endsWith("/")) directoryPaths.push(path);
  }
  const icons = materialTreeIcons(theme, [...paths, ...directoryPaths]);
  let occupiedNames: Set<string> | undefined;
  const selectionByModelPath = new Map<string, string>();
  const modelBySelectionPath = new Map<string, string>();
  const byFileName: FileTreeIconConfig["byFileName"] = {};
  const modelPaths = paths.map((path) => {
    if (!positions.has(`${path}/`)) return path;
    // Icon overrides match basenames case-insensitively, so aliases must also avoid
    // real names in other directories, including names that already contain the suffix.
    occupiedNames ??= new Set(paths.flatMap((part) => part.toLowerCase().split("/")));
    let modelPath = path;
    do {
      modelPath += "\u200b";
    } while (occupiedNames.has(basenameOfPath(modelPath).toLowerCase()));
    occupiedNames.add(basenameOfPath(modelPath).toLowerCase());
    selectionByModelPath.set(modelPath, path);
    modelBySelectionPath.set(path, modelPath);
    byFileName[basenameOfPath(modelPath)] = materialFileIcon(path);
    return modelPath;
  });
  const resolvedPaths = modelBySelectionPath.size === 0 ? paths : modelPaths;
  return {
    paths: resolvedPaths,
    pathSet: new Set(resolvedPaths),
    positions: modelBySelectionPath.size === 0 ? positions : diffFileTreePositions(modelPaths),
    directoryPaths,
    directoryPathSet: new Set(directoryPaths),
    selectionPath: (modelPath: string) => selectionByModelPath.get(modelPath) ?? modelPath,
    modelPath: (path: string) => modelBySelectionPath.get(path) ?? path,
    icons:
      modelBySelectionPath.size === 0
        ? icons
        : { ...icons, byFileName: { ...icons.byFileName, ...byFileName } },
  };
}

export type DiffFileTreeModel = ReturnType<typeof diffFileTreeModel>;

export function createDiffFileTreeModelProjector() {
  let previousPaths: ReadonlyArray<string> | undefined;
  let previousTheme: "light" | "dark" | undefined;
  let previousModel: DiffFileTreeModel | undefined;
  return (paths: ReadonlyArray<string>, theme: "light" | "dark" = "dark"): DiffFileTreeModel => {
    if (
      previousModel !== undefined &&
      previousTheme === theme &&
      previousPaths !== undefined &&
      previousPaths.length === paths.length &&
      previousPaths.every((path, index) => path === paths[index])
    ) {
      return previousModel;
    }
    previousPaths = paths;
    previousTheme = theme;
    previousModel = diffFileTreeModel(paths, theme);
    return previousModel;
  };
}

export function compareDiffFileTreeEntries(
  getPositions: () => ReadonlyMap<string, number>,
): FileTreeSortComparator {
  return (left, right) => {
    const positions = getPositions();
    return (
      (positions.get(left.path) ?? Number.MAX_SAFE_INTEGER) -
        (positions.get(right.path) ?? Number.MAX_SAFE_INTEGER) ||
      left.depth - right.depth ||
      left.path.localeCompare(right.path)
    );
  };
}

// A reordered or shortened list needs a reset. Appended pages keep the old
// directory prefix, with each new parent already listed before its children.
export function diffFileTreeAdditions(
  previous: ReturnType<typeof diffFileTreeModel>,
  next: ReturnType<typeof diffFileTreeModel>,
): FileTreeBatchOperation[] | null {
  if (!previous.paths.every((path, index) => next.paths[index] === path)) return null;
  const updates: FileTreeBatchOperation[] = [];
  for (const path of next.directoryPaths.slice(previous.directoryPaths.length)) {
    updates.push({ type: "add", path });
  }
  for (const path of next.paths.slice(previous.paths.length)) {
    if (!previous.positions.has(path)) updates.push({ type: "add", path });
  }
  return updates;
}
