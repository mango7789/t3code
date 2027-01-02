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
import {
  ChevronDown,
  ChevronRight,
  ListCollapse,
  LocateFixed,
  RefreshCw,
  Search,
  Undo2,
  X,
} from "lucide-react";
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

import {
  FILE_EXPLORER_ROW_CLASS,
  FilePanelLayoutContext,
  PANEL_TAB_ROW_CLASS,
} from "./filePanelLayout";
import { useAtomValue } from "@effect/atom-react";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { isLocalEnvironmentDisabled } from "~/localEnvironment";
import { fileDisplayName, workspaceRelativeFilePath } from "@t3tools/shared/path";
import { joinHostPath } from "./filePath";
import { isHtmlPreviewFile, isMarkdownPreviewFile } from "./filePreviewMode";
import { createFileTreeDragMentionController } from "./fileTreeDragMention";
import {
  areAllDirectoriesExpanded,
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
import { cn, isMacPlatform } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { type PreviewAction, subscribePreviewAction } from "../preview/previewActionBus";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

const FILE_BROWSER_CSS =
  PIERRE_TREE_UNSAFE_CSS +
  `
  :host {
    --trees-padding-inline-override: 4px;
    --trees-item-padding-x-override: 4px;
    ${Object.entries(fileBadges)
      .map(([status, badge]) => `--trees-git-${status}-color-override: ${badge.color};`)
      .join("\n")}
  }
  [data-item-section="spacing"] > [data-item-section="spacing-item"] {
    width: 12px;
    transform: translateX(2px);
  }
  [data-file-tree-virtualized-scroll] {
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: thin;
  }
  [data-type="item"][data-item-path] {
    width: max-content;
    min-width: calc(100% - 2 * var(--trees-item-margin-x));
  }
  [data-item-section="content"],
  [data-item-section="content"] > [data-truncate-group-container="middle"] {
    flex-shrink: 0;
    width: max-content;
    max-width: none;
  }
  /* The drag clone inherits the narrow column width inline and passes over editor text. */
  [data-file-tree-drag-preview] {
    width: max-content !important;
    max-width: min(22rem, 80vw);
    background-color: var(--popover);
    color: var(--popover-foreground);
  }
  [data-file-tree-drag-preview] > [data-item-section="content"] {
    flex-shrink: 1;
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
  revealRequestId?: number;
  visible?: boolean;
  showTreeHeader?: boolean;
  directoryRequest?: { folderPath?: string } | undefined;
  onOpenFile: (relativePath: string, tabMode?: FileTabMode) => void;
  onOpenFilePreview?: (relativePath: string) => void;
  /** Host-folder entries use absolute paths. Avoid full traversal: disable expand-all and search only
   * loaded folders. */
  projectRoot?: string;
  hostFolder?: boolean;
  onRefreshSelectedFile?: () => void;
  workspaceMutationId: string | null;
  answersPanelFind?: boolean;
}

function clearTreeSelection(model: FileTreeModel) {
  for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
}

function treeViewport(model: FileTreeModel) {
  return model
    .getFileTreeContainer()
    ?.shadowRoot?.querySelector<HTMLElement>("[data-file-tree-virtualized-scroll]");
}

// Pierre scrolls to a row index. Restoring other folders can insert rows before
// it. Follow the selected file only while it is actually visible, not overscan.
function visibleTreeSelection(model: FileTreeModel) {
  if (model.isSearchOpen() || model.getSelectedPaths().length !== 1) return null;
  const viewport = treeViewport(model);
  const row = viewport?.querySelector<HTMLElement>('[aria-selected="true"][data-item-path]');
  if (!viewport || !row) return null;
  const bounds = viewport.getBoundingClientRect();
  const item = row.getBoundingClientRect();
  return item.bottom > bounds.top && item.top < bounds.bottom ? row.dataset.itemPath : null;
}

function treePath(entry: ProjectEntry): string {
  return entry.kind === "directory" ? `${entry.path}/` : entry.path;
}

function ExplorerAction({
  label,
  icon: Icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: typeof Search;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
        />
      }
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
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

// Derive paths and icons together before passing them to the imperative tree.
// Selection, loading indicators and Git updates don't change the listing.
function useFileTreeListing(
  environmentId: EnvironmentId,
  cwd: string,
  searchEntries: readonly ProjectEntry[],
  expanded: ReadonlySet<string>,
) {
  const directory = useDirectoryEntries(environmentId, cwd, expanded);
  const { resolvedTheme } = useTheme();
  const tree = buildTreeEntries(directory.entries, searchEntries);
  const icons = materialTreeIcons(resolvedTheme, tree.treePaths);
  return { directory, tree, icons, resolvedTheme };
}

export default function FileBrowserPanel({
  environmentId,
  cwd,
  projectName,
  selectedPath,
  revealRequestId = 0,
  visible = true,
  showTreeHeader,
  directoryRequest,
  onOpenFile,
  onOpenFilePreview,
  onRefreshSelectedFile,
  workspaceMutationId,
  projectRoot,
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
  const externalFolder = !!layout?.state.folder && !hostFolder;
  const returnToProject = () => {
    layout?.update({ folder: null, query: "", comparison: null });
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
  const expansionRoot = `${environmentId}:${cwd}`;
  // Folders still waiting for a listing reopen as their ancestors arrive.
  const [pendingExpandedPaths] = useState(() => new Set(readExpandedDirectories(expansionRoot)));
  const {
    directory: { load, expand, refresh, revalidate, ready, error, isPending, loadingDirectories },
    tree: { entries, byPath, treePaths, directoryPaths, expandableDirectoryPaths },
    icons,
    resolvedTheme,
  } = useFileTreeListing(
    environmentId,
    cwd,
    query.trim() && !pathSearch.isPending ? pathSearch.entries : [],
    pendingExpandedPaths,
  );
  const entriesRef = useRef(byPath);
  const previousTreePathsRef = useRef<readonly string[] | null>(null);
  const [rootCollapsed, setRootCollapsed] = useState(false);
  const focusTree = layout?.state.focusTree ?? 0;
  const request = { directory: directoryRequest, selectedPath, revealRequestId, focusTree };
  const [navigation, setNavigation] = useState({
    ...request,
    file: selectedPath,
  });
  const newDirectory = navigation.directory !== directoryRequest;
  if (
    newDirectory ||
    navigation.focusTree !== focusTree ||
    navigation.selectedPath !== selectedPath ||
    navigation.revealRequestId !== revealRequestId
  ) {
    setNavigation({
      ...request,
      file: newDirectory && directoryRequest?.folderPath ? null : selectedPath,
    });
    setRootCollapsed(false);
  }
  const handledNavigation = useRef<typeof navigation | null>(null);
  const navigationPath = navigation.file ?? navigation.directory?.folderPath;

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
        (isMarkdownPreviewFile(relativePath) || isHtmlPreviewFile(relativePath));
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
  const [dragMention] = useState(() =>
    createFileTreeDragMentionController(
      hostFolder || layout?.state.folder
        ? { mentionPath: (path: string) => joinHostPath(cwd, path) }
        : {},
    ),
  );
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
    flattenEmptyDirectories: false,
    initialExpansion: "closed",
    icons,
    // Selection also changes on folder collapse, keyboard navigation and drag.
    onSelectionChange: dragMention.handleSelectionChange,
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
    setRootCollapsed(false);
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the Pierre tree model to load directories as they are expanded
  useEffect(() => {
    const isDirectory = (path: string) => byPath.get(path.slice(0, -1))?.kind === "directory";
    for (const path of expandedPathsRef.current) {
      if (!isDirectory(path)) expandedPathsRef.current.delete(path);
    }
    // Restoring calls item.expand(), which notifies subscribers synchronously.
    const loadExpanded = () => {
      if (model.isSearchOpen()) return;
      let changed = false;
      for (const path of directoryPaths) {
        const item = model.getItem(path);
        const restored = item?.isDirectory() && pendingExpandedPaths.delete(path);
        if (restored && item && "expand" in item && !item.isExpanded()) item.expand();
        if (item?.isDirectory() && "isExpanded" in item && item.isExpanded()) {
          if (!expandedPathsRef.current.has(path)) {
            expandedPathsRef.current.add(path);
            changed = true;
            expand(path.slice(0, -1));
          }
        } else {
          if (item?.isDirectory() && expandedPathsRef.current.has(path)) setExpandAll(false);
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
  }, [byPath, directoryPaths, expand, expansionRoot, model, pendingExpandedPaths]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the imperative tree with directory listings and Git updates
  useEffect(() => {
    model.setGitStatus(fileTreeGitStatus(entries, changes));
  }, [entries, changes, model]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load just the selected file or requested folder’s ancestors
  useEffect(() => {
    if (!navigationPath || !visible) return;
    const controller = new AbortController();
    void loadFileAncestors(navigationPath, load, { signal: controller.signal });
    return () => controller.abort();
  }, [navigationPath, load, visible]);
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
      model.resetPaths(treePaths, { initialExpandedPaths: [...pendingExpandedPaths] });
      return;
    }
    const updates = buildFileTreePathUpdates(previousTreePaths, treePaths);
    if (updates.length === 0) return;
    const selected = visibleTreeSelection(model);
    if (shouldRebuildFileTree(previousTreePaths, treePaths, updates)) {
      // A reset keeps old search matches, so search closes first and recomputes afterwards.
      const activeSearch = model.isSearchOpen() ? model.getSearchValue() : null;
      rebuildingTreeRef.current = true;
      if (activeSearch !== null) model.closeSearch();
      model.resetPaths(treePaths, { initialExpandedPaths: [...expandedPathsRef.current] });
      if (activeSearch !== null) model.setSearch(activeSearch);
      rebuildingTreeRef.current = false;
    } else {
      model.batch(updates);
    }
    if (selected) model.scrollToPath(selected, { focus: false, offset: "nearest" });
  }, [ready, byPath, entriesRef, model, treePaths, pendingExpandedPaths]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expands every directory in the Pierre tree model while expand-all is on and no search is active
  useEffect(() => {
    if (expandAll && !query.trim())
      setAllDirectoriesExpanded(model, expandableDirectoryPaths, true);
  }, [expandableDirectoryPaths, expandAll, model, query]);

  const destination = navigationPath && byPath.get(navigationPath);
  const handledFocus = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expand and scroll Pierre only for explicit folder navigation or a reveal request
  useEffect(() => {
    if (!visible || !ready || handledNavigation.current === navigation) return;
    const focus = handledFocus.current !== focusTree;
    if (focus && searchOpen) {
      handledFocus.current = focusTree;
      searchInputRef.current?.focus();
      return;
    }
    if (!destination || query.trim()) {
      if (focus && !navigationPath) {
        handledFocus.current = focusTree;
        model.focusFirstItem();
      }
      return;
    }
    if (!navigation.file && destination.kind !== "directory") return;
    const path = treePath(destination);
    const target = model.getItem(path);
    if (!target) return;
    handledNavigation.current = navigation;
    model.closeSearch();
    let slash = path.indexOf("/");
    while (slash !== -1) {
      const item = model.getItem(path.slice(0, slash + 1));
      if (item && "expand" in item) item.expand();
      slash = path.indexOf("/", slash + 1);
    }
    if (navigation.file) {
      clearTreeSelection(model);
      target.select();
    }
    handledFocus.current = focusTree;
    model.scrollToPath(path, { focus, offset: "nearest" });
    const viewport = treeViewport(model);
    if (!viewport) return;
    viewport.scrollLeft = 0;
    if (focus) {
      // Pierre updates its keyboard index but leaves DOM focus in the editor.
      const frame = view.requestAnimationFrame(() => {
        viewport
          .querySelector<HTMLElement>(`[data-item-path="${CSS.escape(path)}"][tabindex="0"]`)
          ?.focus({ preventScroll: true });
      });
      return () => view.cancelAnimationFrame(frame);
    }
  }, [
    navigation,
    destination,
    model,
    query,
    focusTree,
    navigationPath,
    ready,
    visible,
    view,
    searchOpen,
  ]);

  const listedSelection = selectedPath && byPath.has(selectedPath) ? selectedPath : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reflect tab changes without moving the tree's focus, scroll position or expansion
  useEffect(() => {
    if (model.isSearchOpen()) return;
    const selected = model.getSelectedPaths();
    if (selected.length === 1 && selected[0] === listedSelection) return;
    clearTreeSelection(model);
    if (listedSelection) model.getItem(listedSelection)?.select();
  }, [model, listedSelection]);

  const searchField = searchOpen && (
    <FileSearchField
      ref={attachSearch}
      name="project-files-search"
      ariaLabel={gt`Search ${{ projectName }} files`}
      value={query}
      onValueChange={handleSearchValueChange}
      onClose={closeSearch}
    />
  );
  const rootName = fileDisplayName(cwd) || projectName;
  const collapsed = showTreeHeader && rootCollapsed;
  const Chevron = collapsed ? ChevronRight : ChevronDown;

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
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
      onDragStartCapture={(event) => {
        dragMention.handleDragStart(event.nativeEvent);
        const row = event.nativeEvent
          .composedPath()
          .find(
            (node): node is Element =>
              node instanceof Element && node.hasAttribute("data-item-path"),
          );
        const path = row?.getAttribute("data-item-path");
        if (path && entriesRef.current.get(path)?.kind === "file") {
          layout?.groups.drop.current?.begin(comparisonPath(panelPath(path)), "tree");
        }
      }}
      onDragEnd={() => {
        layout?.groups.drop.current?.finish(true);
        dragMention.handleDragEnd((path) => {
          if (path !== selectedPath) model.getItem(path)?.deselect();
        });
      }}
      onKeyDown={(event) => {
        const isModPressed = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
        if (!isModPressed || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f")
          return;
        event.preventDefault();
        focusSearch();
      }}
    >
      {showTreeHeader && (
        <div className={cn(PANEL_TAB_ROW_CLASS, "gap-0.5 px-1 text-xs text-muted-foreground")}>
          {searchOpen ? (
            <>
              {searchField}
              <ExplorerAction label={gt`Close search`} icon={X} onClick={closeSearch} />
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 truncate px-1 font-medium">
                <T>Explorer</T>
              </span>
              <ExplorerAction label={gt`Search files`} icon={Search} onClick={focusSearch} />
              <ExplorerAction
                label={gt`Reveal current file`}
                icon={LocateFixed}
                disabled={!selectedPath}
                onClick={() => {
                  setRootCollapsed(false);
                  if (selectedPath) setNavigation({ ...request, file: selectedPath });
                }}
              />
            </>
          )}
        </div>
      )}
      {showTreeHeader || externalFolder ? (
        <div
          className={cn(
            showTreeHeader ? FILE_EXPLORER_ROW_CLASS : PANEL_TAB_ROW_CLASS,
            "gap-0.5 px-1 text-xs text-muted-foreground",
            showTreeHeader && "mb-1.5",
          )}
        >
          {showTreeHeader ? (
            <button
              type="button"
              aria-expanded={!collapsed}
              className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-sm text-foreground hover:bg-accent focus-visible:ring-inset focus-visible:ring-1 focus-visible:ring-ring"
              onClick={() => setRootCollapsed(!collapsed)}
            >
              <Chevron className="size-3.5 shrink-0" />
              <SharedTooltipTrigger
                label={cwd}
                render={<span className="truncate font-semibold" />}
              >
                {rootName}
              </SharedTooltipTrigger>
            </button>
          ) : (
            <SharedTooltipTrigger
              label={cwd}
              render={
                <span className="min-w-0 flex-1 truncate px-1 font-semibold text-foreground" />
              }
            >
              {rootName}
            </SharedTooltipTrigger>
          )}
          {showTreeHeader && (
            <>
              <ExplorerAction label={gt`Refresh files`} icon={RefreshCw} onClick={handleRefresh} />
              <ExplorerAction
                label={gt`Collapse all folders`}
                icon={ListCollapse}
                disabled={collapsed || !!query.trim() || !directoryPaths.length}
                onClick={() => {
                  setExpandAll(false);
                  pendingExpandedPaths.clear();
                  setAllDirectoriesExpanded(model, directoryPaths, false);
                }}
              />
            </>
          )}
          {externalFolder && (
            <ExplorerAction label={gt`Back to project`} icon={Undo2} onClick={returnToProject} />
          )}
        </div>
      ) : null}
      {!showTreeHeader && searchOpen && (
        <div className="flex shrink-0 items-center border-b px-2 py-1">{searchField}</div>
      )}
      <div className={collapsed ? "hidden" : "contents"}>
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
              clearTreeSelection(model);
              model.getItem(path)?.select();
              onOpenFile(panelPath(path), "kept");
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
              const row = event.nativeEvent
                .composedPath()
                .find(
                  (node): node is Element =>
                    node instanceof Element && node.hasAttribute("data-item-path"),
                );
              const path = row?.getAttribute("data-item-path");
              if (!path || entriesRef.current.get(path)?.kind !== "file") return;
              onOpenFile(panelPath(path), "kept");
            }}
            style={pierreTreeStyle(resolvedTheme)}
            onPointerOver={titleClippedPierreTreeRow}
          />
        )}
      </div>
    </div>
  );
}
