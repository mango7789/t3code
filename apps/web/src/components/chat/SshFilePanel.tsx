import { fileHistoryDirection, useFileNavigation, RecordLineJump } from "../files/fileNavigation";
import { takeThumbButtonNavigation } from "../preview/thumbButtons";
import {
  AuthOrchestrationOperateScope,
  type DesktopSshDirectory,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { cn } from "~/lib/utils";
import { useTheme } from "~/hooks/useTheme";
import { MaterialEntryIcon } from "../files/MaterialEntryIcon";
import { useGT, useMessages } from "gt-react";
import { showPathMenu } from "~/fileContextMenu";
import { MenuItem } from "../ui/menu";
import { FolderMenu, FolderMenuEntry } from "../files/FolderMenu";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronsDownUpIcon,
  EyeIcon,
  EyeOffIcon,
  CopyIcon,
  DownloadIcon,
  WrapTextIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { BackgroundThreadContext } from "./backgroundThread";
import { use, useEffect, useRef, useState } from "react";
import { definitionLanguage, definitionNameAt } from "@t3tools/shared/definitionLanguage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { bindDefinitionLinks, type DefinitionPosition } from "../files/definitionLinks";
import type { CppMethods } from "../files/cppDefinition.worker";
import { createWorkerClient } from "../files/office/worker-rpc";
import { toastManager } from "../ui/toast";
import { parseSshFileHref } from "../../markdown-links";
import {
  selectActiveRightPanelSurface,
  useRightPanelStore,
  type RightPanelSurface,
} from "../../rightPanelStore";
import { useIsClientHostEnvironment } from "../../state/clientHostEnvironment";
import { useEnvironmentScope } from "../../state/session";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { FILE_SURFACE_SUBHEADER_CLASS, FileSurfaceAction } from "../files/fileSurfaceChrome";
import ReadOnlySourcePreview from "../files/ReadOnlySourcePreview";
import { useFileLineReveal } from "../files/useFileLineReveal";
import { previewPositionKey } from "../files/previewPosition";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button } from "../ui/button";

type Listing = DesktopSshDirectory & { page: number; expires: number };

function cachedPage(cache: Map<string, Listing>, key: string) {
  const value = cache.get(key);
  return value && value.expires > performance.now() ? value : null;
}

function rememberPage(
  cache: Map<string, Listing>,
  key: string,
  data: DesktopSshDirectory,
  page: number,
) {
  const listing = { ...data, page, expires: performance.now() + 15000 };
  if (cache.size >= 6) cache.clear();
  cache.set(key, listing);
  return listing;
}

function parent(path: string) {
  return path.slice(0, path.lastIndexOf("/")) || "/";
}

type TreeState = {
  folder: Listing | null;
  expanded: ReadonlyMap<string, Listing>;
  showHidden: boolean;
};

// The active panel unmounts when a file opens. Keep its tree only while the source tab exists.
const trees = new WeakMap<RightPanelSurface, TreeState>();

function visibleEntries(listing: Listing, showHidden: boolean, current: string) {
  const prefix = listing.path.replace(/\/$/u, "") + "/";
  const entries = showHidden
    ? listing.entries
    : listing.entries.filter(
        (entry) =>
          !entry.name.startsWith(".") ||
          current === prefix + entry.name ||
          current.startsWith(prefix + entry.name + "/"),
      );
  return { prefix, entries };
}

function SshEntries(props: {
  listing: Listing;
  tree: TreeState;
  current: string;
  loading: boolean;
  onFile: (path: string) => void;
  onFolder: (path: string, page?: number) => void;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const { listing, tree, current, loading, onFile, onFolder } = props;
  const { prefix, entries } = visibleEntries(listing, tree.showHidden, current);
  return (
    <>
      {!entries.length && !listing.more ? (
        <div className="px-3 py-1.5 text-xs text-muted-foreground">
          {listing.entries.length ? gt`Only hidden files` : gt`This folder is empty.`}
        </div>
      ) : null}
      {entries.map((entry) => {
        const path = prefix + entry.name;
        const child = entry.directory ? tree.expanded.get(path) : undefined;
        return (
          <div key={path}>
            <button
              type="button"
              disabled={loading}
              aria-expanded={entry.directory ? !!child : undefined}
              aria-current={path === current ? "page" : undefined}
              className="flex h-7 w-max min-w-full cursor-pointer items-center gap-1.5 rounded-md px-1 text-left text-xs hover:bg-muted focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-info/10 aria-expanded:bg-muted/50"
              onClick={() => (entry.directory ? onFolder(path) : onFile(path))}
            >
              {entry.directory ? (
                <ChevronRightIcon
                  className={cn("size-3.5 shrink-0 text-muted-foreground", child && "rotate-90")}
                />
              ) : (
                <span aria-hidden="true" className="size-3.5 shrink-0" />
              )}
              <MaterialEntryIcon
                pathValue={entry.name}
                kind={entry.directory ? "directory" : "file"}
                theme={resolvedTheme}
              />
              <SharedTooltipTrigger
                label={path}
                render={
                  <span
                    className={cn(
                      "shrink-0 whitespace-nowrap",
                      entry.directory && "font-medium",
                      entry.name.startsWith(".") && "text-muted-foreground",
                    )}
                  />
                }
              >
                {entry.name}
              </SharedTooltipTrigger>
            </button>
            {child ? (
              <div className="ml-2.5 border-l border-border pl-2">
                <SshEntries {...props} listing={child} />
              </div>
            ) : null}
          </div>
        );
      })}
      {listing.more || listing.page > 0 ? (
        <div className="flex justify-center gap-2">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Previous page`}
            disabled={loading || !listing.page}
            onClick={() => onFolder(listing.path, listing.page - 1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Next page`}
            disabled={loading || !listing.more}
            onClick={() => onFolder(listing.path, listing.page + 1)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      ) : null}
    </>
  );
}

function collapseBranch(tree: TreeState, path: string) {
  const expanded = new Map(tree.expanded);
  for (const key of expanded.keys()) {
    if (key === path || key.startsWith(path + "/")) expanded.delete(key);
  }
  return { ...tree, expanded };
}

function SshFolderMenuContent(props: {
  path: string;
  current: string;
  showHidden: boolean;
  load: (path: string, page: number) => Promise<Listing | null>;
  onFile: (path: string) => void;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [listing, setListing] = useState<Listing | null>();
  const [page, setPage] = useState(0);
  const load = useStableCallback(props.load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Each open submenu owns its SSH request; ignore replies after closing or paging.
  useEffect(() => {
    if (listing !== undefined) return;
    let active = true;
    void load(props.path, page).then((result) => {
      if (active) setListing(result);
    });
    return () => {
      active = false;
    };
  }, [load, props.path, page, listing]);

  if (listing === undefined)
    return <MenuItem density="compact" disabled>{gt`Loading folder…`}</MenuItem>;
  if (!listing)
    return (
      <MenuItem
        density="compact"
        closeOnClick={false}
        onClick={() => setListing(undefined)}
      >{gt`Retry loading folder`}</MenuItem>
    );

  const { prefix, entries } = visibleEntries(listing, props.showHidden, props.current);
  const goToPage = (next: number) => {
    setListing(undefined);
    setPage(next);
  };
  return (
    <>
      {page > 0 && (
        <MenuItem density="compact" closeOnClick={false} onClick={() => goToPage(page - 1)}>
          <ChevronLeftIcon />
          {gt`Previous page`}
        </MenuItem>
      )}
      {!entries.length && !listing.more && (
        <MenuItem density="compact" disabled>
          {listing.entries.length ? gt`Only hidden files` : gt`This folder is empty.`}
        </MenuItem>
      )}
      {entries.map((entry) => {
        const path = prefix + entry.name;
        return (
          <FolderMenuEntry
            key={path}
            path={path}
            label={entry.name}
            theme={resolvedTheme}
            muted={entry.name.startsWith(".")}
            current={path === props.current}
            onOpen={props.onFile}
          >
            {entry.directory && <SshFolderMenuContent {...props} path={path} />}
          </FolderMenuEntry>
        );
      })}
      {listing.more && (
        <MenuItem density="compact" closeOnClick={false} onClick={() => goToPage(page + 1)}>
          {gt`Next page`}
          <ChevronRightIcon />
        </MenuItem>
      )}
    </>
  );
}

export default function SshFilePanel({
  surface,
  threadRef,
  visible,
}: {
  visible: boolean;
  surface: Extract<RightPanelSurface, { kind: "file" }>;
  threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [wrap, setWordWrap] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard<string>({
    target: namedClipboardTarget(surface.relativePath),
  });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tree, setTree] = useState<TreeState>(
    () =>
      trees.get(surface) ?? {
        folder: surface.sshDirectory ? { ...surface.sshDirectory, page: 0, expires: 0 } : null,
        expanded: new Map(),
        showHidden: false,
      },
  );
  const { folder, expanded, showHidden } = tree;
  const updateTree = (next: TreeState) => {
    setTree(next);
    trees.set(surface, next);
  };
  const closeTree = () => {
    setFailed(false);
    updateTree({ ...tree, folder: null, expanded: new Map() });
  };
  const cache = useRef(new Map<string, Listing>());
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const local = useIsClientHostEnvironment(threadRef.environmentId);
  const meta = parseSshFileHref(surface.relativePath);
  const reveal = useFileLineReveal(
    surface.relativePath,
    previewPositionKey(threadRef.environmentId, threadRef.threadId, "", surface.relativePath),
    surface.revealLine,
    surface.revealRequestId,
  );
  const read = window.desktopBridge?.previewSshFile;
  const definitionHost = useRef<HTMLDivElement>(null);
  const navigation = useFileNavigation();
  const location = { path: surface.relativePath, line: surface.revealLine ?? 1, character: 0 };
  const moveInHistory = (direction: "back" | "forward") => {
    const target = navigation.move(direction, location);
    if (target) navigation.open(threadRef, target);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- SSH tabs remount on navigation, so restore the file shortcut target
  useEffect(() => {
    if (
      visible &&
      definitionHost.current &&
      navigation.takePending(surface.relativePath, surface.revealLine)
    ) {
      definitionHost.current.focus({ preventScroll: true });
    }
  }, [navigation, surface, visible]);
  const navigate = useStableCallback(
    async (
      { line, character }: DefinitionPosition,
      signal: AbortSignal,
      client: ReturnType<typeof createWorkerClient<CppMethods>>,
    ) => {
      if (!local || !allowed || !read || !meta?.sshHost || folder || !surface.sshText) return;
      const source = surface.sshText.split("\n", line + 1)[line];
      const token = definitionNameAt(source, character, "cpp");
      if (!token || !/^[a-zA-Z_]\w*$/u.test(token.name)) return;
      const { name: symbol, offset } = token;
      const isCurrent = () =>
        !signal.aborted &&
        selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef) ===
          surface;
      const lookup = await client
        .call("find", { contents: surface.sshText, line, character: offset, symbol }, { signal })
        .catch(() => null);
      if (!isCurrent()) return;
      if (typeof lookup === "number") {
        toastManager.close("ssh-definition-missing");
        const destination = { ...location, line: lookup };
        navigation.jump({ ...location, line: line + 1, character }, destination);
        navigation.open(threadRef, destination, surface.sshText);
        return;
      }
      const result = await read(
        meta.filePath,
        null,
        meta.sshHost,
        undefined,
        lookup ?? symbol,
      ).catch(() => null);
      if (!isCurrent()) return;
      if (result?.kind !== "file" || !result.line || result.host !== meta.sshHost) {
        toastManager.add({
          id: "ssh-definition-missing",
          type: "info",
          title: gt`No definition found`,
          timeout: 1800,
        });
        return;
      }
      toastManager.close("ssh-definition-missing");
      const target = result.path.split("/").map(encodeURIComponent).join("/");
      const destination = {
        path: `ssh://${result.host}${target}`,
        line: result.line,
        character: 0,
      };
      navigation.jump({ ...location, line: line + 1, character }, destination);
      navigation.open(threadRef, destination, result.text);
    },
  );
  const canNavigate =
    visible &&
    local &&
    allowed &&
    !!read &&
    !folder &&
    !!surface.sshText &&
    !!meta?.sshHost &&
    definitionLanguage(meta.filePath) === "cpp";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind shadow DOM clicks and cancel stale jumps on tab changes.
  useEffect(() => {
    if (!canNavigate || !definitionHost.current) return;
    let client: ReturnType<typeof createWorkerClient<CppMethods>> | undefined;
    const unbind = bindDefinitionLinks(definitionHost.current, (position, signal) => {
      if (!client || client.failed()) {
        client = createWorkerClient<CppMethods>(
          new Worker(new URL("../files/cppDefinition.worker.ts", import.meta.url), {
            type: "module",
          }),
        );
      }
      return navigate(position, signal, client);
    });
    return () => {
      unbind();
      client?.close();
    };
  }, [canNavigate, navigate]);
  const host = meta?.sshHost;
  const canRead = local && allowed && !!host && !!read;
  const background = use(BackgroundThreadContext);
  const isVisible = useStableCallback(() => visible && !background && canRead);
  const readEntry = async (path: string, page?: number) => {
    if (!canRead) return null;
    const key = `${host}:${page}:${path}`;
    const saved = cachedPage(cache.current, key);
    if (saved) return saved;
    const result = await read(path, null, host, page).catch(() => null);
    return result?.kind === "directory"
      ? rememberPage(cache.current, key, result, page ?? 0)
      : result;
  };
  const open = async (path: string, page?: number, mode: "root" | "branch" | "reload" = "root") => {
    if (loading || !canRead) return;
    setFailed(false);
    const display = (listing: Listing) => {
      if (mode === "branch") {
        updateTree({ ...tree, expanded: new Map(expanded).set(path, listing) });
      } else if (folder && parent(folder.path) === path && path !== folder.path) {
        updateTree({
          ...tree,
          folder: listing,
          expanded: new Map(expanded).set(folder.path, folder),
        });
      } else {
        updateTree({ ...tree, folder: listing, expanded: new Map() });
      }
    };
    if (mode === "reload") cache.current.clear();
    setLoading(true);
    const result = await readEntry(path, page);
    setLoading(false);
    const store = useRightPanelStore.getState();
    if (!isVisible() || selectActiveRightPanelSurface(store.byThreadKey, threadRef) !== surface)
      return;
    if (result?.kind === "directory") {
      display(result);
      return;
    }
    if (result?.kind !== "file") {
      setFailed(true);
      return;
    }
    const same = path === meta.filePath;
    if (same) closeTree();
    store.openFile(
      threadRef,
      same
        ? surface.relativePath
        : `ssh://${host}${path.split("/").map(encodeURIComponent).join("/")}`,
      same ? (surface.revealLine ?? undefined) : undefined,
      "kept",
      result.text,
    );
  };
  const restored = useRef<RightPanelSurface | null>(null);
  const restore = useStableCallback(() => {
    if (meta) void open(meta.filePath);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restored tabs retain the SSH address but never persist remote contents.
  useEffect(() => {
    if (!visible || background || !canRead) {
      restored.current = null;
      return;
    }
    if (folder || surface.sshText !== undefined || loading || restored.current === surface) return;
    restored.current = surface;
    restore();
  }, [visible, background, canRead, surface, folder, loading, restore]);
  if (!canRead) return <div role="alert">{gt`Unable to open file`}</div>;
  const toggleFolder = (path: string, page?: number) => {
    if (page === undefined && expanded.has(path)) {
      updateTree(collapseBranch(tree, path));
      return;
    }
    void open(path, page ?? 0, path === folder?.path ? "root" : "branch");
  };
  const path = folder?.path ?? meta.filePath;
  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col" aria-busy={loading}>
      <div className={FILE_SURFACE_SUBHEADER_CLASS}>
        <div className="flex min-w-0 flex-1 items-center overflow-x-auto text-xs [scrollbar-width:none]">
          {[host, ...path.split("/").filter(Boolean)].map((part, index, parts) => {
            const partPath = parts.slice(1, index + 1).join("/");
            const target =
              partPath === "~" ? "~/" : partPath.startsWith("~/") ? partPath : "/" + partPath;
            const current = index === parts.length - 1;
            return (
              <span
                key={target}
                onContextMenu={(event) => showPathMenu(event, target, messages)}
                className={
                  current ? "flex min-w-16 items-center gap-1" : "flex shrink-0 items-center gap-1"
                }
              >
                {current ? (
                  <SharedTooltipTrigger
                    render={<span className="truncate font-medium" />}
                    label={path}
                  >
                    {part}
                  </SharedTooltipTrigger>
                ) : (
                  <FolderMenu path={target} label={part} disabled={loading}>
                    <SshFolderMenuContent
                      path={target}
                      current={meta.filePath}
                      showHidden={showHidden}
                      onFile={(file) =>
                        file === meta.filePath && surface.sshText !== undefined
                          ? closeTree()
                          : void open(file)
                      }
                      load={async (dir, page) => {
                        const result = await readEntry(dir, page);
                        return result?.kind === "directory" ? result : null;
                      }}
                    />
                  </FolderMenu>
                )}
              </span>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {!folder && surface.sshText !== undefined ? (
            <>
              <FileSurfaceAction
                label={wrap ? gt`Disable word wrap` : gt`Enable word wrap`}
                pressed={wrap}
                onPress={() => setWordWrap(!wrap)}
              >
                <WrapTextIcon className="size-3.5" />
              </FileSurfaceAction>
              <FileSurfaceAction
                label={isCopied ? gt`Copied` : gt`Copy contents`}
                onPress={() => copyToClipboard(surface.sshText ?? "", path)}
              >
                {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
              </FileSurfaceAction>
              <FileSurfaceAction
                label={gt`Save file`}
                onPress={() => {
                  const url = URL.createObjectURL(
                    new Blob([surface.sshText ?? ""], { type: "text/plain;charset=utf-8" }),
                  );
                  const link = document.createElement("a");
                  link.download = meta.basename;
                  link.href = url;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                <DownloadIcon className="size-3.5" />
              </FileSurfaceAction>
            </>
          ) : null}
          {folder ? (
            <>
              <FileSurfaceAction
                label={showHidden ? gt`Hide hidden files` : gt`Show hidden files`}
                pressed={showHidden}
                disabled={loading}
                onPress={() => updateTree({ ...tree, showHidden: !showHidden })}
              >
                {showHidden ? (
                  <EyeOffIcon className="size-3.5" />
                ) : (
                  <EyeIcon className="size-3.5" />
                )}
              </FileSurfaceAction>
              <FileSurfaceAction
                label={gt`Collapse all folders`}
                disabled={loading || !expanded.size}
                onPress={() => updateTree({ ...tree, expanded: new Map() })}
              >
                <ChevronsDownUpIcon className="size-3.5" />
              </FileSurfaceAction>
            </>
          ) : null}
          <FileSurfaceAction
            label={loading ? gt`Loading` : gt`Reload`}
            disabled={loading}
            onPress={() => void open(path, folder?.page, "reload")}
          >
            <RefreshCwIcon className="size-3.5" />
          </FileSurfaceAction>
          <FileSurfaceAction
            label={folder ? gt`Parent folder` : gt`File explorer`}
            disabled={loading || path === "/"}
            onPress={() => void open(parent(path), 0)}
          >
            {folder ? (
              <ArrowUpIcon className="size-3.5" />
            ) : (
              <FolderOpenIcon className="size-3.5" />
            )}
          </FileSurfaceAction>
          {folder && surface.sshText !== undefined ? (
            <FileSurfaceAction label={gt`Close`} disabled={loading} onPress={closeTree}>
              <XIcon className="size-3.5" />
            </FileSurfaceAction>
          ) : null}
        </div>
      </div>
      {failed ? (
        <div
          role="alert"
          className="px-3 py-2 text-xs text-destructive"
        >{gt`Unable to open file`}</div>
      ) : null}
      <div
        ref={definitionHost}
        tabIndex={-1}
        onMouseUp={(event) => takeThumbButtonNavigation(event, moveInHistory)}
        onKeyDownCapture={(event) => {
          const direction = fileHistoryDirection(
            event.nativeEvent,
            event.currentTarget.ownerDocument.defaultView!.navigator.platform,
          );
          if (!direction) return;
          event.preventDefault();
          event.stopPropagation();
          moveInHistory(direction);
        }}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {surface.sshText !== undefined ? (
          <RecordLineJump value={(line) => navigation.jump(location, { ...location, line })}>
            <ReadOnlySourcePreview
              key={surface.revealRequestId}
              name={meta.basename}
              text={surface.sshText}
              pointerEventsOnScroll={canNavigate}
              wordWrap={wrap}
              onPostRender={reveal("codeView")}
            />
          </RecordLineJump>
        ) : !folder ? (
          <div className="flex flex-1 items-center justify-center">
            {failed ? (
              <Button size="sm" variant="outline" onClick={() => void open(path)}>
                {gt`Reload`}
              </Button>
            ) : (
              <span role="status" className="text-xs text-muted-foreground">{gt`Loading`}</span>
            )}
          </div>
        ) : null}
        {folder ? (
          <div
            key={folder.path + ":" + folder.page}
            className="absolute inset-0 z-30 flex flex-col overflow-auto bg-background p-1"
          >
            <SshEntries
              listing={folder}
              tree={tree}
              current={meta.filePath}
              loading={loading}
              onFolder={toggleFolder}
              onFile={(child) =>
                child === meta.filePath && surface.sshText !== undefined
                  ? closeTree()
                  : void open(child)
              }
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
