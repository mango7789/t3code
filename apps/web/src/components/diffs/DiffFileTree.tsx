import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import { T, useGT } from "gt-react";
import { ChevronsDownUpIcon, ChevronsUpDownIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import {
  PIERRE_TREE_UNSAFE_CSS,
  pierreTreeStyle,
  titleClippedPierreTreeRow,
} from "~/pierre-tree-theme";

import {
  areAllDirectoriesExpanded,
  setAllDirectoriesExpanded,
  subscribeOncePerTask,
} from "../files/fileTreeExpansion";
import { materialFolderIcon } from "../files/materialIcons";
import { Button } from "../ui/button";
import {
  compareDiffFileTreeEntries,
  createDiffFileTreeModelProjector,
  diffFileTreeAdditions,
  type DiffFileTreeEntry,
  type DiffFileTreeModel,
} from "./diffFileTree.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export type { DiffFileTreeEntry } from "./diffFileTree.logic";

// Session-only: a remounted tree with the same expansionKey collapses the folders it left collapsed,
// including folders from later diff pages once they load again.
const collapsedDirectoriesByExpansionKey = new Map<string, Set<string>>();

interface DiffFileTreeProps {
  readonly entries: ReadonlyArray<DiffFileTreeEntry>;
  readonly expansionKey?: string | undefined;
  readonly onSelectFile: (path: string) => void;
  readonly selectedPath?: string | null;
  readonly revealRequestId?: number;
  readonly ariaLabel: string;
  readonly headerAccessory?: ReactNode;
  readonly footer?: ReactNode;
  readonly className?: string;
}

function gitStatusEqual(
  left: ReadonlyArray<GitStatusEntry> | null,
  right: ReadonlyArray<GitStatusEntry>,
): boolean {
  if (left === right) return true;
  if (left === null || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.path !== b.path || a.status !== b.status) return false;
  }
  return true;
}

export function DiffFileTree({
  entries,
  expansionKey,
  onSelectFile,
  selectedPath = null,
  revealRequestId = 0,
  ariaLabel,
  headerAccessory,
  footer,
  className,
}: DiffFileTreeProps) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [projectModel] = useState(createDiffFileTreeModelProjector);
  const paths = entries.map((entry) => entry.path);
  const presented = projectModel(paths, resolvedTheme);
  const {
    paths: modelPaths,
    pathSet: modelPathSet,
    icons,
    directoryPaths,
    directoryPathSet,
    positions,
  } = presented;
  const [ordering] = useState(() => {
    let currentPositions: ReadonlyMap<string, number> = new Map();
    return {
      sort: compareDiffFileTreeEntries(() => currentPositions),
      update: (nextPositions: ReadonlyMap<string, number>) => {
        currentPositions = nextPositions;
      },
    };
  });
  const gitStatus: ReadonlyArray<GitStatusEntry> = entries.map((entry) => ({
    path: presented.modelPath(entry.path),
    status: entry.status,
  }));
  const syncingSelectionRef = useRef(false);
  const handledRevealRef = useRef<{
    path: string;
    revealRequestId: number;
  } | null>(null);
  const mountedPresentationRef = useRef<DiffFileTreeModel | null>(null);
  const appliedGitStatusRef = useRef<ReadonlyArray<GitStatusEntry> | null>(null);

  // The tree model keeps the first selection handler it was given.
  const handleSelectionChange = useStableCallback((selectedPaths: ReadonlyArray<string>) => {
    if (syncingSelectionRef.current) return;
    const modelPath = selectedPaths.at(-1);
    if (modelPath && modelPathSet.has(modelPath)) {
      onSelectFile(presented.selectionPath(modelPath));
    }
  });

  const { model } = useFileTree({
    density: "compact",
    flattenEmptyDirectories: true,
    initialExpansion: "open",
    renderRowDecoration: ({ item, row }) =>
      row.kind === "directory" ? { icon: materialFolderIcon(item.path, row.isExpanded) } : null,
    icons,
    onSelectionChange: handleSelectionChange,
    paths: [],
    search: false,
    sort: ordering.sort,
    unsafeCSS: PIERRE_TREE_UNSAFE_CSS,
  });
  // The folders shown under expansionKey that already have their saved state applied.
  const appliedDirectories = useRef<{ key: string; paths: ReadonlySet<string> } | null>(null);
  const rememberCollapsedDirectories = useStableCallback(() => {
    const applied = appliedDirectories.current;
    if (expansionKey === undefined || applied?.key !== expansionKey) return;
    // Folders not loaded right now keep their saved state.
    let collapsed = collapsedDirectoriesByExpansionKey.get(expansionKey);
    for (const path of applied.paths) {
      const directory = model.getItem(path);
      if (directory === null || !("isExpanded" in directory)) continue;
      if (directory.isExpanded()) {
        collapsed?.delete(path);
      } else {
        if (!collapsed) {
          collapsed = new Set();
          collapsedDirectoriesByExpansionKey.set(expansionKey, collapsed);
        }
        collapsed.add(path);
      }
    }
    if (collapsed?.size === 0) collapsedDirectoriesByExpansionKey.delete(expansionKey);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records folder collapses from the imperative Pierre file tree model
  useEffect(
    () => subscribeOncePerTask(model, rememberCollapsedDirectories),
    [model, rememberCollapsedDirectories],
  );
  const allDirectoriesExpanded = useSyncExternalStore(
    (listener) => subscribeOncePerTask(model, listener),
    () => areAllDirectoriesExpanded(model, directoryPaths),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes the icon set into the imperative Pierre file tree model
  useEffect(() => {
    model.setIcons(icons);
  }, [icons, model]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies path updates, ordering and git status to the imperative Pierre file tree model
  useEffect(() => {
    ordering.update(positions);
    const mounted = mountedPresentationRef.current;
    const pathsChanged = mounted?.paths !== modelPaths;
    if (pathsChanged) {
      mountedPresentationRef.current = presented;
      const additions = mounted && diffFileTreeAdditions(mounted, presented);
      if (mounted === null) {
        model.resetPaths(modelPaths);
      } else if (additions) {
        if (additions.length > 0) model.batch(additions);
      } else {
        // A reset can turn a file path into a directory. Carry selection and focus
        // through real paths so paging keeps the same file without revealing it again.
        const focusedPath = model.getFocusedPath();
        const nextFocusedPath =
          focusedPath === null ? null : presented.modelPath(mounted.selectionPath(focusedPath));
        const selectedPaths = model
          .getSelectedPaths()
          .map((path) => presented.modelPath(mounted.selectionPath(path)))
          .filter((path) => path.endsWith("/") || modelPathSet.has(path));
        const collapsedDirectories = directoryPaths.filter((path) => {
          const directory = model.getItem(path);
          return directory !== null && "isExpanded" in directory && !directory.isExpanded();
        });
        syncingSelectionRef.current = true;
        model.resetPaths(modelPaths);
        for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
        for (const path of selectedPaths) model.getItem(path)?.select();
        queueMicrotask(() => {
          syncingSelectionRef.current = false;
        });
        for (const path of collapsedDirectories) {
          const directory = model.getItem(path);
          if (directory !== null && "collapse" in directory) directory.collapse();
        }
        if (
          nextFocusedPath !== null &&
          (modelPathSet.has(nextFocusedPath) || directoryPathSet.has(nextFocusedPath))
        ) {
          model.focusPath(nextFocusedPath);
        }
      }
      if (expansionKey !== undefined) {
        const applied = appliedDirectories.current;
        const shown = applied?.key === expansionKey ? applied.paths : undefined;
        const collapsed = collapsedDirectoriesByExpansionKey.get(expansionKey);
        for (const path of directoryPaths) {
          if (shown?.has(path)) continue;
          const directory = model.getItem(path);
          if (directory === null || !("expand" in directory)) continue;
          if (collapsed?.has(path)) directory.collapse();
          else directory.expand();
        }
        appliedDirectories.current = { key: expansionKey, paths: directoryPathSet };
      }
    }
    if (pathsChanged || !gitStatusEqual(appliedGitStatusRef.current, gitStatus)) {
      appliedGitStatusRef.current = gitStatus;
      model.setGitStatus(gitStatus);
    }
  }, [
    directoryPathSet,
    directoryPaths,
    expansionKey,
    gitStatus,
    model,
    modelPathSet,
    modelPaths,
    ordering,
    positions,
    presented,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expands ancestors, selects and scrolls to the requested file in the Pierre tree model
  useEffect(() => {
    if (selectedPath === null) {
      handledRevealRef.current = null;
      return;
    }
    const modelPath = presented.modelPath(selectedPath);
    const item = model.getItem(modelPath);
    if (item === null || item.isDirectory()) {
      handledRevealRef.current = null;
      return;
    }
    const handled = handledRevealRef.current;
    if (handled?.path === selectedPath && handled.revealRequestId === revealRequestId) {
      return;
    }
    handledRevealRef.current = { path: selectedPath, revealRequestId };
    syncingSelectionRef.current = true;
    for (const path of model.getSelectedPaths()) {
      if (path !== modelPath) model.getItem(path)?.deselect();
    }
    let ancestor = "";
    for (const segment of modelPath.split("/").slice(0, -1)) {
      ancestor += `${segment}/`;
      const directory = model.getItem(ancestor);
      if (directory !== null && "expand" in directory) directory.expand();
    }
    item.select();
    model.scrollToPath(modelPath, { offset: "nearest" });
    queueMicrotask(() => {
      syncingSelectionRef.current = false;
    });
  }, [model, presented, revealRequestId, selectedPath]);

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col bg-background", className)}>
      <div
        className="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2 text-xs text-muted-foreground in-data-[preview-panel-mode=inline]:mb-3 in-data-[preview-panel-mode=inline]:h-7 in-data-[preview-panel-mode=inline]:min-h-7 in-data-[preview-panel-mode=inline]:border-b-transparent"
        data-surface-subheader
      >
        <span className="px-1 font-medium text-foreground">
          <T>Files</T>
        </span>
        <span className="ml-auto tabular-nums">{entries.length}</span>
        {headerAccessory}
        {directoryPaths.length > 0 ? (
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={
                  allDirectoriesExpanded ? gt`Collapse all folders` : gt`Expand all folders`
                }
                onClick={() =>
                  setAllDirectoriesExpanded(model, directoryPaths, !allDirectoriesExpanded)
                }
              />
            }
            label={allDirectoriesExpanded ? gt`Collapse all folders` : gt`Expand all folders`}
          >
            {allDirectoriesExpanded ? (
              <ChevronsDownUpIcon className="size-3.5" />
            ) : (
              <ChevronsUpDownIcon className="size-3.5" />
            )}
          </SharedTooltipTrigger>
        ) : null}
      </div>
      <FileTree
        model={model}
        aria-label={ariaLabel}
        onClickCapture={(event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          // Pierre emits no change for its sole selected row; read before the click to avoid double reveals.
          const selected = model.getSelectedPaths();
          const path = selected.length === 1 ? selected[0] : undefined;
          if (!path || !modelPathSet.has(path)) return;
          const clickedSelectedRow = event.nativeEvent
            .composedPath()
            .some(
              (node) => node instanceof HTMLElement && node.getAttribute("data-item-path") === path,
            );
          if (clickedSelectedRow) onSelectFile(presented.selectionPath(path));
        }}
        className="min-h-0 flex-1 overflow-hidden"
        style={pierreTreeStyle(resolvedTheme)}
        onPointerOver={titleClippedPierreTreeRow}
      />
      {footer}
    </div>
  );
}
