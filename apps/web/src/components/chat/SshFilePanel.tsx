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
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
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
import { definitionLanguage } from "@t3tools/shared/definitionLanguage";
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
import {
  FILE_CRUMB_TRIGGER_CLASS,
  FILE_SURFACE_SUBHEADER_CLASS,
  FileSurfaceAction,
} from "../files/fileSurfaceChrome";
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
  const prefix = listing.path.replace(/\/$/u, "") + "/";
  const entries = tree.showHidden
    ? listing.entries
    : listing.entries.filter(
        (entry) =>
          !entry.name.startsWith(".") ||
          current === prefix + entry.name ||
          current.startsWith(prefix + entry.name + "/"),
      );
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
              className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-1 text-left text-xs hover:bg-muted focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-info/10 aria-expanded:bg-muted/50"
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
                      "truncate",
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

function SshFolderCrumb(props: {
  path: string;
  label: string;
  current: string;
  disabled: boolean;
  showHidden: boolean;
  load: (path: string, page: number) => Promise<Listing | null>;
  onFile: (path: string) => void;
}) {
  const gt = useGT();
  const [tree, setTree] = useState<TreeState | null>(null);
  const [pending, setPending] = useState(false);
  const request = useRef(0);
  const close = () => {
    request.current++;
    setTree(null);
  };
  const browse = async (path: string, page?: number) => {
    if (tree?.expanded.has(path) && page === undefined) {
      setTree(collapseBranch(tree, path));
      return;
    }
    const id = ++request.current;
    setPending(true);
    const listing = await props.load(path, page ?? 0);
    if (id !== request.current) return;
    setPending(false);
    if (tree && listing && path !== props.path) {
      setTree({ ...tree, expanded: new Map(tree.expanded).set(path, listing) });
    } else {
      setTree({ folder: listing, expanded: new Map(), showHidden: props.showHidden });
    }
  };
  return (
    <Popover
      open={tree !== null}
      onOpenChange={(open) => {
        if (!open) return close();
        setTree({ folder: null, expanded: new Map(), showHidden: props.showHidden });
        void browse(props.path, 0);
      }}
    >
      <PopoverTrigger
        disabled={props.disabled}
        aria-label={gt`Browse ${{ folder: props.label }}`}
        render={<button type="button" className={FILE_CRUMB_TRIGGER_CLASS} />}
      >
        <span className="max-w-40 truncate">{props.label}</span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/60" />
      </PopoverTrigger>
      <PopoverPopup align="start" width="sm" padding="none">
        <div className="max-h-72 overflow-auto p-1 text-xs" aria-busy={pending}>
          {tree?.folder ? (
            <SshEntries
              listing={tree.folder}
              tree={tree}
              loading={pending}
              current={props.current}
              onFolder={(path, page) => void browse(path, page)}
              onFile={(path) => {
                close();
                props.onFile(path);
              }}
            />
          ) : pending ? (
            <div className="p-2 text-muted-foreground">{gt`Loading folder…`}</div>
          ) : (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void browse(props.path, 0)}
            >{gt`Retry loading folder`}</Button>
          )}
        </div>
      </PopoverPopup>
    </Popover>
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
  const navigate = useStableCallback(
    async (
      { line, character }: DefinitionPosition,
      signal: AbortSignal,
      client: ReturnType<typeof createWorkerClient<CppMethods>>,
    ) => {
      if (!local || !allowed || !read || !meta?.sshHost || folder || !surface.sshText) return;
      const source = surface.sshText.split("\n", line + 1)[line];
      const symbol = source?.slice(character).match(/^[a-zA-Z_]\w*/u)?.[0];
      if (!symbol) return;
      const isCurrent = () =>
        !signal.aborted &&
        selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef) ===
          surface;
      const lookup = await client
        .call("find", { contents: surface.sshText, line, character, symbol }, { signal })
        .catch(() => null);
      if (!isCurrent()) return;
      if (typeof lookup === "number") {
        toastManager.close("ssh-definition-missing");
        useRightPanelStore
          .getState()
          .openFile(threadRef, surface.relativePath, lookup, "kept", surface.sshText);
        return;
      }
      const result = await read(
        meta.filePath,
        null,
        meta.sshHost,
        undefined,
        lookup ?? symbol,
      ).catch(() => null);
      const store = useRightPanelStore.getState();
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
      store.openFile(threadRef, `ssh://${result.host}${target}`, result.line, "kept", result.text);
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
                  <SshFolderCrumb
                    path={target}
                    label={part}
                    current={meta.filePath}
                    disabled={loading}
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
      <div ref={definitionHost} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {surface.sshText !== undefined ? (
          <ReadOnlySourcePreview
            key={surface.revealRequestId}
            name={meta.basename}
            text={surface.sshText}
            pointerEventsOnScroll={canNavigate}
            wordWrap={wrap}
            onPostRender={reveal("codeView")}
          />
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
