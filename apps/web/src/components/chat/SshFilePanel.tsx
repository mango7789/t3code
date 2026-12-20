import {
  AuthOrchestrationOperateScope,
  type DesktopSshDirectory,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useTheme } from "~/hooks/useTheme";
import { MaterialEntryIcon } from "../files/MaterialEntryIcon";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  WrapTextIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { definitionLanguage } from "@t3tools/shared/definitionLanguage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { bindDefinitionLinks, type DefinitionPosition } from "../files/definitionLinks";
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

export default function SshFilePanel({
  surface,
  threadRef,
}: {
  surface: Extract<RightPanelSurface, { kind: "file" }>;
  threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [wrap, setWordWrap] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard<string>({
    target: namedClipboardTarget(surface.relativePath),
  });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [folder, setFolder] = useState<Listing | null>(() =>
    surface.sshDirectory ? { ...surface.sshDirectory, page: 0, expires: 0 } : null,
  );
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
    async ({ line, character }: DefinitionPosition, signal: AbortSignal) => {
      if (!local || !allowed || !read || !meta?.sshHost || folder || !surface.sshText) return;
      const source = surface.sshText.split("\n", line + 1)[line];
      const symbol = source?.slice(character).match(/^[a-zA-Z_]\w*/u)?.[0];
      if (!symbol) return;
      const result = await read(meta.filePath, null, meta.sshHost, undefined, symbol).catch(
        () => null,
      );
      const store = useRightPanelStore.getState();
      if (signal.aborted || selectActiveRightPanelSurface(store.byThreadKey, threadRef) !== surface)
        return;
      if (result?.kind !== "file" || !result.line || result.host !== meta.sshHost) {
        toastManager.add({ type: "info", title: gt`No definition found` });
        return;
      }
      const target = result.path.split("/").map(encodeURIComponent).join("/");
      store.openFile(threadRef, `ssh://${result.host}${target}`, result.line, "kept", result.text);
    },
  );
  const canNavigate =
    local &&
    allowed &&
    !!read &&
    !folder &&
    !!surface.sshText &&
    !!meta?.sshHost &&
    definitionLanguage(meta.filePath) === "cpp";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind shadow DOM clicks and cancel stale jumps on tab changes.
  useEffect(() => {
    if (canNavigate && definitionHost.current)
      return bindDefinitionLinks(definitionHost.current, navigate);
  }, [canNavigate, navigate]);
  if (!local || !allowed || !meta?.sshHost || !read)
    return <div role="alert">{gt`Unable to open file`}</div>;
  const host = meta.sshHost;
  const open = async (path: string, page?: number, refresh = false) => {
    if (loading) return;
    setFailed(false);
    const key = `${host}:${page}:${path}`;
    const saved = cachedPage(cache.current, key);
    if (!refresh && saved) {
      setFolder(saved);
      return;
    }
    setLoading(true);
    const result = await read(path, null, host, page).catch(() => {
      setFailed(true);
      return null;
    });
    setLoading(false);
    if (result === null) return;
    if (result.kind === "directory") {
      setFolder(rememberPage(cache.current, key, result, page ?? 0));
      return;
    }
    if (result?.kind !== "file") {
      setFailed(true);
      return;
    }
    const store = useRightPanelStore.getState();
    if (selectActiveRightPanelSurface(store.byThreadKey, threadRef) !== surface) return;
    const same = path === meta.filePath;
    setFolder(null);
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
  const path = folder?.path ?? meta.filePath;
  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col" aria-busy={loading}>
      <div className={FILE_SURFACE_SUBHEADER_CLASS}>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-xs [scrollbar-width:none]">
          {[host, ...path.split("/").filter(Boolean)].map((part, index, parts) => {
            const target = "/" + parts.slice(1, index + 1).join("/");
            const current = index === parts.length - 1;
            return (
              <span
                key={target}
                className={
                  current ? "flex min-w-16 items-center gap-1" : "flex shrink-0 items-center gap-1"
                }
              >
                {index > 0 ? (
                  <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/60" />
                ) : null}
                {current ? (
                  <SharedTooltipTrigger
                    render={<span className="truncate font-medium" />}
                    label={path}
                  >
                    {part}
                  </SharedTooltipTrigger>
                ) : (
                  <button
                    type="button"
                    disabled={loading}
                    className="cursor-pointer rounded-sm text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() => void open(target, 0)}
                  >
                    {part}
                  </button>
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
          <FileSurfaceAction
            label={loading ? gt`Loading` : gt`Reload`}
            disabled={loading}
            onPress={() => void open(path, folder?.page, true)}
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
            <FileSurfaceAction
              label={gt`Close`}
              disabled={loading}
              onPress={() => {
                setFolder(null);
                setFailed(false);
              }}
            >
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
            wordWrap={wrap}
            onPostRender={reveal("codeView")}
          />
        ) : !folder ? (
          <div className="flex flex-1 items-center justify-center">
            <Button size="sm" variant="outline" disabled={loading} onClick={() => void open(path)}>
              {loading ? gt`Loading` : gt`Open file`}
            </Button>
          </div>
        ) : null}
        {folder ? (
          <div
            key={folder.path + ":" + folder.page}
            className="absolute inset-0 z-30 flex flex-col overflow-auto bg-background p-1"
          >
            {!folder.entries.length && !folder.more ? (
              <span className="p-3 text-xs text-muted-foreground">{gt`This folder is empty.`}</span>
            ) : null}
            {folder.entries.map((entry) => {
              const child = folder.path.replace(/\/$/u, "") + "/" + entry.name;
              return (
                <button
                  key={entry.name}
                  type="button"
                  disabled={loading}
                  aria-current={child === meta.filePath ? "page" : undefined}
                  className="flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-info/10"
                  onClick={() =>
                    child === meta.filePath && surface.sshText !== undefined
                      ? setFolder(null)
                      : void open(child, entry.directory ? 0 : undefined)
                  }
                >
                  <MaterialEntryIcon
                    pathValue={entry.name}
                    kind={entry.directory ? "directory" : "file"}
                    theme={resolvedTheme}
                  />
                  <span className="break-all">{entry.name}</span>
                </button>
              );
            })}
            {folder.more || folder.page > 0 ? (
              <div className="flex justify-center gap-2">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={gt`Previous page`}
                  disabled={loading || !folder.page}
                  onClick={() => void open(path, folder.page - 1)}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={gt`Next page`}
                  disabled={loading || !folder.more}
                  onClick={() => void open(path, folder.page + 1)}
                >
                  <ChevronRightIcon />
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
