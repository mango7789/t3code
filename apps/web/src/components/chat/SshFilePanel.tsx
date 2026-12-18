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
import { useRef, useState } from "react";
import { parseSshFileHref } from "../../markdown-links";
import {
  selectActiveRightPanelSurface,
  useRightPanelStore,
  type RightPanelSurface,
} from "../../rightPanelStore";
import { useIsClientHostEnvironment } from "../../state/clientHostEnvironment";
import { useEnvironmentScope } from "../../state/session";
import { useClientSettings } from "../../hooks/useSettings";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { FILE_SURFACE_SUBHEADER_CLASS, FileSurfaceAction } from "../files/fileSurfaceChrome";
import ReadOnlySourcePreview from "../files/ReadOnlySourcePreview";
import LargeTextViewer from "../files/LargeTextViewer";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button } from "../ui/button";

type Listing = DesktopSshDirectory & { path: string; page: number; expires: number };

function cachedPage(cache: Map<string, Listing>, key: string) {
  const value = cache.get(key);
  return value && value.expires > performance.now() ? value : null;
}

function rememberPage(
  cache: Map<string, Listing>,
  key: string,
  data: DesktopSshDirectory,
  path: string,
  page: number,
) {
  const listing = { ...data, path, page, expires: performance.now() + 15000 };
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
  const defaultWrap = useClientSettings((settings) => settings.wordWrap);
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const wrap = wrapOverride ?? defaultWrap;
  const { copyToClipboard, isCopied } = useCopyToClipboard<string>({
    target: namedClipboardTarget(surface.relativePath),
  });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [folder, setFolder] = useState<Listing | null>(null);
  const cache = useRef(new Map<string, Listing>());
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const local = useIsClientHostEnvironment(threadRef.environmentId);
  const meta = parseSshFileHref(surface.relativePath);
  const read = window.desktopBridge?.previewSshFile;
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
    const result = await read(path, null, host, page).catch(() => null);
    setLoading(false);
    if (result?.kind === "directory" && page !== undefined) {
      setFolder(rememberPage(cache.current, key, result, path, page));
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
      same ? surface.tabMode : "preview",
      result.text,
    );
  };
  const path = folder?.path ?? meta.filePath;
  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col" aria-busy={loading}>
      <div className={FILE_SURFACE_SUBHEADER_CLASS}>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-xs">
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
                onPress={() => setWrapOverride(!wrap)}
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
          {folder ? (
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
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {surface.sshText !== undefined ? (
          surface.sshText.length > 0 &&
          surface.sshText.length < 128 * 1024 &&
          !surface.revealLine ? (
            <ReadOnlySourcePreview name={meta.basename} text={surface.sshText} wordWrap={wrap} />
          ) : (
            <LargeTextViewer
              wordWrap={wrap}
              key={surface.revealRequestId}
              name={meta.basename}
              text={surface.sshText}
              delimiter={null}
              revealLine={surface.revealLine}
            />
          )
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
