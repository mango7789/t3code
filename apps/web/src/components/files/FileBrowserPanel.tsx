import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { contextMenuSourceOf } from "../../contextMenuSource";

import type {
  ContextMenuItem as TreeContextMenuItem,
  ContextMenuOpenContext as TreeContextMenuOpenContext,
  FileTree as FileTreeModel,
} from "@pierre/trees";
import type { ContextMenuSource, EnvironmentId, ProjectEntry } from "@t3tools/contracts";
import { FileTree, useFileTree, useFileTreeSearch, useFileTreeSelector } from "@pierre/trees/react";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { T, useGT, useMessages } from "gt-react";
import { Undo2 } from "lucide-react";
import { type Ref, useContext, useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupInput } from "~/components/ui/input-group";
import { toastManager } from "~/components/ui/toast";
import { useComposerHandleContext } from "~/composerHandleContext";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { useWorkspaceMutationRefresh } from "~/hooks/useWorkspaceMutationRefresh";
import { useFileContextMenu, type FileContextMenuAction } from "~/fileContextMenu";
import { readLocalApi } from "~/localApi";
import { materialFolderIcon, materialTreeIcons } from "./materialIcons";
import {
  PIERRE_TREE_UNSAFE_CSS,
  pierreTreeStyle,
  titleClippedPierreTreeRow,
} from "~/pierre-tree-theme";

import { FilePanelLayoutContext } from "./filePanelLayout";
import { useAtomValue } from "@effect/atom-react";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { isLocalEnvironmentDisabled } from "~/localEnvironment";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { joinHostPath } from "./filePath";
import { isMarkdownPreviewFile } from "./filePreviewMode";
import { createFileTreeDragMentionController } from "./fileTreeDragMention";
import {
  areAllDirectoriesExpanded,
  onlyChildren,
  readExpandedDirectories,
  subscribeOncePerTask,
  setAllDirectoriesExpanded,
  writeExpandedDirectories,
} from "./fileTreeExpansion";
import { buildFileTreePathUpdates, shouldRebuildFileTree } from "./fileTreePathReconciliation";
import { loadFileAncestors } from "./loadFileAncestors";
import { useDirectoryEntries } from "./useDirectoryEntries";
import { useFileDownload } from "./useFileDownload";
import { fileBadges, fileTreeGitStatus, worktreeStatuses } from "./fileTreeGitStatus";
import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";
import { useProjectPathSearch } from "~/state/queries";
import type { FileTabMode } from "~/rightPanelStore";
import { isMacPlatform } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { type PreviewAction, subscribePreviewAction } from "../preview/previewActionBus";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

const FILE_BROWSER_CSS =
  PIERRE_TREE_UNSAFE_CSS +
  `
  :host {
    ${Object.entries(fileBadges)
      .map(([status, badge]) => `--trees-git-${status}-color-override: ${badge.color};`)
      .join("\n")}
  }
  [data-item-section="spacing"] > [data-item-section="spacing-item"] {
    width: 12px;
    transform: translateX(2px);
  }
  [data-truncate-content="visible"] {
    text-overflow: clip;
  }
  [data-item-section="content"] {
    mask-image: linear-gradient(to right, black calc(100% - 10px), transparent);
  }
  [data-item-type="folder"] > [data-item-section="content"] {
    font-weight: 600;
  }
  @media (forced-colors: none) {
    :host {
      --trees-selected-bg-override: color-mix(in srgb, var(--primary) 14%, transparent);
      --trees-hover-bg-override: color-mix(in srgb, currentColor 6%, transparent);
      --trees-border-color-override: color-mix(in srgb, currentColor 22%, transparent);
    }
  }
  /* Pierre counts ignored children as changes. Only show our explicit aggregate. */
  [data-item-type="folder"] > [data-item-section="git"] {
    opacity: 1;
    color: var(--trees-item-git-status-color);
  }
  [data-item-type="folder"] > [data-item-section="git"] > span {
    display: none;
  }
  [data-item-type="folder"][data-item-git-status]:not([data-item-git-status="ignored"]) > [data-item-section="git"] > span {
    display: flex;
    font-size: 0;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
  }
`;

interface FileBrowserPanelProps {
  environmentId: EnvironmentId;
  cwd: string;
  projectName: string;
  selectedPath: string | null;
  selectedPathRevealId: number;
  onOpenFile: (relativePath: string, tabMode?: FileTabMode) => void;
  onOpenFilePreview?: (relativePath: string) => void;
  /** Host-folder entries use absolute paths. Avoid full traversal: disable expand-all and search only
   * loaded folders. */
  projectRoot?: string;
  onReturnToProject?: () => void;
  hostFolder?: boolean;
  onRefreshSelectedFile?: () => void;
  workspaceMutationId: string | null;
  answersPanelFind?: boolean;
}

function clearTreeSelection(model: FileTreeModel) {
  for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
}

function treePath(entry: ProjectEntry): string {
  return entry.kind === "directory" ? `${entry.path}/` : entry.path;
}

function FileSearchField({
  ref,
  ...props
}: {
  ariaLabel: string;
  name: string;
  onClose: () => void;
  onValueChange: (value: string) => void;
  ref: Ref<HTMLInputElement>;
  value: string;
}) {
  const gt = useGT();
  return (
    <InputGroup variant="ghost" className="h-7 min-w-0 flex-1">
      {/* Native search inputs clear on Escape even during IME composition. */}
      <InputGroupInput
        ref={ref}
        type="text"
        role="searchbox"
        name={props.name}
        size="sm"
        value={props.value}
        aria-label={props.ariaLabel}
        placeholder={gt`Search files`}
        data-workspace-focus-default
        spellCheck={false}
        onChange={(event) => props.onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229)
            return;
          event.preventDefault();
          event.stopPropagation();
          props.onClose();
          event.currentTarget.blur();
        }}
      />
    </InputGroup>
  );
}

function isRecentPointer(at: number) {
  return performance.now() - at < 1000;
}

function buildTreeEntries(
  directoryEntries: readonly ProjectEntry[],
  searchEntries: readonly ProjectEntry[],
) {
  const byPath = new Map<string, ProjectEntry>();
  for (const entry of directoryEntries) byPath.set(entry.path, entry);
  for (const entry of searchEntries) {
    if (!byPath.has(entry.path)) byPath.set(entry.path, entry);
    for (
      let slash = entry.path.indexOf("/");
      slash !== -1;
      slash = entry.path.indexOf("/", slash + 1)
    ) {
      const path = entry.path.slice(0, slash);
      if (!byPath.has(path)) byPath.set(path, { path, kind: "directory" });
    }
  }

  const entries =
    searchEntries.length || byPath.size !== directoryEntries.length
      ? [...byPath.values()]
      : directoryEntries;
  const treePaths = new Array<string>(entries.length);
  const directoryPaths: string[] = [];
  const expandableDirectoryPaths: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const path = treePath(entry);
    treePaths[i] = path;
    if (entry.kind !== "directory") continue;
    directoryPaths.push(path);
    // Expand all skips ignored folders like node_modules. They still open by hand.
    if (!entry.ignored) expandableDirectoryPaths.push(path);
  }
  return { entries, byPath, treePaths, directoryPaths, expandableDirectoryPaths };
}

// Pierre replaces a folder with its only child when it compacts their labels.
// Without a focus transfer it falls back to an ancestor or the first row.
function restoreFlattenedFolderFocus(
  model: FileTreeModel,
  path: string,
  entries: readonly ProjectEntry[],
) {
  // Resolve by path since other listings may have inserted rows above this one.
  const children = onlyChildren(entries);
  let target = path.slice(0, -1);
  let child = children.get(target);
  while (child?.kind === "directory") {
    target = child.path;
    child = children.get(target);
  }
  if (`${target}/` === path) return;
  model.focusPath(`${target}/`);

  // Focus scrolls its target into view. If the user has already scrolled past
  // the folder, keep keyboard focus in the viewport without selecting a file.
  const viewport = model
    .getFileTreeContainer()
    ?.shadowRoot?.querySelector<HTMLElement>("[data-file-tree-virtualized-scroll]");
  const height = model.getItemHeight();
  if (!viewport || viewport.clientHeight < 2 * height) return;
  const index = model.getFocusedIndex();
  const first = Math.ceil(viewport.scrollTop / height);
  const last = Math.floor((viewport.scrollTop + viewport.clientHeight) / height) - 1;
  const nearest = Math.max(first, Math.min(last, index));
  if (nearest === index) return;
  const anchor = model.getVisibleRows(nearest, nearest)[0];
  if (anchor) model.focusPath(anchor.path);
}

// A symlink to its own parent lists itself as an only child without end.
const MAX_FOLDERS_OPENED_WITH_PARENT = 16;

export default function FileBrowserPanel({
  environmentId,
  cwd,
  projectName,
  selectedPath,
  selectedPathRevealId,
  onOpenFile,
  onOpenFilePreview,
  onRefreshSelectedFile,
  workspaceMutationId,
  projectRoot,
  onReturnToProject,
  hostFolder = false,
  answersPanelFind = false,
}: FileBrowserPanelProps) {
  const layout = useContext(FilePanelLayoutContext);
  const local = useAtomValue(localEnvironmentIdAtom);
  const [localDisabled] = useState(isLocalEnvironmentDisabled);
  const canPick =
    layout &&
    !hostFolder &&
    !localDisabled &&
    environmentId === local &&
    window.desktopBridge?.pickFolder;
  const panelPath = (relativePath: string) =>
    hostFolder ? joinHostPath(cwd, relativePath) : relativePath;
  const comparisonPath = (path: string) => {
    if (!layout?.state.folder || hostFolder) return path;
    const absolute = joinHostPath(cwd, path);
    return workspaceRelativeFilePath(absolute, projectRoot) ?? absolute;
  };
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const returnToProject = () => {
    layout?.update({ folder: null, query: "", comparison: null });
    onReturnToProject?.();
  };
  const pickFolder = () => {
    if (!canPick) return;
    void canPick({ initialPath: cwd })
      .then((folder) => {
        if (folder && folder === projectRoot) returnToProject();
        else if (folder)
          layout.update({
            folder,
            query: "",
            comparison: null,
          });
      })
      .catch(() => toastManager.add({ type: "error", title: gt`Couldn't open the folder picker` }));
  };
  const composerRef = useComposerHandleContext();
  const fileContextMenu = useFileContextMenu(environmentId);
  const downloadFile = useFileDownload(environmentId);
  const {
    entries: directoryEntries,
    load,
    refresh,
    revalidate,
    ready,
    error,
    isPending,
    loadingDirectories,
  } = useDirectoryEntries(environmentId, cwd);
  const git = useEnvironmentQuery(
    vcsEnvironment.status({
      environmentId,
      input: { cwd, includeRemote: false, omitWorkingTreeFiles: false },
    }),
  );
  const changes = worktreeStatuses(cwd, git.data?.workingTree);
  const [query, setQuery] = useState("");
  const rebuildingTreeRef = useRef(false);
  const [expandAll, setExpandAll] = useState(false);
  const pathSearch = useProjectPathSearch(
    { environmentId, cwd: hostFolder ? null : cwd, query: query.trim().slice(0, 256) },
    200,
    undefined,
    messages,
  );
  const { entries, byPath, treePaths, directoryPaths, expandableDirectoryPaths } = buildTreeEntries(
    directoryEntries,
    query.trim() && !pathSearch.isPending ? pathSearch.entries : [],
  );
  const entriesRef = useRef(byPath);
  const previousTreePathsRef = useRef<readonly string[] | null>(null);
  const syncingSelectionRef = useRef(false);
  const treeSelectionPathRef = useRef<string | null>(null);
  const handledRevealRef = useRef<{ path: string; revealId: number } | null>(null);
  // Tree path of the revealed row. Folders restored or loaded later insert rows above it, so each
  // path update scrolls to it again until the user takes over the scroll position.
  const followedRevealRef = useRef<string | null>(null);

  // Shadow-DOM row rects are unreliable; capture the composed contextmenu event's viewport position.
  const contextMenuPointerRef = useRef<{
    x: number;
    y: number;
    at: number;
    source: ContextMenuSource;
    actions: readonly { id: string; label: string; run: () => void }[];
  } | null>(null);

  const showEntryContextMenu = useStableCallback(
    (item: TreeContextMenuItem, context: TreeContextMenuOpenContext) => {
      const api = readLocalApi();
      if (!api) {
        context.close();
        return;
      }
      const relativePath = item.path.replace(/\/$/, "");
      const mention = serializeComposerFileLink(comparisonPath(panelPath(relativePath)));
      const pointer = contextMenuPointerRef.current;
      const pointerIsFresh = pointer !== null && isRecentPointer(pointer.at);
      const anchorRect = context.anchorElement.getBoundingClientRect();
      const position = pointerIsFresh
        ? { x: pointer.x, y: pointer.y }
        : { x: anchorRect.left, y: anchorRect.bottom };
      const fileTarget = {
        environmentId,
        filePath: relativePath,
        workspaceRoot: cwd,
        isDirectory: item.kind === "directory",
      };
      const fileMenuItems = fileContextMenu.buildItems(fileTarget);
      const actions = item.kind === "directory" && pointerIsFresh ? pointer.actions : [];
      const path = comparisonPath(panelPath(relativePath));
      const first = layout?.state.compareFrom;
      const canCompare = layout && item.kind !== "directory";
      const canOpenPreview =
        onOpenFilePreview !== undefined &&
        entriesRef.current.get(relativePath)?.kind === "file" &&
        isMarkdownPreviewFile(relativePath);
      // The app menu owns focus; the tree's outside-click handler would dismiss it before click.
      context.close({ restoreFocus: !pointerIsFresh });
      void settlePromise(async () => {
        const clicked = await api.contextMenu.show(
          [
            ...(canOpenPreview ? [{ id: "open-preview", label: gt`Open preview` }] : []),
            ...fileMenuItems,
            ...(canCompare && first && first !== path
              ? [{ id: "compare", label: gt`Compare with Selected` }]
              : []),
            ...(canCompare ? [{ id: "select-compare", label: gt`Select for Compare` }] : []),
            ...(downloadFile && item.kind !== "directory"
              ? [{ id: "download", label: gt({ context: "verb, saves a file" })`Download` }]
              : []),
            { id: "copy-path", label: gt`Copy path` },
            { id: "copy-mention", label: gt`Copy mention` },
            { id: "add-to-chat", label: gt`Add to chat` },
            ...actions.map(({ id, label }) => ({ id, label })),
          ],
          position,
          pointerIsFresh ? pointer.source : undefined,
        );
        if (clicked === null) return;
        const command = actions.find((item) => item.id === clicked);
        if (command) return command.run();
        if (clicked === "select-compare") {
          layout?.update({ compareFrom: path });
          return;
        }
        if (clicked === "compare" && first) {
          layout?.update({ comparison: [first, path] });
          return;
        }
        // Open-with submenu ids are absent from the top-level item list.
        const isFileMenuAction =
          fileMenuItems.some((entry) => entry.id === clicked) || clicked.startsWith("editor:");
        if (isFileMenuAction) {
          await fileContextMenu.activate(clicked as FileContextMenuAction, fileTarget);
          return;
        }
        if (clicked === "open-preview") {
          onOpenFilePreview?.(panelPath(relativePath));
          return;
        }
        if (clicked === "download") {
          downloadFile?.(cwd, relativePath);
          return;
        }
        if (clicked === "copy-path" || clicked === "copy-mention") {
          const copyingPath = clicked === "copy-path";
          try {
            await writeTextToClipboard(copyingPath ? joinHostPath(cwd, relativePath) : mention);
          } catch (error) {
            toastManager.add({
              type: "error",
              title: copyingPath ? gt`Failed to copy path` : gt`Failed to copy mention`,
              description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
            });
          }
          return;
        }
        if (clicked === "add-to-chat") {
          const composer = composerRef?.current;
          if (!composer) {
            toastManager.add({
              type: "error",
              title: gt`Unable to add to chat`,
              description: gt`Open a chat for this project and try again.`,
            });
            return;
          }
          const inserted = composer.insertTextAtEnd(`${mention} `, { ensureLeadingBoundary: true });
          if (!inserted) {
            toastManager.add({
              type: "error",
              title: gt`Unable to add to chat`,
              description: gt`The chat isn't ready to accept input right now.`,
            });
          }
        }
      }).then((result) => {
        if (!AsyncResult.isSuccess(result)) throw Cause.squash(result.cause);
      });
    },
  );

  const loadingDirectoriesRef = useRef(loadingDirectories);
  const revalidateDirectory = useStableCallback(revalidate);
  const dragMention = createFileTreeDragMentionController(
    hostFolder || layout?.state.folder
      ? { mentionPath: (path: string) => joinHostPath(cwd, path) }
      : {},
  );
  const icons = materialTreeIcons(resolvedTheme, treePaths);
  const { model } = useFileTree({
    composition: {
      contextMenu: {
        triggerMode: "right-click",
        onOpen: (item, context) => {
          showEntryContextMenu(item, context);
        },
      },
    },
    dragAndDrop: { canDrop: () => false },
    density: "compact",
    fileTreeSearchMode: "hide-non-matches",
    flattenEmptyDirectories: true,
    initialExpansion: "closed",
    icons,
    onSelectionChange: (selectedPaths) => {
      // Update drag selection even for reveals so subsequent drags cannot use stale paths.
      dragMention.handleSelectionChange(selectedPaths);
      if (syncingSelectionRef.current || selectedPaths.length !== 1) return;
      if (dragMention.isDragInProgress()) {
        return;
      }
      const selectedPath = selectedPaths.at(-1)?.replace(/\/$/, "");
      if (selectedPath && entriesRef.current.get(selectedPath)?.kind === "file") {
        treeSelectionPathRef.current = selectedPath;
        onOpenFile(panelPath(selectedPath), "preview");
      }
    },
    paths: [],
    renderRowDecoration: ({ item, row }) => {
      const path = item.path.replace(/\/$/, "");
      const open = row.kind === "directory" && row.isExpanded;
      // Pierre calls this for the rows it renders, which is the only sign of what is on screen.
      revalidateDirectory(open ? path : path.slice(0, Math.max(0, path.lastIndexOf("/"))));
      return open && loadingDirectoriesRef.current.has(path)
        ? { icon: "t3-tree-icon-loading", title: gt`Loading…` }
        : row.kind === "directory"
          ? { icon: materialFolderIcon(path, open) }
          : null;
    },
    search: false,
    // Pierre reports a trimmed, lowercased query; only its close (Escape in the tree) changes the field.
    onSearchChange: (value) => {
      if (value === null && !rebuildingTreeRef.current) setQuery("");
    },
    unsafeCSS: FILE_BROWSER_CSS,
  });
  const mountedIcons = useRef(icons);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sync the mounted Pierre shadow root with theme changes
  useEffect(() => {
    if (mountedIcons.current.spriteSheet === icons.spriteSheet) return;
    mountedIcons.current = icons;
    model.setIcons(icons);
  }, [model, icons]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- makes the Pierre tree model re-render row decorations when loading directories change
  useEffect(() => {
    if (loadingDirectoriesRef.current === loadingDirectories) return;
    loadingDirectoriesRef.current = loadingDirectories;
    model.setComposition(model.getComposition());
  }, [loadingDirectories, model]);
  const search = useFileTreeSearch(model);
  // Pierre restores the unfiltered tree when a search has no matches.
  const hasNoSearchMatches = search.value.trim().length > 0 && search.matchingPaths.length === 0;
  const allDirectoriesExpanded = useFileTreeSelector(model, (currentModel) =>
    areAllDirectoriesExpanded(currentModel, expandableDirectoryPaths),
  );
  const collapsesAll = expandAll || allDirectoriesExpanded;
  const toggleAllDirectories = () => {
    const expanded = !collapsesAll;
    setExpandAll(expanded);
    setAllDirectoriesExpanded(
      model,
      expanded ? expandableDirectoryPaths : directoryPaths,
      expanded,
    );
  };
  const [searchOpen, setSearchOpen] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    search.close();
  };
  const searchInputRef = useRef<HTMLInputElement>(null);
  const attachSearch = useStableCallback((node: HTMLInputElement | null) => {
    searchInputRef.current = node;
    node?.focus();
  });
  const focusSearch = () => {
    setSearchOpen(true);
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  };
  const view = useOwnerWindow();
  const onPanelAction = useEffectEvent((action: PreviewAction) => {
    // Hidden panel tabs stay mounted; only the visible Files tab answers.
    if (action === "find" && hostRef.current?.getClientRects().length) focusSearch();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the panel find command, which fires while focus is anywhere in the right panel
  useEffect(() => {
    if (!answersPanelFind) return;
    return subscribePreviewAction(onPanelAction, view);
  }, [answersPanelFind, view]);
  const expandedPathsRef = useRef(new Set<string>());
  const expansionRoot = `${environmentId}:${cwd}`;
  // Folders expanded when the panel last unmounted; each reopens once lazy loading lists it.
  const [pendingExpandedPaths] = useState(() => new Set(readExpandedDirectories(expansionRoot)));
  // Folders just opened and not listed yet, with how many only-child folders may open below each.
  // Pierre merges such a chain into one row that takes its open state from the last folder.
  const openingPathsRef = useRef(new Map<string, number>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the Pierre tree model to load directories as they are expanded
  useEffect(() => {
    const isDirectory = (path: string) => byPath.get(path.slice(0, -1))?.kind === "directory";
    for (const path of expandedPathsRef.current) {
      if (!isDirectory(path)) expandedPathsRef.current.delete(path);
    }
    for (const path of openingPathsRef.current.keys()) {
      if (!isDirectory(path)) openingPathsRef.current.delete(path);
    }
    let childrenByParent: ReadonlyMap<string, ProjectEntry | null> | null = null;
    const openOnlyChild = (path: string) => {
      const remaining = openingPathsRef.current.get(path);
      if (remaining === undefined) return;
      if (childrenByParent === null) childrenByParent = onlyChildren(directoryEntries);
      const parent = path.slice(0, -1);
      const child = childrenByParent.get(parent);
      if (child === undefined) return;
      // Like expand all, leave an ignored folder such as `node_modules` to open by hand.
      const opensChild =
        child?.kind === "directory" && (!child.ignored || byPath.get(parent)?.ignored);
      if (!opensChild || remaining === 0) {
        openingPathsRef.current.delete(path);
        return;
      }
      const childItem = model.getItem(treePath(child));
      // The listing reaches the tree after this effect, which notifies again.
      if (!childItem || !("expand" in childItem)) return;
      openingPathsRef.current.delete(path);
      if (childItem.isExpanded()) return;
      openingPathsRef.current.set(treePath(child), remaining - 1);
      childItem.expand();
    };
    // Restoring calls item.expand(), which notifies subscribers synchronously.
    const loadExpanded = () => {
      if (model.isSearchOpen()) return;
      let changed = false;
      for (const path of directoryPaths) {
        const item = model.getItem(path);
        const restored = item?.isDirectory() && pendingExpandedPaths.delete(path);
        if (restored && item && "expand" in item) item.expand();
        if (item?.isDirectory() && "isExpanded" in item && item.isExpanded()) {
          if (!expandedPathsRef.current.has(path)) {
            expandedPathsRef.current.add(path);
            changed = true;
            if (!restored && !openingPathsRef.current.has(path)) {
              openingPathsRef.current.set(path, MAX_FOLDERS_OPENED_WITH_PARENT);
            }
            void load(path.replace(/\/$/, ""));
          }
          openOnlyChild(path);
        } else {
          if (item?.isDirectory() && expandedPathsRef.current.has(path)) setExpandAll(false);
          openingPathsRef.current.delete(path);
          if (expandedPathsRef.current.delete(path)) changed = true;
        }
      }
      if (changed) {
        writeExpandedDirectories(expansionRoot, [
          ...expandedPathsRef.current,
          ...pendingExpandedPaths,
        ]);
      }
    };
    const unsubscribe = subscribeOncePerTask(model, loadExpanded);
    loadExpanded();
    return unsubscribe;
  }, [byPath, directoryEntries, directoryPaths, expansionRoot, load, model, pendingExpandedPaths]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the imperative tree with directory listings and Git updates
  useEffect(() => {
    model.setGitStatus(fileTreeGitStatus(entries, changes));
  }, [entries, changes, model]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the selected file's ancestor directories and aborts on cleanup
  useEffect(() => {
    if (!selectedPath) return;
    const controller = new AbortController();
    void loadFileAncestors(selectedPath, load, { signal: controller.signal });
    return () => {
      controller.abort();
    };
  }, [load, selectedPath]);
  const stopFollowingReveal = () => {
    followedRevealRef.current = null;
  };
  const handleSearchValueChange = (value: string) => {
    if (value.trim().length === 0) search.close();
    else search.setValue(value);
    setQuery(value);
  };
  const refreshDirectories = () => {
    refresh();
    // Renders the rows again, so each one on screen revalidates the folders it comes from.
    model.setComposition(model.getComposition());
  };
  const handleRefresh = () => {
    refreshDirectories();
    git.refresh();
    if (query.trim()) pathSearch.refresh();
    onRefreshSelectedFile?.();
  };
  const treeActions = () => [
    ...(canPick ? [{ id: "pick-folder", label: gt`Open Folder`, run: pickFolder }] : []),
    { id: "search-files", label: gt`Search files`, run: focusSearch },
    { id: "refresh-files", label: gt`Refresh files`, run: handleRefresh },
    ...(directoryPaths.length > 0 && !hostFolder
      ? [
          {
            id: "toggle-folders",
            label: collapsesAll ? gt`Collapse all folders` : gt`Expand all folders`,
            run: toggleAllDirectories,
          },
        ]
      : []),
  ];
  useWorkspaceMutationRefresh({
    mutationId: workspaceMutationId,
    refresh: () => {
      refreshDirectories();
      if (query.trim()) pathSearch.refresh();
    },
    resourceKey: `files:${environmentId}:${cwd}`,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies tree path changes to the imperative Pierre tree model as a reset or batch update
  useEffect(() => {
    if (!ready) return;
    if (previousTreePathsRef.current === treePaths) return;
    entriesRef.current = byPath;
    const previousTreePaths = previousTreePathsRef.current;
    previousTreePathsRef.current = treePaths;
    if (previousTreePaths === null) {
      model.resetPaths(treePaths);
      return;
    }
    const updates = buildFileTreePathUpdates(previousTreePaths, treePaths);
    const focusedPath = model.getFocusedPath();
    if (shouldRebuildFileTree(previousTreePaths, treePaths, updates)) {
      // A reset keeps old search matches, so search closes first and recomputes afterwards.
      const activeSearch = model.isSearchOpen() ? model.getSearchValue() : null;
      rebuildingTreeRef.current = true;
      if (activeSearch !== null) model.closeSearch();
      model.resetPaths(treePaths, { initialExpandedPaths: [...expandedPathsRef.current] });
      if (activeSearch !== null) model.setSearch(activeSearch);
      rebuildingTreeRef.current = false;
    } else if (updates.length > 0) {
      model.batch(updates);
    } else {
      return;
    }
    if (
      focusedPath?.endsWith("/") &&
      model.getFocusedPath() !== focusedPath &&
      !model.isSearchOpen()
    ) {
      restoreFlattenedFolderFocus(model, focusedPath, entries);
    }
    if (followedRevealRef.current !== null) {
      model.scrollToPath(followedRevealRef.current, { focus: false, offset: "nearest" });
    }
  }, [ready, entries, byPath, entriesRef, model, treePaths]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expands every directory in the Pierre tree model while expand-all is on and no search is active
  useEffect(() => {
    if (expandAll && !query.trim())
      setAllDirectoriesExpanded(model, expandableDirectoryPaths, true);
  }, [expandableDirectoryPaths, expandAll, model, query]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveals an externally selected path in the Pierre tree model by expanding, selecting and scrolling
  useEffect(() => {
    if (!selectedPath) {
      if (handledRevealRef.current) {
        syncingSelectionRef.current = true;
        clearTreeSelection(model);
        syncingSelectionRef.current = false;
        treeSelectionPathRef.current = null;
      }
      handledRevealRef.current = null;
      followedRevealRef.current = null;
      return;
    }
    const selectedKind = byPath.get(selectedPath)?.kind;
    if (selectedKind === undefined) {
      handledRevealRef.current = null;
      return;
    }
    const revealRequest = { path: selectedPath, revealId: selectedPathRevealId };
    const handledReveal = handledRevealRef.current;
    // Refresh rebuilds treePaths; replaying handled reveals would close search and steal focus.
    if (
      handledReveal?.path === revealRequest.path &&
      handledReveal.revealId === revealRequest.revealId
    ) {
      return;
    }
    const selectedTreePath = selectedKind === "directory" ? `${selectedPath}/` : selectedPath;
    const selectedItem = model.getItem(selectedTreePath);
    if (!selectedItem) return;

    // Reveal only external selections; tree selections are visible and re-revealing would close search.
    const selectedInTree = model
      .getSelectedPaths()
      .some((path) => path.replace(/\/$/, "") === selectedPath);
    if (selectedInTree && treeSelectionPathRef.current === selectedPath) {
      treeSelectionPathRef.current = null;
      handledRevealRef.current = revealRequest;
      followedRevealRef.current = null;
      return;
    }
    treeSelectionPathRef.current = null;
    handledRevealRef.current = revealRequest;

    syncingSelectionRef.current = true;
    setQuery("");
    model.closeSearch();
    clearTreeSelection(model);

    // Directory paths include trailing slashes; ancestor lookups must match.
    const segments = selectedPath.split("/");
    let ancestorPath = "";
    for (const segment of segments.slice(0, -1)) {
      ancestorPath = ancestorPath ? `${ancestorPath}/${segment}` : segment;
      const item = model.getItem(`${ancestorPath}/`) ?? model.getItem(ancestorPath);
      if (item && "expand" in item) item.expand();
    }

    if ("expand" in selectedItem) selectedItem.expand();
    selectedItem.select();
    model.scrollToPath(selectedTreePath, {
      focus: false,
      offset: "nearest",
    });
    followedRevealRef.current = selectedTreePath;
    queueMicrotask(() => {
      syncingSelectionRef.current = false;
    });
  }, [byPath, model, selectedPath, selectedPathRevealId]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-background"
      ref={hostRef}
      data-file-browser-panel={`${environmentId}:${cwd}`}
      data-panel-find-responder={answersPanelFind ? "" : undefined}
      // Capture runs before the tree's shadow-internal row handler opens the menu.
      onContextMenuCapture={(event) => {
        if (
          !event.nativeEvent
            .composedPath()
            .some((node) => node instanceof HTMLElement && node.hasAttribute("data-item-path"))
        ) {
          if (event.target instanceof HTMLElement && event.target.closest("input,button")) return;
          const api = readLocalApi();
          if (!api) return;
          event.preventDefault();
          event.stopPropagation();
          const actions = treeActions();
          void api.contextMenu
            .show(
              actions.map(({ id, label }) => ({ id, label })),
              { x: event.clientX, y: event.clientY },
              contextMenuSourceOf(event),
            )
            .then((id) => actions.find((item) => item.id === id)?.run());
          return;
        }
        contextMenuPointerRef.current = {
          x: event.clientX,
          y: event.clientY,
          at: event.timeStamp,
          actions: treeActions(),
          source: contextMenuSourceOf(event),
        };
      }}
      // Capture dragstart before the tree selects the row so selection sees the drag flag.
      onDragStartCapture={(event) => dragMention.handleDragStart(event.nativeEvent)}
      onDragEnd={() => dragMention.handleDragEnd((path) => model.getItem(path)?.deselect())}
      onWheel={stopFollowingReveal}
      onPointerDown={stopFollowingReveal}
      onTouchStart={stopFollowingReveal}
      onKeyDown={(event) => {
        stopFollowingReveal();
        const isModPressed = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
        if (!isModPressed || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f")
          return;
        event.preventDefault();
        focusSearch();
      }}
    >
      {searchOpen && (
        <div className="flex shrink-0 items-center border-b px-2 py-1">
          <FileSearchField
            ref={attachSearch}
            name="project-files-search"
            ariaLabel={gt`Search ${{ projectName }} files`}
            value={query}
            onValueChange={handleSearchValueChange}
            onClose={closeSearch}
          />
        </div>
      )}
      {layout?.state.folder && !hostFolder ? (
        <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs">
          <SharedTooltipTrigger
            label={cwd}
            render={<span className="min-w-0 flex-1 truncate font-medium" />}
          >
            {cwd.split(/[\\/]/).at(-1) || cwd}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={gt`Back to project`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Back to project`}
                onClick={returnToProject}
              />
            }
          >
            <Undo2 className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      ) : null}
      {error || pathSearch.error ? (
        <button
          type="button"
          onClick={handleRefresh}
          className="p-4 text-left text-xs leading-relaxed text-destructive"
        >
          {gt`${{ error: error ?? pathSearch.error }} Click to retry.`}
        </button>
      ) : null}
      {query.trim() && pathSearch.truncated && !pathSearch.isPending ? (
        <div className="px-3 py-1 text-xs text-muted-foreground">
          <T>More matches available. Refine your search.</T>
        </div>
      ) : null}
      {(!ready || pathSearch.isPending) && (
        <div
          role="status"
          className={
            entries.length > 0 && !hasNoSearchMatches
              ? "sr-only"
              : "px-3 py-1 text-xs text-muted-foreground"
          }
        >
          <T>Loading files…</T>
        </div>
      )}
      {hasNoSearchMatches ? (
        ready && !isPending && !pathSearch.isPending && !error && !pathSearch.error ? (
          <div role="status" className="px-3 py-4 text-xs text-muted-foreground">
            <T>No matching files.</T>
          </div>
        ) : null
      ) : (
        <FileTree
          model={model}
          aria-label={gt`${{ projectName }} files`}
          className="min-h-0 flex-1 overflow-hidden"
          onKeyDownCapture={(event) => {
            if (
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              (event.key !== "Enter" && event.key !== " ")
            )
              return;
            const path = model.getFocusedPath();
            if (!path || entriesRef.current.get(path)?.kind !== "file") return;
            event.preventDefault();
            if (event.repeat) return;
            treeSelectionPathRef.current = path;
            syncingSelectionRef.current = true;
            clearTreeSelection(model);
            model.getItem(path)?.select();
            syncingSelectionRef.current = false;
            onOpenFile(panelPath(path), event.key === "Enter" ? "kept" : "preview");
          }}
          onClickCapture={(event) => {
            if (
              event.defaultPrevented ||
              event.button !== 0 ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              event.altKey ||
              dragMention.isDragInProgress()
            ) {
              return;
            }
            // Pierre emits no change for its sole selected row; read before the click to avoid double opens.
            const selected = model.getSelectedPaths();
            const path = selected.length === 1 ? selected[0] : undefined;
            if (!path || entriesRef.current.get(path)?.kind !== "file") return;
            const clickedSelectedRow = event.nativeEvent
              .composedPath()
              .some(
                (node) =>
                  node instanceof HTMLElement && node.getAttribute("data-item-path") === path,
              );
            if (!clickedSelectedRow) return;
            treeSelectionPathRef.current = path;
            onOpenFile(panelPath(path), event.detail >= 2 ? "kept" : "preview");
          }}
          style={pierreTreeStyle(resolvedTheme)}
          onPointerOver={titleClippedPierreTreeRow}
        />
      )}
    </div>
  );
}
