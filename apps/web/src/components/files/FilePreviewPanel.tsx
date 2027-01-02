import { FileEditorGroups } from "./FileEditorGroups";
import {
  useFileNavigation,
  fileHistoryDirection,
  RecordLineJump,
  type FileLocation,
} from "./fileNavigation";
import { takeThumbButtonNavigation } from "../preview/thumbButtons";
import { FILE_EXPLORER_ROW_CLASS, FilePanelLayoutContext } from "./filePanelLayout";
import { includeLanguage } from "./sourceDecorations";
import { SOURCE_PANE_CLASS, SourceTools } from "./SourceTools";
import { useFileFolding } from "./fileFolding";
import { mixedLineEndings } from "./editorLineEndings";
import { useGitGutter, withChangeBlock, InlineChange } from "./useGitGutter";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { type FileTabMode, useRightPanelStore } from "~/rightPanelStore";
import { DownloadIcon, Code2Icon, EyeIcon, QuoteIcon, Table2Icon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { type MessageResolver } from "~/i18n/messages";
import { useFilePreviewReveal } from "~/fileContextMenu";
import { FileComparison } from "./FileComparison";
import { FileSaveConflict } from "./FileSaveConflict";
import { joinHostPath } from "./filePath";
import { ProjectContentSearch } from "../search/ProjectContentSearchDialog";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { Spinner } from "~/components/ui/spinner";
import {
  type AssetResource,
  AuthPreviewOperateScope,
  type EditorId,
  type EnvironmentId,
  type ProjectId,
  type ResolvedKeybindingsConfig,
  type ProjectContentMatch,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { filePreviewDelimiter } from "@t3tools/shared/delimitedPreview";
import { AuthFilesystemWriteScope, AuthTerminalOperateScope } from "@t3tools/contracts";
import {
  isWorkspaceAudioPreviewPath,
  isWorkspaceImagePreviewPath,
  isWorkspaceFontPreviewPath,
  isWorkspaceVideoPreviewPath,
  officePreviewKind,
  binaryPreviewKind,
  filePreviewKind,
} from "@t3tools/shared/filePreview";
import { useAtomValue } from "@effect/atom-react";
import { normalizeLineBreaks, type FileContents, type SelectedLineRange } from "@pierre/diffs";
import {
  Editor,
  type EditorChangeEvent,
  type EditorFactory,
  type EditorOptions,
} from "@pierre/diffs/edit";
import { EditProvider, File, Virtualizer } from "@pierre/diffs/react";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { useEditableAfterHighlight } from "./useEditableAfterHighlight";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { mediaFileReference } from "@t3tools/client-runtime/media-reference";
import { FolderOpen, FolderTree, Globe2 } from "lucide-react";
import * as Schema from "effect/Schema";
import {
  lazy,
  Suspense,
  useContext,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";

import { isBrowserPreviewFile, openFileInPreview } from "~/browser/openFileInPreview";
import { useAssetUrlRefresh, useAssetUrlState } from "~/assets/assetUrls";
import { clientHostEnvironmentAtom } from "~/state/clientHostEnvironment";
import { OpenInPicker } from "~/components/chat/OpenInPicker";
import { fileManagerActionForPath } from "~/components/chat/OpenInPicker.logic";
import { MediaVideoPlayer } from "~/components/media/MediaVideoPlayer";
import { MediaActions, type MediaActionSource } from "~/components/media/MediaActions";
import { useRemoteOpenState } from "~/remoteOpen";
import { useClientSettings } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import { searchMatchPosition, sourceCharacter } from "./fileLineReveal";
import { useStableCallback } from "~/hooks/useStableCallback";
import { getLocalStorageItem, setLocalStorageItem, useLocalStorage } from "~/hooks/useLocalStorage";
import { useDiffThemeName } from "~/lib/diffRendering";
import { observeResize } from "~/lib/observeResize";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { cn } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import type { ChatFileAttachment } from "~/types";
import { Button } from "~/components/ui/button";
import { isHostPath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { ScrollArea } from "~/components/ui/scroll-area";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { buildFileReviewComment, type ReviewCommentContext } from "~/reviewCommentContext";
import { assetEnvironment } from "~/state/assets";
import { usePreviewAvailable } from "~/browser/previewRuntime";
import { useEnvironmentHttpBaseUrl, usePrimaryEnvironmentId } from "~/state/environments";
import { hostEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { previewEnvironment } from "~/state/preview";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { bindDefinitionLinks, type DefinitionPosition } from "./definitionLinks";
import { definitionLanguage } from "@t3tools/shared/definitionLanguage";
import { projectDefinition } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import type { AttachPreviewFile } from "../media/mediaContent";
import { AttachmentFilePreview } from "./AttachmentFilePreview";
import { AudioPreview, browserCanPlayAudio } from "./AudioPreview";
import { BrowserDocumentFrame, isPdfPreviewFile } from "./BrowserDocumentFrame";
import { DelimitedTablePreview } from "./DelimitedTablePreview";
import { FileCommentTarget } from "./RegionComment";
import { PreviewImage } from "./PreviewImage";
import FileBrowserPanel from "./FileBrowserPanel";
import { FileExplorerPane } from "./FileExplorerPane";
import { FileBreadcrumbs } from "./FileBreadcrumbs";
import { ChunkedMarkdown } from "./ChunkedMarkdown";
import {
  keepCaretVisibleOnWrap,
  PreviewPositionKey,
  previewPositionKey,
  rememberFileCaret,
  restoreFileCaret,
} from "./previewPosition";
import { splitMarkdown } from "@t3tools/shared/markdownChunks";
import {
  type FileCommentAnnotationEntry,
  type FileCommentAnnotationGroup,
  type FileCommentLineAnnotation,
  formatFileCommentRange,
  nextFileCommentId,
  normalizeFileCommentRange,
  remapFileCommentAnnotations,
  filterFileCommentAnnotations,
} from "./fileCommentAnnotations";
import { clearFileEditorNativeSelection, installFileEditorDismissal } from "./fileEditorDismissal";
import {
  editorCursorCSS,
  FILE_LINK_REVEAL_UNSAFE_CSS,
  FILE_SURFACE_SUBHEADER_CLASS,
  FileSurfaceAction,
  FileSizeNotice,
  FileSurfaceFailure,
  FileSurfaceLoading,
  observeCursorMotion,
} from "./fileSurfaceChrome";
import SourceFilePreview, { type ReadOnlySourceQuoteSelection } from "./ReadOnlySourcePreview";
import {
  type FileLineSelectionRange,
  useSourceSelectionMenu,
  resolveEditorSelectedLineRange,
} from "./FileSelectionToolbar";
import LargeFilePreview from "./LargeFilePreview";
import { FULL_TEXT_MAX_BYTES, previewLimitBytes } from "./largeTextProtocol";
import { hasOverlongLine, MAX_EDITABLE_LINE_LENGTH } from "./previewSizeGuard";
import {
  WordHighlights,
  useFileLineReveal,
  resolveRevealLine,
  type FilePostRender,
} from "./useFileLineReveal";
import { DiffCommentAnnotation } from "../diffs/DiffCommentAnnotation";
import { projectFileCacheKey } from "./fileContentRevision";
import {
  filePreviewReadErrorMessage,
  isHtmlPreviewFile,
  isMarkdownPreviewFile,
  resolveFilePreviewPath,
  shouldShowFileExplorer,
  workspaceAssetResource,
} from "./filePreviewMode";
import { setMarkdownTaskChecked } from "@t3tools/shared/markdownTaskEdits";
import { changeFileSaveSession, useFileSaveSession } from "./fileSaveSessions";
import {
  getOptimisticProjectFileQueryData,
  getProjectFileContents,
  useProjectFileQuery,
} from "./projectFilesQueryState";

interface FilePreviewPanelProps {
  secondary?: boolean;
  mirror?: boolean;
  other?: React.ReactNode;
  environmentId: EnvironmentId;
  cwd: string;
  projectName: string;
  projectId?: ProjectId | undefined;
  relativePath: string | null;
  attachment?: ChatFileAttachment;
  onAttachFile?: AttachPreviewFile | undefined;
  onSendComment?: ((id: string) => void) | undefined;
  threadRef: ScopedThreadRef;
  composerDraftTarget: ScopedThreadRef | DraftId;
  keybindings: ResolvedKeybindingsConfig;
  availableEditors: ReadonlyArray<EditorId>;
  openInShortcutEnabled: boolean;
  revealLine: number | null;
  revealColumn?: number | undefined;
  revealRequestId: number;
  onOpenFile: (relativePath: string, tabMode?: FileTabMode) => void;
  onNavigateFolder: (relativePath: string, resolved?: boolean) => void;
  explorer?: boolean;
  onPendingChange: (relativePath: string, pending: boolean) => void;
  selectedFilePending: boolean;
  workspaceMutationId: string | null;
}

const MermaidFilePreview = lazy(() =>
  import("./MermaidFilePreview").then((module) => ({ default: module.MermaidFilePreview })),
);

const FILE_EXPLORER_STORAGE_KEY = "t3code.fileExplorerOpen";
const RENDER_MARKDOWN_STORAGE_KEY = "t3code.renderMarkdown";
const RENDER_BROWSER_FILE_STORAGE_KEY = "t3code.renderBrowserFile";
const RENDER_TABLE_STORAGE_KEY = "t3code.renderTable";

function WorkspaceImagePreview(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly draft: boolean;
  readonly absolutePath: string;
  readonly workspaceRoot: string;
  readonly alt: string;
  readonly workspaceMutationId: string | null;
  readonly refreshRevision: number;
}) {
  const isLocalFile = useAtomValue(clientHostEnvironmentAtom(props.environmentId));
  const reference = mediaFileReference(props.absolutePath, props.workspaceRoot);
  const media = workspaceAssetResource({
    kind: "media-file",
    threadRef: props.threadRef,
    draft: props.draft,
    workspaceRoot: props.workspaceRoot,
    absolutePath: props.absolutePath,
  });
  // A missing workspace image must not fall back to the same path on the client.
  const resource =
    media._tag === "media-file" && reference.relativePath !== undefined
      ? { ...media, hostOnly: true as const }
      : media;
  const assetRevision = withRefreshRevision(props.workspaceMutationId, props.refreshRevision);
  const assetUrl = useAssetUrlState(props.environmentId, resource, assetRevision);
  const fileRevision = assetUrl._tag === "Success" ? assetUrl.fileRevision : undefined;
  // An explicit refresh must retry a failed image even when the file hasn't changed.
  const revision = withRefreshRevision(
    fileRevision ?? props.workspaceMutationId,
    props.refreshRevision,
  );
  const revisionSuffix =
    revision === null
      ? ""
      : `${assetUrl._tag === "Success" && assetUrl.url.includes("?") ? "&" : "?"}${fileRevision !== undefined ? "file" : "workspace"}-revision=${encodeURIComponent(revision)}`;
  const imageUrl = assetUrl._tag === "Success" ? `${assetUrl.url}${revisionSuffix}` : null;
  const actionsSource: MediaActionSource = {
    kind: "image",
    name: props.alt,
    src: imageUrl,
    reference,
    asset: { environmentId: props.environmentId, resource },
  };

  if (assetUrl._tag === "Failure") {
    return (
      <MediaActions source={actionsSource}>
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-xs leading-relaxed text-destructive">
          <T>Unable to load workspace image.</T>
        </div>
      </MediaActions>
    );
  }

  return assetUrl._tag === "Success" && imageUrl !== null ? (
    <MediaActions source={actionsSource}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <PreviewImage key={imageUrl} src={imageUrl} name={props.alt} isLocalFile={isLocalFile} />
      </div>
    </MediaActions>
  ) : (
    <div className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground">
      <Spinner size="lg" />
    </div>
  );
}

interface HtmlPreviewFrame {
  readonly revision: string | null;
  readonly url: string;
  /** When the loaded page's grant is about to expire and a fresh URL has to replace it. */
  readonly renewAt: number;
}

const HTML_PREVIEW_RENEW_BEFORE_EXPIRY_MS = 2 * 60_000;
// Grants last an hour. A client clock far from the server's would otherwise renew at once, forever.
const HTML_PREVIEW_MIN_GRANT_HOLD_MS = 3 * 60_000;
const HTML_PREVIEW_MAX_GRANT_HOLD_MS = 60 * 60_000;

const htmlPreviewFrame = (
  minted: { readonly revision: string | null; readonly url: string; readonly expiresAt: number },
  now: number,
): HtmlPreviewFrame => ({
  revision: minted.revision,
  url: minted.url,
  renewAt: Math.min(
    Math.max(
      minted.expiresAt - HTML_PREVIEW_RENEW_BEFORE_EXPIRY_MS,
      now + HTML_PREVIEW_MIN_GRANT_HOLD_MS,
    ),
    now + HTML_PREVIEW_MAX_GRANT_HOLD_MS,
  ),
});

function withRefreshRevision(
  workspaceMutationId: string | null,
  refreshRevision: number,
): string | null {
  if (refreshRevision === 0) return workspaceMutationId;
  return workspaceMutationId === null
    ? `refresh:${refreshRevision}`
    : `${workspaceMutationId}:refresh:${refreshRevision}`;
}

export function WorkspaceBrowserPreview(props: {
  readonly actionsTarget?: HTMLElement | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly draft: boolean;
  readonly absolutePath: string;
  readonly workspaceRoot: string;
  readonly title: string;
  readonly workspaceMutationId: string | null;
  readonly contentVersion?: string | undefined;
  readonly refreshRevision?: number;
}) {
  const messages = useMessages();
  const isLocalFile = useAtomValue(clientHostEnvironmentAtom(props.environmentId));
  const pdf = isPdfPreviewFile(props.absolutePath);
  const resource = workspaceAssetResource({
    kind: pdf ? "media-file" : "workspace-file",
    threadRef: props.threadRef,
    draft: props.draft,
    workspaceRoot: props.workspaceRoot,
    absolutePath: props.absolutePath,
  });
  const baseRevision =
    !pdf && props.contentVersion
      ? props.workspaceMutationId === null
        ? `content:${props.contentVersion}`
        : `${props.workspaceMutationId}:content:${props.contentVersion}`
      : props.workspaceMutationId;
  const assetRevision = withRefreshRevision(baseRevision, props.refreshRevision ?? 0);
  // Each workspace mutation or manual refresh re-mints the URL: a file outside the workspace is
  // signed by its inode, which an atomic replace changes.
  const assetUrl = useAssetUrlState(props.environmentId, resource, assetRevision);
  const refreshAssetUrl = useAssetUrlRefresh(props.environmentId, resource);
  // Servers that report the file's revision let an unchanged page stay loaded; older ones only
  // offer the workspace mutation, which changes after every command.
  const fileRevision = assetUrl._tag === "Success" ? assetUrl.fileRevision : undefined;
  const latestRevision = withRefreshRevision(
    fileRevision ?? props.workspaceMutationId,
    props.refreshRevision ?? 0,
  );
  // The HTML frame keeps the URL it loaded, so it moves only once a re-minted URL has arrived.
  const [frame, setFrame] = useState<HtmlPreviewFrame | null>(null);
  const [endingGrant, setEndingGrant] = useState<string | null>(null);
  const grantEnding = frame !== null && endingGrant === frame.url;
  if (
    !pdf &&
    assetUrl._tag === "Success" &&
    (frame === null ||
      (!assetUrl.waiting &&
        (frame.revision !== latestRevision || (grantEnding && frame.url !== assetUrl.url))))
  ) {
    const { url, expiresAt } = assetUrl;
    setFrame(() => htmlPreviewFrame({ revision: latestRevision, url, expiresAt }, Date.now()));
  }
  const renewGrant = useEffectEvent((url: string) => {
    setEndingGrant(url);
    // A command may have minted the next URL already; otherwise ask for it.
    if (assetUrl._tag === "Success" && assetUrl.url === url) {
      void refreshAssetUrl().catch(() => undefined);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mints a fresh URL shortly before the loaded page's grant expires
  useEffect(() => {
    if (frame === null) return;
    const timer = setTimeout(() => renewGrant(frame.url), frame.renewAt - Date.now());
    return () => clearTimeout(timer);
  }, [frame]);
  const revision = pdf ? latestRevision : (frame?.revision ?? latestRevision);
  const url =
    assetUrl._tag !== "Success" ? null : pdf ? assetUrl.url : (frame?.url ?? assetUrl.url);
  const revisionSuffix =
    revision === null
      ? ""
      : `${url?.includes("?") ? "&" : "?"}${fileRevision !== undefined ? "file" : "workspace"}-revision=${encodeURIComponent(revision)}`;

  if (assetUrl._tag === "Failure") {
    return (
      <FileSurfaceFailure
        message={messages(msg("This file is unavailable."))}
        onRetry={() => void refreshAssetUrl().catch(() => undefined)}
      />
    );
  }
  if (
    assetUrl._tag !== "Success" ||
    (pdf && assetUrl.fileRevision === undefined && assetUrl.waiting)
  ) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground">
        <Spinner size="lg" />
      </div>
    );
  }
  const documentId = `${props.environmentId}:${resource._tag}:${props.threadRef.threadId}:${props.absolutePath}`;
  const save = pdf ? (
    <WorkspacePdfSaveAction
      environmentId={props.environmentId}
      resource={resource}
      name={props.title}
    />
  ) : null;
  return (
    <>
      <BrowserDocumentFrame
        src={`${url}${revisionSuffix}`}
        documentKey={`${documentId}:${revision}${pdf ? "" : `:${frame?.renewAt}`}`}
        documentId={documentId}
        title={props.title}
        pdf={pdf}
        isLocalFile={isLocalFile}
        threadRef={props.threadRef}
        pdfActions={props.actionsTarget === undefined ? save : null}
      />
    </>
  );
}

function WorkspacePdfSaveAction(props: {
  readonly environmentId: EnvironmentId;
  readonly resource: AssetResource;
  readonly name: string;
}) {
  const m = useMessages();
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const refreshAssetUrl = useAssetUrlRefresh(props.environmentId, props.resource);
  return (
    <FileSurfaceAction
      label={saving ? gt`Preparing file…` : gt`Save file`}
      disabled={saving}
      onPress={() => {
        setSaving(true);
        void (async () => {
          const url = await refreshAssetUrl();
          if (!url) throw new Error(gt`Reconnect to the environment and try again.`);
          const response = await fetch(url);
          if (!response.ok) throw new Error(gt`The file could not be loaded. Try again.`);
          // Blob downloads keep desktop's custom app scheme from navigating to an external browser.
          const downloadUrl = URL.createObjectURL(await response.blob());
          setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000);
          const anchor = document.createElement("a");
          anchor.href = downloadUrl;
          anchor.download = props.name.split(/[\\/]/).at(-1) || props.name;
          anchor.click();
        })()
          .catch((cause: unknown) =>
            toastManager.add({
              type: "error",
              title: gt`Could not save file`,
              description: thrownErrorMessage(cause, m) ?? gt`Please try again.`,
            }),
          )
          .finally(() => setSaving(false));
      }}
    >
      <DownloadIcon className="size-3.5" />
    </FileSurfaceAction>
  );
}

function WorkspaceVideoPreview(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly draft: boolean;
  readonly absolutePath: string;
  readonly workspaceRoot: string;
  readonly name: string;
  readonly workspaceMutationId: string | null;
  readonly refreshRevision: number;
}) {
  const resource = workspaceAssetResource({
    kind: "media-file",
    threadRef: props.threadRef,
    draft: props.draft,
    workspaceRoot: props.workspaceRoot,
    absolutePath: props.absolutePath,
  });
  // Each workspace mutation re-mints the URL, so an edited file loads its new bytes.
  const assetUrl = useAssetUrlState(
    props.environmentId,
    resource,
    withRefreshRevision(props.workspaceMutationId, props.refreshRevision),
  );
  const refreshAssetUrl = useAssetUrlRefresh(props.environmentId, resource);
  // Servers that report the file's revision let an unchanged file stay loaded; older ones
  // only offer the workspace mutation, which changes after every command. The revision also
  // goes in the URL, since two mints in the same millisecond sign identical URLs.
  const fileRevision = assetUrl._tag === "Success" ? assetUrl.fileRevision : undefined;
  const revision = withRefreshRevision(
    fileRevision ?? props.workspaceMutationId,
    props.refreshRevision,
  );
  const revisionSuffix =
    revision === null
      ? ""
      : `${assetUrl._tag === "Success" && assetUrl.url.includes("?") ? "&" : "?"}${fileRevision !== undefined ? "file" : "workspace"}-revision=${encodeURIComponent(revision)}`;
  const latestUrl = assetUrl._tag === "Success" ? `${assetUrl.url}${revisionSuffix}` : null;

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
      <MediaVideoPlayer
        src={latestUrl}
        sourceFailed={assetUrl._tag === "Failure"}
        label={props.name}
        revision={revision}
        preload="metadata"
        className="flex h-full min-h-0 w-full max-w-5xl items-center justify-center"
        videoClassName="aspect-auto max-h-full w-auto max-w-full"
        onRetry={refreshAssetUrl}
        actionsSource={{
          kind: "video",
          name: props.name,
          src: latestUrl,
          reference: mediaFileReference(props.absolutePath, props.workspaceRoot),
          asset: { environmentId: props.environmentId, resource },
        }}
      />
    </div>
  );
}

function WorkspaceAudioPreview(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly draft: boolean;
  readonly absolutePath: string;
  readonly workspaceRoot: string;
  readonly name: string;
  readonly workspaceMutationId: string | null;
  readonly refreshRevision: number;
}) {
  const gt = useGT();
  const resource = workspaceAssetResource({
    kind: "media-file",
    threadRef: props.threadRef,
    draft: props.draft,
    workspaceRoot: props.workspaceRoot,
    absolutePath: props.absolutePath,
  });
  const assetUrl = useAssetUrlState(
    props.environmentId,
    resource,
    withRefreshRevision(props.workspaceMutationId, props.refreshRevision),
  );
  const refreshAssetUrl = useAssetUrlRefresh(props.environmentId, resource);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const fileRevision = assetUrl._tag === "Success" ? assetUrl.fileRevision : undefined;
  const revision = withRefreshRevision(
    fileRevision ?? props.workspaceMutationId,
    props.refreshRevision,
  );
  const revisionSuffix =
    revision === null
      ? ""
      : `${assetUrl._tag === "Success" && assetUrl.url.includes("?") ? "&" : "?"}${fileRevision !== undefined ? "file" : "workspace"}-revision=${encodeURIComponent(revision)}`;
  const url = assetUrl._tag === "Success" ? `${assetUrl.url}${revisionSuffix}` : null;
  if (assetUrl._tag === "Failure" || (url !== null && failedUrl === url)) {
    return (
      <FileSurfaceFailure
        message={gt`Unable to load audio.`}
        onRetry={() => {
          setFailedUrl(null);
          void refreshAssetUrl().catch(() => undefined);
        }}
      />
    );
  }
  if (url === null) return <FileSurfaceLoading />;
  return (
    <AudioPreview
      src={url}
      name={props.name}
      revision={revision}
      onError={() => setFailedUrl(url)}
    />
  );
}

function WorkspaceDocumentPreview(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly draft: boolean;
  readonly document: boolean;
  readonly sourceOnly: boolean;
  readonly absolutePath: string;
  readonly workspaceRoot: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly workspaceMutationId: string | null;
  readonly refreshRevision: number;
  readonly actionsTarget: HTMLElement | null | undefined;
}) {
  const resource =
    props.draft && props.document
      ? {
          _tag: "draft-workspace-file" as const,
          cwd: props.workspaceRoot,
          path: props.absolutePath,
        }
      : {
          _tag: "media-file" as const,
          threadId: props.threadRef.threadId,
          path: props.absolutePath,
          ...(props.document ? {} : { disposition: "attachment" as const }),
        };
  const gt = useGT();
  // Drafts keep reloading on every workspace mutation, as before.
  const revisioned = resource._tag === "media-file";
  const assetUrl = useAssetUrlState(
    props.environmentId,
    revisioned ? resource : null,
    props.workspaceMutationId ?? undefined,
  );
  const resolved =
    assetUrl._tag === "Success" ? (assetUrl.fileRevision ?? props.workspaceMutationId) : undefined;
  // A reconnect reports Loading and keeps the last revision, so the open file stays loaded;
  // a failure (say the file was deleted) remounts so the preview shows its error.
  const [shown, setShown] = useState(resolved);
  if (resolved !== undefined && resolved !== shown) setShown(resolved);
  const revision = !revisioned
    ? props.workspaceMutationId
    : assetUrl._tag === "Failure"
      ? `failure:${props.workspaceMutationId}`
      : (resolved ?? shown);
  // Waiting on the first revision keeps the preview from mounting twice when it opens.
  if (revisioned && revision === undefined && assetUrl._tag === "Loading") {
    return <FileSurfaceLoading />;
  }
  return (
    <AttachmentFilePreview
      key={`${revision}:${props.refreshRevision}`}
      name={props.name}
      mimeType="application/octet-stream"
      sizeBytes={props.sizeBytes}
      asset={{ environmentId: props.environmentId, resource }}
      origin={gt({ context: "label for a file opened from the workspace" })`File`}
      sourceOnly={props.sourceOnly}
      actionsTarget={props.actionsTarget}
    />
  );
}

const EMPTY_REVIEW_COMMENTS: ReadonlyArray<ReviewCommentContext> = [];

const createFileEditor: EditorFactory<FileCommentAnnotationGroup, undefined> = (
  editorType,
  options,
  editStateKey,
) => new Editor(editorType, options, editStateKey);
type FileEditor = Editor<"file", FileCommentAnnotationGroup, undefined>;

function editableFileContents(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
  contents: string,
) {
  const file: FileContents = {
    name: relativePath,
    contents,
    ...includeLanguage(relativePath, contents),
    cacheKey: `editor:${environmentId}:${projectFileCacheKey(cwd, relativePath, contents)}`,
  };
  return { file, preserveEndings: mixedLineEndings(contents) };
}

function WorkspaceSourcePreview({
  cwd,
  mirror,
  name,
  text,
  ...props
}: Omit<ComponentProps<typeof SourceFilePreview>, "cacheKey"> & { cwd: string; mirror: boolean }) {
  // The live mirror already has a CodeView revision. Avoid hashing and caching each keystroke.
  if (mirror) return <SourceFilePreview {...props} name={name} text={text} mirror />;
  const cacheKey = projectFileCacheKey(cwd, name, text);
  return <SourceFilePreview {...props} name={name} text={text} cacheKey={cacheKey} />;
}

interface EditableFileSurfaceProps {
  environmentId: EnvironmentId;
  projectId?: ProjectId | undefined;
  cwd: string;
  relativePath: string;
  composerDraftTarget: ScopedThreadRef | DraftId;
  contents: string;
  contentVersion: string | undefined;
  resolvedTheme: "light" | "dark";
  revealRequestId: number;
  wordWrap: boolean;
  onPostRender: FilePostRender;
  onPendingChange: (relativePath: string, pending: boolean) => void;
  onEditorChange: (editor: FileEditor | null) => void;
}

interface FileSelectionOverride {
  revealRequestId: number;
  range: SelectedLineRange | null;
}

function EditableFileSurface({
  environmentId,
  projectId,
  cwd,
  relativePath,
  composerDraftTarget,
  contents,
  contentVersion,
  resolvedTheme,
  revealRequestId,
  wordWrap,
  onPostRender,
  onPendingChange,
  onEditorChange,
}: EditableFileSurfaceProps) {
  const view = useOwnerWindow();
  const diffThemeName = useDiffThemeName(resolvedTheme);
  const cursorStyle = useClientSettings((settings) => settings.codeCursorStyle);
  const cursorMotion = useRef<MutationObserver | undefined>(undefined);
  const gt = useGT();
  const messages = useMessages();
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const removeReviewComment = useComposerDraftStore((store) => store.removeReviewComment);
  const promptComments = new Map(
    useComposerDraftStore(
      (store) =>
        store.getComposerDraft(composerDraftTarget)?.reviewComments ?? EMPTY_REVIEW_COMMENTS,
    ).map((comment) => [comment.id, comment]),
  );
  const [lineAnnotations, setLineAnnotations] = useState<FileCommentLineAnnotation[]>([]);
  const draftLine = lineAnnotations.find((annotation) =>
    annotation.metadata.entries.some((entry) => entry.kind === "draft"),
  )?.lineNumber;
  const { folding, renderFolds } = useFileFolding(draftLine);
  const [selectionOverride, setSelectionOverride] = useState<FileSelectionOverride | null>(null);
  const selectedRange =
    selectionOverride?.revealRequestId === revealRequestId ? selectionOverride.range : null;
  const setSelectedRange = (range: SelectedLineRange | null) => {
    setSelectionOverride({ revealRequestId, range });
  };
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(null);
  const setSurfaceElement = (node: HTMLDivElement | null) => {
    surfaceRef.current = node;
    setScrollContainer(node?.querySelector<HTMLElement>(".file-preview-virtualizer") ?? null);
  };
  const saveTarget = { environmentId, cwd, relativePath, contentVersion };
  useFileSaveSession(saveTarget, onPendingChange);
  // Retain file identity for echoed editor changes; only external changes replace the editor's draft.
  const [{ file: externalFile, preserveEndings }, setExternalFile] = useState(() =>
    editableFileContents(environmentId, cwd, relativePath, contents),
  );
  const [editedContents, setEditedContents] = useState<string | null>(null);
  if (contents !== (editedContents ?? externalFile.contents)) {
    setExternalFile(editableFileContents(environmentId, cwd, relativePath, contents));
    setEditedContents(null);
    setSelectionOverride(null);
    // A draft beyond the reloaded file would stay hidden and block new comments.
    if (draftLine !== undefined && resolveRevealLine(contents, draftLine) !== draftLine) {
      setLineAnnotations(
        filterFileCommentAnnotations(lineAnnotations, (entry) => entry.kind !== "draft"),
      );
    }
  }
  const { ready: editable, onPostRender: onEditablePostRender } =
    useEditableAfterHighlight(externalFile);
  const editorRef = useRef<FileEditor | null>(null);
  const positionKey = useContext(PreviewPositionKey);
  const rememberCaret = useStableCallback(() => {
    const editor = editorRef.current;
    if (editor) rememberFileCaret(positionKey, revealRequestId, editor);
  });
  const [words] = useState(() => new WordHighlights());
  const highlightSelection = (redraw = false) => {
    const editor = editorRef.current;
    const selections = editor?.getViewState().selections;
    const range = selections?.length === 1 ? selections[0] : undefined;
    const word =
      range &&
      range.start.line === range.end.line &&
      Math.abs(range.end.character - range.start.character) <= 256
        ? editor?.getEditState()?.document?.getText(range)
        : "";
    words.update(surfaceRef.current?.querySelector("diffs-container")?.shadowRoot, word, redraw);
  };
  const editorOptions: EditorOptions<"file", FileCommentAnnotationGroup, undefined> = {
    onFocus: () => {
      cursorMotion.current?.disconnect();
      cursorMotion.current = observeCursorMotion(surfaceRef.current, highlightSelection);
    },
    onBlur: () => {
      cursorMotion.current?.disconnect();
      words.clear();
    },
    onAttach: (editor) => {
      editorRef.current = editor;
      restoreFileCaret(positionKey, revealRequestId, editor);
      onEditorChange(editor);
    },
    onComplete: () => {
      rememberCaret();
      words.clear();
      cursorMotion.current?.disconnect();
      editorRef.current = null;
      onEditorChange(null);
    },
  };

  const handleEditChange = ({
    file,
    editor,
    changes,
    lineAnnotations: nextLineAnnotations,
  }: EditorChangeEvent<"file", FileCommentAnnotationGroup, undefined>) => {
    // The editor echoes a file reloaded from disk with one line ending for the whole file, so a
    // mixed-EOL file is not an edit. It applies the reload as an undoable edit; undoing it would
    // autosave the earlier contents over the file on disk, so the reload starts a new history.
    if (
      editedContents === null &&
      normalizeLineBreaks(file.contents) === normalizeLineBreaks(externalFile.contents)
    ) {
      editor.getEditState()?.document?.clearHistory();
      return;
    }
    const previous = getProjectFileContents(environmentId, cwd, relativePath) ?? contents;
    const document = editor.getEditState()?.document;
    const nextContents =
      document && preserveEndings
        ? preserveEndings(file.contents, changes, document)
        : file.contents;
    if (nextContents === previous) return;
    const change = changes.length === 1 ? changes[0] : undefined;
    if (change && document && change.range.start.line === change.range.end.line) {
      const { line } = change.range.start;
      folding.noteLineEdit(file.contents, document, line);
    }
    setEditedContents(nextContents);
    changeFileSaveSession(saveTarget, nextContents, previous);
    if (!nextLineAnnotations || (nextLineAnnotations.length === 0 && lineAnnotations.length === 0))
      return;
    const remapped = remapFileCommentAnnotations(
      nextLineAnnotations.filter((item) => item.metadata.entries.length > 0),
    );
    // The editor hands back the array it was given until an edit moves an annotation.
    setLineAnnotations((current) => (current === nextLineAnnotations ? current : remapped));
    for (const annotation of remapped) {
      for (const entry of annotation.metadata.entries) {
        if (entry.kind !== "comment") continue;
        const previous = promptComments.get(entry.id);
        if (!previous) continue;
        const next = buildFileReviewComment({
          id: entry.id,
          filePath: relativePath,
          startLine: entry.startLine,
          endLine: entry.endLine,
          text: previous.text,
          contents: document ?? file.contents,
        });
        if (
          previous.startIndex === next.startIndex &&
          previous.endIndex === next.endIndex &&
          previous.diff === next.diff
        )
          continue;
        addReviewComment(composerDraftTarget, next);
      }
    }
  };
  const handleEditChangeStable = useStableCallback(handleEditChange);

  const commentSource = useStableCallback(
    () =>
      editorRef.current?.getEditState()?.document ??
      editorRef.current?.getText() ??
      editedContents ??
      externalFile.contents,
  );

  const dismissAnnotation = (entryId: string) => {
    setLineAnnotations((current) =>
      filterFileCommentAnnotations(current, (entry) => entry.id !== entryId),
    );
  };

  const removeAnnotationEntry = (entryId: string) => {
    setSelectedRange(null);
    removeReviewComment(composerDraftTarget, entryId);
    dismissAnnotation(entryId);
  };

  const submitAnnotationEntry = (entry: FileCommentAnnotationEntry, text?: string) => {
    setSelectedRange(null);
    addReviewComment(
      composerDraftTarget,
      buildFileReviewComment({
        id: entry.id,
        filePath: relativePath,
        startLine: entry.startLine,
        endLine: entry.endLine,
        text: text ?? "",
        contents: commentSource(),
      }),
    );
    if (text === undefined) {
      dismissAnnotation(entry.id);
      return;
    }
    setLineAnnotations((current) =>
      current.map((annotation) => ({
        ...annotation,
        metadata: {
          entries: annotation.metadata.entries.map((candidate) =>
            candidate.id === entry.id ? { ...candidate, kind: "comment", text } : candidate,
          ),
        },
      })),
    );
  };

  const beginComment = (range: SelectedLineRange) => {
    editorRef.current?.setSelections([]);
    editorRef.current?.blur();
    clearFileEditorNativeSelection(surfaceRef.current);
    const { startLine, endLine } = normalizeFileCommentRange(range);
    const draftEntry: FileCommentAnnotationEntry = {
      id: nextFileCommentId(),
      kind: "draft",
      startLine,
      endLine,
      text: "",
    };
    setLineAnnotations((current) => {
      const withoutDraft = filterFileCommentAnnotations(current, (entry) => entry.kind !== "draft");
      const existingIndex = withoutDraft.findIndex(
        (annotation) => annotation.lineNumber === endLine,
      );
      if (existingIndex < 0) {
        return [
          ...withoutDraft,
          {
            lineNumber: endLine,
            metadata: { entries: [draftEntry] },
          },
        ];
      }
      return withoutDraft.map((annotation, index) =>
        index === existingIndex
          ? {
              ...annotation,
              metadata: { entries: [...annotation.metadata.entries, draftEntry] },
            }
          : annotation,
      );
    });
  };
  const hasOpenCommentForm = draftLine !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- installs selection dismissal listeners on the editor surface DOM node
  useEffect(() => {
    const root = surfaceRef.current;
    if (!root) return;
    return installFileEditorDismissal({
      root,
      editor: { setSelections: (selections) => editorRef.current?.setSelections(selections) },
      isBlocked: () => hasOpenCommentForm,
      onDismiss: () => {
        // A click on another tab clears Pierre's selection before the editor detaches.
        rememberCaret();
        setSelectedRange(null);
      },
    });
  }, [hasOpenCommentForm, rememberCaret, setSelectedRange]);
  const openSelectionMenu = useSourceSelectionMenu();
  const quoteSelectedRange = ({ startLine, endLine }: FileLineSelectionRange) => {
    addReviewComment(
      composerDraftTarget,
      buildFileReviewComment({
        id: nextFileCommentId(),
        filePath: relativePath,
        startLine,
        endLine,
        text: "",
        contents: commentSource(),
      }),
    );
    setSelectedRange(null);
    editorRef.current?.setSelections([]);
    surfaceRef.current?.ownerDocument.defaultView?.getSelection()?.removeAllRanges();
  };
  const commentSelectedRange = ({ startLine, endLine }: FileLineSelectionRange) => {
    const range: SelectedLineRange = { start: startLine, end: endLine };
    setSelectedRange(range);
    beginComment(range);
  };
  const showSelectionMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (hasOpenCommentForm) return;
    const editor = editorRef.current;
    const selections = editor?.getViewState().selections;
    const textDocument = editor?.getEditState()?.document;
    const range = selectedRange
      ? normalizeFileCommentRange(selectedRange)
      : resolveEditorSelectedLineRange(selections, textDocument?.lineCount ?? 0);
    if (!range) return;
    const copy = selectedRange
      ? folding.source.lines.slice(range.startLine - 1, range.endLine).join("\n")
      : selections?.map((selection) => textDocument?.getText(selection)).join("\n");
    openSelectionMenu(
      event,
      range,
      copy,
      () => quoteSelectedRange(range),
      () => commentSelectedRange(range),
    );
  };
  const { opened, decorate, blocks } = useGitGutter(
    environmentId,
    cwd,
    relativePath,
    editedContents ?? contents,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- update mounted gutter cells when Git finishes loading
  useEffect(() => {
    const host = scrollContainer?.querySelector<HTMLElement>("diffs-container");
    if (host) decorate(host);
  }, [scrollContainer, decorate]);
  const handlePostRender: FilePostRender = useStableCallback((fileContainer, instance, phase) => {
    onPostRender(fileContainer, instance, phase, folding);
    onEditablePostRender(instance.file, phase);
    if (phase === "unmount") return;
    highlightSelection(true);
    decorate(fileContainer);
    renderFolds(fileContainer, instance);
  });

  return (
    <EditProvider createEditor={createFileEditor}>
      <div
        ref={setSurfaceElement}
        className={SOURCE_PANE_CLASS}
        onContextMenuCapture={showSelectionMenu}
        onPointerDownCapture={(event) => {
          if (!selectedRange || event.button !== 0 || event.ctrlKey || hasOpenCommentForm) return;
          if (
            event.nativeEvent
              .composedPath()
              .some((node) => isElementOfAnyWindow(node) && node.hasAttribute("data-line"))
          )
            setSelectedRange(null);
        }}
      >
        <Virtualizer
          className="file-preview-virtualizer min-h-0 flex-1 overflow-auto"
          config={{
            overscrollSize: 600,
            intersectionObserverMargin: 1200,
          }}
        >
          <File<FileCommentAnnotationGroup>
            file={externalFile}
            edit={editable}
            editorOptions={editorOptions}
            // Pierre draws an edit on the main window's next frame, which may never come while a
            // pop-out is in front. There a new handler per edit makes React draw it instead.
            onEditChange={view === window ? handleEditChangeStable : handleEditChange}
            options={{
              useTokenTransformer: true,
              disableFileHeader: true,
              enableLineSelection: !hasOpenCommentForm,
              onLineSelectionChange: setSelectedRange,
              onLineSelectionEnd: setSelectedRange,
              overflow: wordWrap ? "wrap" : "scroll",
              theme: diffThemeName,
              preferredHighlighter: PREFERRED_HIGHLIGHTER,
              themeType: resolvedTheme,
              unsafeCSS: FILE_LINK_REVEAL_UNSAFE_CSS + editorCursorCSS(cursorStyle),
              onPostRender: handlePostRender,
            }}
            selectedLines={selectedRange}
            lineAnnotations={withChangeBlock(lineAnnotations, opened)}
            renderAnnotation={(annotation) => {
              // Sent comments stay annotated so a failed send can restore them at remapped lines.
              const entries = annotation.metadata.entries.filter(
                (entry) => entry.kind === "draft" || promptComments.has(entry.id),
              );
              const change = opened?.end === annotation.lineNumber ? opened : null;
              if (entries.length === 0 && !change) return null;
              return (
                <div className="py-1">
                  {change && <InlineChange block={change} />}
                  {entries.map((entry) => (
                    <DiffCommentAnnotation
                      enterToSave
                      key={entry.id}
                      environmentId={environmentId}
                      projectId={projectId}
                      ownerKey={JSON.stringify([
                        environmentId,
                        composerDraftTarget,
                        relativePath,
                        entry.id,
                      ])}
                      kind={entry.kind}
                      rangeLabel={formatFileCommentRange(entry.startLine, entry.endLine, messages)}
                      text={promptComments.get(entry.id)?.text ?? entry.text}
                      onCancel={() => removeAnnotationEntry(entry.id)}
                      onComment={(text) => submitAnnotationEntry(entry, text)}
                      onDelete={() => removeAnnotationEntry(entry.id)}
                      {...(entry.kind === "draft"
                        ? {
                            secondaryAction: {
                              label: gt({
                                context: "verb, quotes selected code into the prompt",
                              })`Quote`,
                              icon: <QuoteIcon className="size-3" aria-hidden="true" />,
                              allowEmpty: true,
                              onAction: (text: string) =>
                                submitAnnotationEntry(entry, text.trim() ? text : undefined),
                            },
                          }
                        : {})}
                    />
                  ))}
                </div>
              );
            }}
            className="min-h-full"
          />
        </Virtualizer>
        <SourceTools
          changes={blocks}
          fileName={relativePath}
          theme={resolvedTheme}
          folding={folding}
          container={scrollContainer}
          focusEditor={(line, character = 0) =>
            editorRef.current?.focus({
              preventScroll: line === undefined,
              ...(line !== undefined ? { lineNumber: line, character } : {}),
            })
          }
        />
      </div>
    </EditProvider>
  );
}

function RenderedMarkdownSurface({
  environmentId,
  cwd,
  relativePath,
  contents,
  contentVersion,
  threadRef,
  workspaceMutationId,
  readOnly,
  onPendingChange,
}: Omit<
  EditableFileSurfaceProps,
  | "resolvedTheme"
  | "composerDraftTarget"
  | "revealLine"
  | "revealRequestId"
  | "wordWrap"
  | "onPostRender"
  | "onEditorChange"
> & {
  threadRef: ScopedThreadRef;
  readOnly: boolean;
  workspaceMutationId: string | null;
}) {
  const saveTarget = { environmentId, cwd, relativePath, contentVersion };
  useFileSaveSession(saveTarget, onPendingChange);
  const math = useClientSettings((settings) => settings.mathRenderingEnabled);
  const onTaskListChange = readOnly
    ? undefined
    : ({ markerOffset, checked }: { readonly markerOffset: number; readonly checked: boolean }) => {
        const currentContents =
          getOptimisticProjectFileQueryData(environmentId, cwd, relativePath)?.contents ?? contents;
        const nextContents = setMarkdownTaskChecked(currentContents, markerOffset, checked);
        if (nextContents === currentContents) return;
        changeFileSaveSession(saveTarget, nextContents, currentContents);
      };

  return (
    <ChunkedMarkdown
      {...splitMarkdown(contents, undefined, { math, mathHtmlBlocks: true })}
      cwd={cwd}
      relativePath={relativePath}
      threadRef={threadRef}
      workspaceMutationId={workspaceMutationId}
      onTaskListChange={onTaskListChange}
    />
  );
}

function renderedToggleLabel(
  mode: "markdown" | "mermaid" | "html" | "table",
  rendered: boolean,
  resolve: MessageResolver,
): string {
  if (mode === "mermaid")
    return rendered ? resolve(msg("Show Mermaid source")) : resolve(msg("Show rendered diagram"));
  if (mode === "markdown")
    return rendered ? resolve(msg("Show markdown source")) : resolve(msg("Show rendered markdown"));
  if (mode === "table") return rendered ? resolve(msg("Show source")) : resolve(msg("Show table"));
  return rendered ? resolve(msg("Show HTML source")) : resolve(msg("Show rendered page"));
}

function initialExplorerOpen(): boolean {
  try {
    return getLocalStorageItem(FILE_EXPLORER_STORAGE_KEY, Schema.Boolean) ?? true;
  } catch (error) {
    console.error(error);
    return true;
  }
}

export default function FilePreviewPanel(props: FilePreviewPanelProps) {
  const layout = useContext(FilePanelLayoutContext);
  const split = layout?.groups.split;
  if (!split) return <FileView {...props} />;
  const { primary, secondary } = split;
  return (
    <FileView
      {...props}
      relativePath={primary.relativePath}
      revealLine={primary.revealLine}
      revealColumn={primary.revealColumn}
      revealRequestId={primary.revealRequestId}
      selectedFilePending={split.primaryPending}
      openInShortcutEnabled={props.openInShortcutEnabled && !split.secondaryActive}
      other={
        <FilePanelLayoutContext value={null}>
          <FileView
            {...props}
            secondary
            mirror={secondary.id === primary.id}
            relativePath={secondary.relativePath}
            revealLine={secondary.revealLine}
            revealColumn={secondary.revealColumn}
            revealRequestId={secondary.revealRequestId}
            selectedFilePending={split.secondaryPending}
            openInShortcutEnabled={props.openInShortcutEnabled && split.secondaryActive}
          />
        </FilePanelLayoutContext>
      }
    />
  );
}

function FileView(props: FilePreviewPanelProps) {
  const relativePath =
    props.attachment === undefined
      ? resolveFilePreviewPath(props.relativePath, props.cwd)
      : props.relativePath;
  const positionKey =
    props.attachment === undefined && relativePath !== null
      ? previewPositionKey(props.environmentId, props.threadRef.threadId, props.cwd, relativePath) +
        (props.secondary ? ":split" : "")
      : null;
  return (
    <PreviewPositionKey value={positionKey}>
      <FileCommentTarget
        value={
          relativePath
            ? {
                path: relativePath,
                draft: props.composerDraftTarget,
                attach: props.onAttachFile,
                environmentId: props.environmentId,
                projectId: props.projectId,
                send: props.onSendComment,
              }
            : null
        }
      >
        <FilePreviewPanelContent key={props.threadRef.threadId} {...props} />
      </FileCommentTarget>
    </PreviewPositionKey>
  );
}

function FilePreviewPanelContent({
  secondary,
  mirror,
  other,
  environmentId,
  cwd,
  projectName,
  projectId,
  relativePath: requestedPath,
  attachment,
  onAttachFile,
  threadRef,
  composerDraftTarget,
  keybindings,
  availableEditors,
  openInShortcutEnabled,
  revealLine,
  revealColumn,
  revealRequestId,
  onOpenFile,
  onNavigateFolder,
  explorer = false,
  onPendingChange,
  selectedFilePending,
  workspaceMutationId,
}: FilePreviewPanelProps) {
  const handlePendingChange = useStableCallback((path: string, pending: boolean) => {
    if (pending) useRightPanelStore.getState().keepFile(threadRef, path);
    onPendingChange(path, pending);
  });
  const relativePath =
    attachment === undefined ? resolveFilePreviewPath(requestedPath, cwd) : requestedPath;
  const draft = typeof composerDraftTarget === "string";
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const quoteReadOnlySelection = (filePath: string, selection: ReadOnlySourceQuoteSelection) => {
    addReviewComment(
      composerDraftTarget,
      buildFileReviewComment({
        id: nextFileCommentId(),
        filePath,
        startLine: selection.startLine,
        endLine: selection.endLine,
        text: "",
        contents: selection.contents,
      }),
    );
  };
  const gt = useGT();
  const m = useMessages();
  const { resolvedTheme } = useTheme();
  const [wrappedFiles, setWrappedFiles] = useState<ReadonlySet<string>>(() => new Set());
  const wordWrap = relativePath !== null && wrappedFiles.has(relativePath);
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const hostEnvironmentId = useAtomValue(hostEnvironmentIdAtom);
  const remoteOpenState = useRemoteOpenState(environmentId);
  const canRevealInFileManager = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.shellRevealInFileManager === true,
  );
  const environmentHttpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const previewAvailable = usePreviewAvailable(environmentId);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, {
    reportFailure: false,
  });
  const isVideo = relativePath !== null && isWorkspaceVideoPreviewPath(relativePath);
  const isAudioPath =
    relativePath !== null && !isVideo && isWorkspaceAudioPreviewPath(relativePath);
  const isAudio = isAudioPath && browserCanPlayAudio({ name: relativePath });
  const isImage = relativePath !== null && !isVideo && isWorkspaceImagePreviewPath(relativePath);
  const isMedia = isImage || isVideo || isAudio;
  const isPdf = relativePath !== null && isPdfPreviewFile(relativePath);
  const isDocument =
    relativePath !== null &&
    ((isAudioPath && !isAudio) ||
      binaryPreviewKind({ name: relativePath }) !== null ||
      officePreviewKind({ name: relativePath }) !== null ||
      isWorkspaceFontPreviewPath(relativePath));
  const isHtml = relativePath !== null && !isPdf && isBrowserPreviewFile(relativePath);
  const isHostFile =
    attachment !== undefined || (relativePath !== null && isHostPath(relativePath));
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope) && !mirror;
  const file = useProjectFileQuery(
    environmentId,
    cwd,
    relativePath,
    attachment === undefined && relativePath !== null,
    selectedFilePending ? undefined : workspaceMutationId,
    m,
  );
  const fileAccess = file.access;
  const { canReadFiles } = fileAccess;
  const hasViewerSizeGuard =
    relativePath !== null &&
    (isImage ||
      isPdf ||
      binaryPreviewKind({ name: relativePath }) !== null ||
      officePreviewKind({ name: relativePath }) !== null);
  const previewLimit = previewLimitBytes(filePreviewKind({ name: relativePath ?? "" }));
  const blockedSize =
    attachment === undefined &&
    !hasViewerSizeGuard &&
    file.data?.truncated &&
    file.data.byteLength > previewLimit
      ? file.data.byteLength
      : undefined;
  const [fileRefreshRevision, setFileRefreshRevision] = useState(0);
  const attemptedPath = file.readError?.resolvedPath ?? file.readError?.operationPath;
  const breadcrumbPath = attachment !== undefined ? null : (relativePath ?? (explorer ? "" : null));
  const isFolder = explorer || (attachment === undefined && file.isNotFile);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a chat link's kind becomes known only when its file read resolves
  useEffect(() => {
    if (!explorer && isFolder && relativePath) onNavigateFolder(relativePath, true);
  }, [explorer, isFolder, relativePath, onNavigateFolder]);
  const layout = useContext(FilePanelLayoutContext);
  const folder = layout?.state.folder;
  const directory = layout?.directory;
  const folderPath = directory?.folderPath;
  const projectDirectory = !folder && folderPath && !isHostPath(folderPath) ? directory : undefined;
  const comparison = layout?.state.comparison;
  const browserRoot = folder ?? cwd;
  const activeTab = layout?.groups.split?.secondaryActive ? layout.groups.split.secondary : null;
  const treeFile = activeTab?.relativePath ?? relativePath;
  const hostTreeFile = treeFile && isHostPath(treeFile);
  const treePath =
    treeFile && (hostTreeFile || folder)
      ? workspaceRelativeFilePath(
          hostTreeFile ? treeFile : joinHostPath(cwd, treeFile),
          browserRoot,
        )
      : treeFile;
  const hostFolderPath = isFolder && isHostFile && !treePath ? relativePath : null;
  const fileManagerAction = fileManagerActionForPath({
    isFolder: relativePath === null || isFolder,
    isSettled: file.data !== null || file.error !== null,
    canReveal: canRevealInFileManager,
  });
  // Everything preview-related keys off previewPath; a folder has no preview.
  const previewPath = isFolder ? null : relativePath;
  const [compact, setCompact] = useState(false);
  const [browseRequest, setBrowseRequest] = useState<number | null>(null);
  const [explorerOpen, setExplorerOpen] = useState(initialExplorerOpen);
  const [documentActionsSlot, setDocumentActionsSlot] = useState<HTMLElement | null>(null);
  const showExplorer = shouldShowFileExplorer({
    relativePath: previewPath && (treePath ?? (layout ? "." : previewPath)),
    explorerOpen: compact ? browseRequest === revealRequestId : explorerOpen,
    attachmentOpen: attachment !== undefined,
  });
  const supportsExplorer = !attachment && (Boolean(layout) || !isHostFile || treePath !== null);
  const showSearch = Boolean(layout?.state.search && canReadFiles);
  const [emptyTreeHidden, setEmptyTreeHidden] = useState(false);
  const emptyEditor = !previewPath && !comparison;
  const canHideEmptyTree = emptyEditor && !compact && !hostFolderPath && !!layout?.onOpenFile;
  const treeVisible = comparison
    ? !compact && explorerOpen
    : showExplorer && !(canHideEmptyTree && emptyTreeHidden);
  const showSidebar = !secondary && (showSearch || treeVisible);
  const [hasBrowsed, setHasBrowsed] = useState(false);
  if (showSidebar && !hasBrowsed) setHasBrowsed(true);
  const [matches, setMatches] = useState<readonly ProjectContentMatch[]>([]);
  const panelPath = (path: string) => {
    if (!folder) return path;
    const full = joinHostPath(folder, path);
    return workspaceRelativeFilePath(full, cwd) ?? full;
  };
  const [renderMarkdownPreferred, setRenderMarkdownPreferred] = useLocalStorage(
    RENDER_MARKDOWN_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const [renderBrowserFilePreferred, setRenderBrowserFilePreferred] = useLocalStorage(
    RENDER_BROWSER_FILE_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const [renderTablePreferred, setRenderTablePreferred] = useLocalStorage(
    RENDER_TABLE_STORAGE_KEY,
    true,
    Schema.Boolean,
  );
  // Reveal ids restart at one per file; pair with the path so dismissal cannot swallow another file's reveal.
  const [handledReveal, setHandledReveal] = useState<{ path: string; requestId: number } | null>(
    null,
  );
  const breadcrumbRef = useRef<HTMLDivElement>(null);
  const isMarkdown = previewPath ? isMarkdownPreviewFile(previewPath) : false;
  const isMermaid = previewPath !== null && /\.(mmd|mermaid)$/i.test(previewPath);
  const [renderMermaidPreferred, setRenderMermaidPreferred] = useLocalStorage(
    "t3code.renderMermaid",
    true,
    Schema.Boolean,
  );
  const tableDelimiter =
    previewPath && attachment === undefined ? filePreviewDelimiter({ name: previewPath }) : null;
  const revealHandled =
    revealLine === null ||
    (handledReveal?.path === relativePath && handledReveal.requestId === revealRequestId);
  const markdownRenderable = isMarkdown && (file.data?.byteLength ?? 0) <= FULL_TEXT_MAX_BYTES;
  const renderMarkdown = markdownRenderable && renderMarkdownPreferred && revealHandled;
  const renderMermaid =
    isMermaid && !file.data?.truncated && renderMermaidPreferred && revealHandled;
  const renderBrowserFile = isPdf || (isHtml && renderBrowserFilePreferred && revealHandled);
  const renderTable = tableDelimiter !== null && renderTablePreferred && revealHandled;
  const renderedMode = isMermaid
    ? ("mermaid" as const)
    : isMarkdown
      ? ("markdown" as const)
      : tableDelimiter
        ? ("table" as const)
        : isHtml
          ? ("html" as const)
          : null;
  // Document and binary file previews render their own actions, including the rendered toggle.
  const rendersDocumentPreview =
    !isMedia && !renderBrowserFile && (isDocument || file.readError?.failure === "binary_file");
  const canToggleRendered =
    previewPath !== null &&
    attachment === undefined &&
    blockedSize === undefined &&
    !(isMermaid && file.data?.truncated) &&
    renderedMode !== null &&
    // HTML keeps it: it swaps in the browser preview, which the document preview cannot.
    (isHtml || !rendersDocumentPreview) &&
    (!isMarkdown || markdownRenderable);
  const showsRawText =
    blockedSize === undefined &&
    previewPath !== null &&
    !isMedia &&
    file.data !== null &&
    !(isMarkdown && renderMarkdown) &&
    !renderMermaid &&
    !(tableDelimiter && renderTable) &&
    !renderBrowserFile &&
    !isDocument;
  const hasOverlongTextLine =
    file.data !== null && hasOverlongLine(file.data.contents, MAX_EDITABLE_LINE_LENGTH);
  const mayOpenEditor =
    previewPath !== null &&
    !isHostFile &&
    canWriteFiles &&
    file.error === null &&
    !file.data?.truncated &&
    !file.data?.readOnly &&
    !hasOverlongTextLine &&
    !isMedia &&
    !isDocument &&
    !renderBrowserFile &&
    !renderMermaid &&
    !(isMarkdown && renderMarkdown) &&
    !(tableDelimiter && renderTable);
  const showsLargeText =
    previewPath !== null &&
    attachment === undefined &&
    !isMedia &&
    !renderBrowserFile &&
    !isDocument &&
    !renderMermaid &&
    file.data?.truncated === true;
  const copyLargeText = useRef<(() => Promise<string>) | null>(null);
  const contentFocusRef = useRef<HTMLDivElement>(null);
  const contentFocusId = useId();
  const fileEditorRef = useRef<FileEditor | null>(null);
  const navigation = useFileNavigation();
  const definitionHost = useRef<HTMLDivElement | null>(null);
  const caret = useStableCallback(() => {
    // Pierre keeps the primary selection last and stores its bounds in document order.
    const primary = fileEditorRef.current?.getViewState().selections?.at(-1);
    return primary?.direction === -1 ? primary.start : primary?.end;
  });
  const currentLocation = useStableCallback((): FileLocation => {
    const position = caret();
    if (position)
      return { path: relativePath ?? "", line: position.line + 1, character: position.character };
    const host = definitionHost.current;
    const top = host?.getBoundingClientRect().top ?? 0;
    const visible = host
      ?.querySelector("diffs-container")
      ?.shadowRoot?.querySelectorAll<HTMLElement>("[data-line]");
    const first =
      visible && Array.from(visible).find((row) => row.getBoundingClientRect().top >= top);
    return {
      path: relativePath ?? "",
      line: Number(first?.dataset.line) || revealLine || 1,
      character: 0,
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- record position requests while this editor is the active source of navigation
  useEffect(() => {
    if (mirror || !relativePath || attachment || !mayOpenEditor) return;
    return navigation.trackReveals(threadRef, relativePath, () =>
      fileEditorRef.current ? currentLocation() : undefined,
    );
  }, [mirror, relativePath, attachment, mayOpenEditor, navigation, threadRef, currentLocation]);
  const openLocation = (target: FileLocation) => {
    definitionHost.current?.focus({ preventScroll: true });
    navigation.open(threadRef, target);
  };
  const moveInHistory = (direction: "back" | "forward") => {
    if (!relativePath) return;
    const target = navigation.move(
      direction,
      currentLocation(),
      fileEditorRef.current ? "editor" : "reader",
    );
    if (target) openLocation(target);
  };
  // The line can be revealed before highlighting finishes and the editor attaches.
  const pendingCaret = useRef<{ requestId: number; line: number; character: number } | null>(null);
  const restoreCaret = useStableCallback(() => {
    const editor = fileEditorRef.current;
    const host = definitionHost.current;
    if (!host || !file.data || (mayOpenEditor && !editor)) return;
    if (mirror) return;
    const request = pendingCaret.current;
    if (editor && request?.requestId === revealRequestId) {
      pendingCaret.current = null;
      const line = request.line - 1;
      const character =
        request.character === 0
          ? 0
          : sourceCharacter(
              editor.getEditState()?.document.getLineText(line) ?? "",
              request.character,
            );
      const point = { line, character };
      editor.setSelections([{ start: point, end: point, direction: "none" }]);
      return;
    }
    const target = navigation.takePending(relativePath, revealLine);
    if (!target) return;
    const focus = host.ownerDocument.activeElement;
    if (focus === host || focus === host.ownerDocument.body || focus?.closest("[data-file-view]")) {
      host.focus({ preventScroll: true });
      editor?.focus({ lineNumber: target.line, character: target.character });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a same-file jump keeps Pierre attached so restore its caret after the new reveal commits
  useLayoutEffect(() => {
    restoreCaret();
  });
  const canRunTools = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const findDefinition = useAtomCommand(projectDefinition, { reportFailure: false });
  const navigateToDefinition = useStableCallback(
    async (position: DefinitionPosition, signal: AbortSignal) => {
      if (!relativePath || !file.data) return;
      const contents = fileEditorRef.current?.getText() ?? file.data.contents;
      const result = await findDefinition(
        {
          environmentId,
          input: { cwd, relativePath, contents, ...position },
        },
        { signal },
      );
      if (signal.aborted) return;
      const target = result._tag === "Success" ? result.value : "unavailable";
      if (typeof target === "string") {
        toastManager.add({
          type: "info",
          title: target === "notFound" ? gt`No definition found` : gt`Language server unavailable`,
        });
        return;
      }
      const destination = {
        path: target.relativePath,
        line: target.line,
        character: target.character ?? 0,
      };
      navigation.jump(
        { path: relativePath, line: position.line + 1, character: position.character },
        destination,
      );
      openLocation(destination);
    },
  );
  const language =
    canRunTools && !isHostFile && file.data && !file.data.truncated && relativePath
      ? definitionLanguage(relativePath)
      : null;
  const local = useAtomValue(clientHostEnvironmentAtom(environmentId));
  const prepareDefinition = useEffectEvent(findDefinition);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds shadow-DOM events and cancels pending navigation when the preview changes
  useEffect(() => {
    const host = definitionHost.current;
    if (!host || !language || !relativePath) return;
    // Opening or restoring a tab alone must not index an entire TypeScript workspace.
    const prepare =
      local && language === "typescript"
        ? () => {
            void prepareDefinition({
              environmentId,
              input: { cwd, relativePath, contents: "", line: 0, character: 0, prepareOnly: true },
            });
          }
        : undefined;
    return bindDefinitionLinks(host, navigateToDefinition, caret, prepare);
  }, [
    cwd,
    environmentId,
    language,
    local,
    navigateToDefinition,
    caret,
    relativePath,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new reveal or thread invalidates pending clicks at the same path.
    revealRequestId,
    threadRef.threadId,
  ]);
  const positionKey = useContext(PreviewPositionKey);
  const focusEditorFromContent = () => {
    const editor = fileEditorRef.current;
    const content = contentFocusRef.current;
    if (!editor || content === null || content.ownerDocument.activeElement !== content) return;
    // Clicking outside dismisses the selection. Resume at the saved end, never a stale range.
    if (!editor.getViewState().selections?.length) {
      restoreFileCaret(positionKey, revealRequestId, editor);
    }
    // Without a caret the editor focuses with no selection, so no caret shows and typing
    // lands on whatever the browser selection held.
    const hasCaret = Boolean(editor.getViewState().selections?.length);
    editor.focus(
      hasCaret
        ? { preventScroll: true }
        : { preventScroll: true, lineNumber: revealLine ?? "first-visible" },
    );
  };
  const handleEditorChange = (editor: FileEditor | null) => {
    fileEditorRef.current = editor;
    if (editor) restoreCaret();
    focusEditorFromContent();
  };
  const handleEditorChangeStable = useStableCallback(handleEditorChange);
  const focusEditorOnTreeRowClickOrEnter = (event: {
    nativeEvent: Event;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const row = event.nativeEvent
      .composedPath()
      .find(
        (node): node is Element =>
          isElementOfAnyWindow(node) && node.matches('[role="treeitem"][data-item-path]'),
      );
    const path = row?.getAttribute("data-item-path");
    if (!path || path.endsWith("/")) return;
    requestWorkspaceFocus(
      { area: "panel", selector: "[data-file-content-focus]" },
      row?.ownerDocument,
    );
  };
  const rendered = isMermaid
    ? renderMermaid
    : isMarkdown
      ? renderMarkdown
      : tableDelimiter
        ? renderTable
        : renderBrowserFile;
  const setRenderedPreferred = isMermaid
    ? setRenderMermaidPreferred
    : isMarkdown
      ? setRenderMarkdownPreferred
      : tableDelimiter
        ? setRenderTablePreferred
        : setRenderBrowserFilePreferred;
  const canOpenInBrowser =
    blockedSize === undefined &&
    canOperatePreview &&
    previewPath !== null &&
    attachment === undefined &&
    !isVideo &&
    previewAvailable &&
    isBrowserPreviewFile(previewPath);
  const absolutePath =
    breadcrumbPath === ""
      ? cwd
      : relativePath && attachment === undefined
        ? resolvePathLinkTarget(relativePath, cwd)
        : null;
  const previewReveal = useFilePreviewReveal(environmentId, previewPath ? absolutePath : null, cwd);
  const fileLineReveal = useFileLineReveal(
    relativePath,
    positionKey,
    revealLine,
    revealRequestId,
    matches,
    revealColumn !== undefined && mayOpenEditor && !mirror
      ? (line) => {
          pendingCaret.current = { requestId: revealRequestId, line, character: revealColumn - 1 };
          restoreCaret();
        }
      : undefined,
  );
  // Kept apart from the file's contents: a new callback makes the editor render its rows again.
  const revealInEditor = fileLineReveal("virtualizer");
  const refreshFile = file.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the breadcrumb DOM so the current crumb is in view after commit and when it narrows
  useEffect(() => {
    const breadcrumbs = breadcrumbRef.current;
    if (!breadcrumbs) return;
    const current = () =>
      breadcrumbs.querySelector<HTMLElement>("[data-current-file-crumb='true']");
    current()?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // Toolbar actions that appear once the file loads narrow the breadcrumbs; only a shrink
    // that clips a current crumb the user could see scrolls, so widening keeps their place.
    let width = breadcrumbs.getBoundingClientRect().width;
    return observeResize(breadcrumbs, () => {
      const bounds = breadcrumbs.getBoundingClientRect();
      const element = current();
      const crumb = element?.getBoundingClientRect();
      if (
        crumb &&
        bounds.width < width &&
        crumb.left >= bounds.left - 1 &&
        crumb.right <= bounds.left + width + 1 &&
        crumb.right > bounds.right + 1
      ) {
        element?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      width = bounds.width;
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new path re-renders the crumbs, and read access mounts them, so the current one scrolls back into view.
  }, [breadcrumbPath, canReadFiles]);

  const toggleExplorer = useStableCallback(() => {
    if (showSearch || (compact && comparison)) {
      layout?.update({ search: false, ...(compact ? { comparison: null } : {}) });
      setEmptyTreeHidden(false);
      if (compact) setBrowseRequest(revealRequestId);
      else setExplorerOpen(true);
      return;
    }
    if (canHideEmptyTree) {
      setEmptyTreeHidden(!emptyTreeHidden);
      return;
    }
    if (compact) {
      setBrowseRequest(showExplorer ? null : revealRequestId);
      return;
    }
    setExplorerOpen((current) => {
      const next = !current;
      try {
        setLocalStorageItem(FILE_EXPLORER_STORAGE_KEY, next, Schema.Boolean);
      } catch (error) {
        console.error(error);
      }
      return next;
    });
  });

  const explorerVisible = treeVisible && !showSearch;
  useImperativeHandle(
    (previewPath || showSearch || comparison || canHideEmptyTree) &&
      supportsExplorer &&
      canReadFiles
      ? (layout?.explorerRef ?? null)
      : null,
    () => ({ visible: explorerVisible, toggle: toggleExplorer }),
    [explorerVisible, toggleExplorer],
  );
  const openFromExplorer = (path: string, tabMode: FileTabMode = "kept") => {
    setBrowseRequest(null);
    if (comparison) layout?.update({ comparison: null });
    if (!compact && !previewPath) setExplorerOpen(true);
    onOpenFile(path, tabMode);
  };

  const handleOpenInBrowser = () => {
    if (!canReadFiles || !canOperatePreview || !absolutePath || !environmentHttpBaseUrl) return;
    void (async () => {
      const result = await openFileInPreview({
        threadRef,
        filePath: absolutePath,
        workspaceRoot: cwd,
        httpBaseUrl: environmentHttpBaseUrl,
        createAssetUrl,
        openPreview,
      });
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
        return;
      }
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to open file in browser`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        }),
      );
    })();
  };

  if (attachment === undefined && !canReadFiles) {
    return (
      <>
        {layout?.tabs}
        {fileAccess.isPending ? (
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" />
            <T>Checking file access...</T>
          </div>
        ) : (
          <div className="p-4 text-sm text-muted-foreground">
            {fileAccess.error ?? gt`This connection cannot read host files.`}
          </div>
        )}
      </>
    );
  }

  const stacked = compact || hostFolderPath !== null;
  const splitFiles = secondary || (!!layout && !stacked);
  const showsHeader = breadcrumbPath !== null;
  const fileContent = (
    <div className={comparison ? "hidden" : "contents"}>
      {showsHeader ? (
        <div
          className={
            splitFiles
              ? cn(FILE_EXPLORER_ROW_CLASS, "mb-0 gap-2 px-3")
              : FILE_SURFACE_SUBHEADER_CLASS
          }
          data-surface-subheader
        >
          <ScrollArea
            radius="none"
            ref={breadcrumbRef}
            hideScrollbars
            scrollFade
            className="min-w-0 flex-1"
            data-file-breadcrumbs
          >
            <div className="flex h-full w-max min-w-full items-center text-xs">
              <FileBreadcrumbs
                cwd={cwd}
                environmentId={environmentId}
                onOpenFile={openFromExplorer}
                projectName={projectName}
                relativePath={breadcrumbPath}
                onPathContextMenu={(event, crumb) =>
                  previewReveal.onPathContextMenu(
                    event,
                    crumb.path ? resolvePathLinkTarget(crumb.path, cwd) : cwd,
                    isFolder || crumb.kind !== "file",
                  )
                }
                workspaceMutationId={workspaceMutationId}
              />
            </div>
          </ScrollArea>
          {absolutePath &&
          (environmentId === primaryEnvironmentId ||
            environmentId === hostEnvironmentId ||
            remoteOpenState.mode !== "local-exec") ? (
            <OpenInPicker
              environmentId={environmentId}
              keybindings={keybindings}
              availableEditors={availableEditors}
              enableShortcut={openInShortcutEnabled}
              openInCwd={absolutePath}
              openInCwdIsFile={file.isFile}
              compact
              fileManagerAction={fileManagerAction}
            />
          ) : null}
          {canToggleRendered && renderedMode ? (
            <FileSurfaceAction
              label={renderedToggleLabel(renderedMode, rendered, m)}
              pressed={rendered}
              onPress={() => {
                const pressed = !rendered;
                setRenderedPreferred(pressed);
                setHandledReveal(
                  pressed && relativePath !== null
                    ? { path: relativePath, requestId: revealRequestId }
                    : null,
                );
              }}
            >
              {rendered ? (
                <Code2Icon className="size-3.5" />
              ) : renderedMode === "table" ? (
                <Table2Icon className="size-3.5" />
              ) : (
                <EyeIcon className="size-3.5" />
              )}
            </FileSurfaceAction>
          ) : null}
          {canOpenInBrowser ? (
            <FileSurfaceAction
              label={gt`Open file in preview browser`}
              onPress={handleOpenInBrowser}
            >
              <Globe2 className="size-3.5" />
            </FileSurfaceAction>
          ) : null}
          {!layout && !secondary && !isHostFile && previewPath !== null ? (
            <FileSurfaceAction
              label={showExplorer ? gt`Hide file explorer` : gt`Show file explorer`}
              pressed={showExplorer}
              onPress={toggleExplorer}
            >
              <FolderTree className="size-3.5" />
            </FileSurfaceAction>
          ) : null}
          {/* Document previews render their actions here instead of a second header row. */}
          <div ref={setDocumentActionsSlot} className="contents" />
        </div>
      ) : null}
      {relativePath &&
      !attachment &&
      !isHostFile &&
      !mirror &&
      file.data &&
      file.conflictingFile !== undefined ? (
        <FileSaveConflict
          key={relativePath}
          target={{ environmentId, cwd, relativePath }}
          draft={file.data}
          disk={file.conflictingFile}
          canWrite={canWriteFiles}
          pending={file.isPending}
          refresh={file.refresh}
          onPendingChange={handlePendingChange}
          onResolved={() => {
            // The trigger disappears. Wait for both dialogs to release this exact pane.
            const content = contentFocusRef.current;
            if (content)
              requestWorkspaceFocus(
                { area: "panel", selector: `[data-file-content-focus="${contentFocusId}"]` },
                content.ownerDocument,
              );
          }}
        />
      ) : relativePath &&
        !attachment &&
        !isHostFile &&
        !mirror &&
        !canWriteFiles &&
        !fileAccess.isPending ? (
        <div className="shrink-0 border-b px-3 py-1.5 text-2xs text-muted-foreground">
          <T>Read-only connection. Unsaved edits are kept until write access returns.</T>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!previewPath && !stacked && layout?.onOpenFile ? (
          <div className="flex flex-1 items-center justify-center">
            <Button variant="outline" size="sm" onClick={layout.onOpenFile}>
              <FolderOpen />
              {gt`Open file`}
            </Button>
          </div>
        ) : null}
        <div
          ref={definitionHost}
          data-file-preview-host
          tabIndex={-1}
          onKeyDownCapture={(event) => {
            if (
              !showsRawText ||
              !relativePath ||
              !event.altKey ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.code !== "KeyZ" ||
              event.nativeEvent.isComposing
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            if (fileEditorRef.current)
              keepCaretVisibleOnWrap(event.currentTarget, fileEditorRef.current);
            const next = new Set(wrappedFiles);
            if (wordWrap) next.delete(relativePath);
            else next.add(relativePath);
            setWrappedFiles(next);
          }}
          onContextMenu={previewReveal.onContextMenu}
          data-file-text-host={showsRawText ? "" : undefined}
          className={cn("min-w-0 flex-1 flex-col overflow-hidden", previewPath ? "flex" : "hidden")}
        >
          {mayOpenEditor ? (
            // Panel focus lands here and passes to the editor once it attaches. sr-only keeps the
            // 1px box workspace focus needs, and clips it so clicks in the file never reach it.
            // The hand-off waits a microtask: workspace focus checks that focus stayed here.
            <div
              ref={contentFocusRef}
              tabIndex={-1}
              data-workspace-focus-default
              data-file-content-focus={contentFocusId}
              aria-label={gt`File contents`}
              className="sr-only"
              onFocus={() => queueMicrotask(focusEditorFromContent)}
            />
          ) : null}
          {isFolder ? null : blockedSize !== undefined ? (
            <FileSizeNotice bytes={blockedSize} limit={previewLimit} onRefresh={file.refresh} />
          ) : relativePath && !attachment && !file.data && !file.error && !file.isFile ? (
            <FileSurfaceLoading />
          ) : relativePath && attachment ? (
            <AttachmentFilePreview
              key={`${environmentId}:${attachment.id}`}
              name={attachment.name}
              mimeType={attachment.mimeType}
              sizeBytes={attachment.sizeBytes}
              asset={{ environmentId, attachmentId: attachment.id }}
              htmlRender={attachment.htmlRender === true}
              onAttachFile={onAttachFile}
              threadRef={threadRef}
            />
          ) : relativePath && isVideo && absolutePath ? (
            <WorkspaceVideoPreview
              key={`${environmentId}:${threadRef.threadId}:${absolutePath}`}
              environmentId={environmentId}
              threadRef={threadRef}
              draft={draft}
              absolutePath={absolutePath}
              workspaceRoot={cwd}
              name={relativePath}
              workspaceMutationId={workspaceMutationId}
              refreshRevision={fileRefreshRevision}
            />
          ) : relativePath && isAudio && absolutePath ? (
            <WorkspaceAudioPreview
              key={`${environmentId}:${threadRef.threadId}:${absolutePath}`}
              environmentId={environmentId}
              threadRef={threadRef}
              draft={draft}
              absolutePath={absolutePath}
              workspaceRoot={cwd}
              name={relativePath}
              workspaceMutationId={workspaceMutationId}
              refreshRevision={fileRefreshRevision}
            />
          ) : relativePath && isImage && absolutePath ? (
            <WorkspaceImagePreview
              key={absolutePath}
              environmentId={environmentId}
              threadRef={threadRef}
              draft={draft}
              absolutePath={absolutePath}
              workspaceRoot={cwd}
              alt={relativePath}
              workspaceMutationId={workspaceMutationId}
              refreshRevision={fileRefreshRevision}
            />
          ) : relativePath && renderBrowserFile && absolutePath ? (
            <WorkspaceBrowserPreview
              actionsTarget={showsHeader ? documentActionsSlot : undefined}
              key={absolutePath}
              environmentId={environmentId}
              threadRef={threadRef}
              draft={draft}
              absolutePath={absolutePath}
              workspaceRoot={cwd}
              title={relativePath}
              workspaceMutationId={workspaceMutationId}
              contentVersion={file.data?.contentVersion}
              refreshRevision={fileRefreshRevision}
            />
          ) : relativePath && absolutePath && showsLargeText ? (
            <WorkspaceLargeTextPreview
              key={`${threadRef.threadId}:${absolutePath}:${renderTable}:${renderMarkdown}:${fileRefreshRevision}`}
              environmentId={environmentId}
              threadRef={threadRef}
              absolutePath={absolutePath}
              draftCwd={draft ? cwd : null}
              name={relativePath}
              delimiter={renderTable ? tableDelimiter : null}
              markdownCwd={renderMarkdown ? cwd : null}
              copyContents={copyLargeText}
              preview={file.data?.contents ?? ""}
              sizeBytes={file.data?.byteLength ?? 0}
              onPostRender={(complete) => fileLineReveal("codeView", complete)}
              workspaceMutationId={workspaceMutationId}
              refreshRevision={fileRefreshRevision}
              revealLine={revealLine}
              revealRequestId={revealRequestId}
              wordWrap={wordWrap}
              onQuoteSelection={(selection) => quoteReadOnlySelection(relativePath, selection)}
            />
          ) : relativePath &&
            absolutePath &&
            (isDocument || file.readError?.failure === "binary_file") ? (
            <WorkspaceDocumentPreview
              key={`${environmentId}:${threadRef.threadId}:${absolutePath}`}
              environmentId={environmentId}
              threadRef={threadRef}
              draft={draft}
              document={isDocument}
              // The panel's toggle already chose source over its own browser preview.
              sourceOnly={isHtml}
              absolutePath={absolutePath}
              workspaceRoot={cwd}
              name={relativePath.split(/[\\/]/).at(-1) || relativePath}
              sizeBytes={file.data?.byteLength ?? 0}
              workspaceMutationId={workspaceMutationId}
              refreshRevision={fileRefreshRevision}
              actionsTarget={showsHeader ? documentActionsSlot : undefined}
            />
          ) : relativePath && file.error && file.data === null ? (
            <div
              role="alert"
              className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col overflow-auto"
            >
              <div className="my-auto flex shrink-0 flex-col gap-3 px-6 py-6 text-center text-xs leading-relaxed">
                <p className="text-destructive">
                  {file.readError ? filePreviewReadErrorMessage(file.readError, m) : file.error}
                </p>
                {attemptedPath ? (
                  <p className="text-muted-foreground">
                    <T>
                      Attempted path
                      <code className="block break-all font-mono text-foreground select-all">
                        <Var>{attemptedPath}</Var>
                      </code>
                    </T>
                  </p>
                ) : null}
                {!isHostFile ? (
                  <p className="text-muted-foreground">
                    <T>
                      Workspace folder:{" "}
                      <code className="break-all font-mono select-all">
                        <Var>{file.readError?.cwd ?? cwd}</Var>
                      </code>
                      . Check the link's path or locate the file in Files.
                    </T>
                  </p>
                ) : null}
              </div>
            </div>
          ) : relativePath && file.data === null ? (
            <div className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground">
              <Spinner size="lg" />
            </div>
          ) : relativePath && file.data ? (
            renderMermaid ? (
              <Suspense fallback={<FileSurfaceLoading />}>
                <MermaidFilePreview text={file.data.contents} />
              </Suspense>
            ) : isMarkdown && renderMarkdown ? (
              <RenderedMarkdownSurface
                key={relativePath}
                environmentId={environmentId}
                cwd={cwd}
                relativePath={relativePath}
                threadRef={threadRef}
                contents={file.data.contents}
                contentVersion={file.data.contentVersion}
                // A refresh re-mints embedded images too; their cached URLs keep the old bytes.
                workspaceMutationId={withRefreshRevision(workspaceMutationId, fileRefreshRevision)}
                readOnly={
                  file.data.truncated || file.data.readOnly === true || isHostFile || !canWriteFiles
                }
                onPendingChange={handlePendingChange}
              />
            ) : tableDelimiter && renderTable ? (
              <DelimitedTablePreview
                key={`${threadRef.threadId}:${relativePath}`}
                name={relativePath}
                text={file.data.contents}
                truncated={file.data.truncated}
                delimiter={tableDelimiter}
              />
            ) : file.data.truncated ||
              file.data.readOnly === true ||
              isHostFile ||
              !canWriteFiles ||
              hasOverlongTextLine ? (
              <WorkspaceSourcePreview
                key={`${threadRef.threadId}:${relativePath}`}
                cwd={cwd}
                mirror={!!mirror}
                name={relativePath}
                text={file.data.contents}
                onPostRender={fileLineReveal("codeView")}
                wordWrap={wordWrap}
                onQuoteSelection={(selection) => quoteReadOnlySelection(relativePath, selection)}
              />
            ) : (
              <DiffWorkerPoolProvider>
                <EditableFileSurface
                  key={`${threadRef.threadId}:${relativePath}`}
                  environmentId={environmentId}
                  projectId={projectId}
                  cwd={cwd}
                  relativePath={relativePath}
                  composerDraftTarget={composerDraftTarget}
                  contents={file.data.contents}
                  contentVersion={file.data.contentVersion}
                  resolvedTheme={resolvedTheme}
                  revealRequestId={revealRequestId}
                  wordWrap={wordWrap}
                  onPostRender={revealInEditor}
                  onPendingChange={handlePendingChange}
                  onEditorChange={handleEditorChangeStable}
                />
              </DiffWorkerPoolProvider>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
  const editor = (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background",
        stacked && !previewPath && !comparison && "flex-none",
        compact && showSidebar && (previewPath || comparison) && "hidden",
      )}
    >
      {layout?.tabs}
      {comparison && layout ? (
        <FileComparison
          environmentId={environmentId}
          cwd={cwd}
          paths={comparison}
          onClose={() => layout.update({ comparison: null })}
          onSwap={() => layout.update({ comparison: [comparison[1], comparison[0]] })}
        />
      ) : null}
      <RecordLineJump
        value={(line, fromLine, character = 0) => {
          if (!relativePath) return;
          const to = { path: relativePath, line, character };
          navigation.jump(
            fromLine === undefined ? currentLocation() : { ...to, line: fromLine },
            to,
          );
        }}
      >
        {fileContent}
      </RecordLineJump>
    </div>
  );
  return (
    <div
      data-file-view=""
      onMouseUp={(event) => takeThumbButtonNavigation(event, moveInHistory)}
      onKeyDownCapture={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (
          isElementOfAnyWindow(event.target) &&
          event.target.closest("[data-file-view]") !== event.currentTarget
        )
          return;
        const direction = fileHistoryDirection(
          event.nativeEvent,
          event.currentTarget.ownerDocument.defaultView!.navigator.platform,
        );
        if (!direction) return;
        event.preventDefault();
        event.stopPropagation();
        moveInHistory(direction);
      }}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background",
        stacked && "flex-col",
      )}
      ref={(host) => {
        if (!host) return;
        const measure = () => {
          if (host.clientWidth > 0) setCompact(host.clientWidth < 480);
        };
        measure();
        return observeResize(host, measure);
      }}
    >
      {layout && previewPath && !attachment ? (
        <FileEditorGroups
          groups={layout.groups}
          other={other}
          open={(path) => openFromExplorer(path, "kept")}
        >
          {editor}
        </FileEditorGroups>
      ) : (
        editor
      )}
      {showSidebar || (hasBrowsed && supportsExplorer) ? (
        <FileExplorerPane hidden={!showSidebar} side="left" resizable={!stacked}>
          {layout && showSearch ? (
            <ProjectContentSearch
              key={JSON.stringify([threadRef.threadId, browserRoot])}
              inline
              target={{
                environmentId,
                cwd: browserRoot,
                projectName: folder ?? projectName,
                threadRef,
              }}
              initialQuery={layout.state.query}
              onQuery={(query) => {
                layout.update({ query });
                setMatches([]);
              }}
              onDismiss={() => layout.update({ search: false })}
              onSelect={(match, results) => {
                const path = panelPath(match.path);
                setMatches(
                  results.filter((row) => row.path === match.path).map((row) => ({ ...row, path })),
                );
                if (compact) setBrowseRequest(null);
                layout.update({ comparison: null, search: !compact });
                useRightPanelStore
                  .getState()
                  .openFile(threadRef, path, searchMatchPosition(match), "kept");
              }}
            />
          ) : null}
          <div
            className={showSearch ? "hidden" : "contents"}
            onDoubleClick={focusEditorOnTreeRowClickOrEnter}
            onKeyDown={(event) => {
              if (event.key === "Enter") focusEditorOnTreeRowClickOrEnter(event);
            }}
          >
            <FileBrowserPanel
              key={`${environmentId}:${hostFolderPath ?? browserRoot}`}
              environmentId={environmentId}
              projectRoot={cwd}
              showTreeHeader={splitFiles}
              directoryRequest={projectDirectory}
              cwd={hostFolderPath ?? browserRoot}
              projectName={hostFolderPath ?? folder ?? projectName}
              hostFolder={hostFolderPath !== null}
              visible={explorerVisible}
              selectedPath={previewPath ? treePath : null}
              revealRequestId={activeTab?.revealRequestId ?? revealRequestId}
              onOpenFile={(path, mode) =>
                openFromExplorer(hostFolderPath ? path : panelPath(path), mode)
              }
              onOpenFilePreview={(path) => {
                if (isHtmlPreviewFile(path)) {
                  setRenderBrowserFilePreferred(true);
                } else {
                  setRenderMarkdownPreferred(true);
                }
                openFromExplorer(hostFolderPath ? path : panelPath(path));
              }}
              answersPanelFind={showExplorer && !showSearch && (compact || !previewPath)}
              workspaceMutationId={workspaceMutationId}
              {...(previewPath
                ? {
                    onRefreshSelectedFile: () => {
                      refreshFile();
                      setFileRefreshRevision((value) => value + 1);
                    },
                  }
                : {})}
            />
          </div>
        </FileExplorerPane>
      ) : null}
    </div>
  );
}

// A draft has no thread yet, so its download is scoped to the draft's workspace instead.
function largeFileResource(
  threadRef: ScopedThreadRef,
  absolutePath: string,
  draftCwd: string | null,
): AssetResource {
  return draftCwd === null
    ? {
        _tag: "media-file",
        threadId: threadRef.threadId,
        path: absolutePath,
        disposition: "attachment",
      }
    : {
        _tag: "draft-workspace-file",
        cwd: draftCwd,
        path: absolutePath,
        disposition: "attachment",
      };
}

export function WorkspaceLargeTextPreview(props: {
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef;
  absolutePath: string;
  /** The draft's workspace while the thread does not exist yet. */
  draftCwd: string | null;
  name: string;
  delimiter: "," | "\t" | null;
  /** Renders the file as Markdown resolving links against this workspace; null shows source. */
  markdownCwd: string | null;
  copyContents: RefObject<(() => Promise<string>) | null>;
  /** The first megabyte already read, shown until the whole file arrives. */
  preview: string;
  sizeBytes: number;
  onPostRender?: ComponentProps<typeof LargeFilePreview>["onPostRender"];
  workspaceMutationId: string | null;
  refreshRevision?: number;
  revealLine: number | null;
  revealRequestId: number;
  wordWrap: boolean;
  onQuoteSelection?: (selection: ReadOnlySourceQuoteSelection) => void;
}) {
  const m = useMessages();
  const resource = largeFileResource(props.threadRef, props.absolutePath, props.draftCwd);
  const gt = useGT();
  const [revision, setRevision] = useState(0);
  const showError = (cause: unknown) => {
    toastManager.add({
      type: "error",
      title: gt`Could not read file`,
      description: thrownErrorMessage(cause, m) ?? gt`Try again.`,
    });
  };
  // Each workspace mutation or manual refresh re-mints the file's URL and its embedded images' URLs.
  const assetRevision = withRefreshRevision(props.workspaceMutationId, props.refreshRevision ?? 0);
  const assetUrl = useAssetUrlState(props.environmentId, resource, assetRevision);
  const refreshAssetUrl = useAssetUrlRefresh(props.environmentId, resource);
  const contentRevision = JSON.stringify([
    props.environmentId,
    resource,
    assetUrl._tag === "Success" ? (assetUrl.fileRevision ?? props.workspaceMutationId) : null,
    revision,
    props.refreshRevision ?? 0,
  ]);
  const [loaded, setLoaded] = useState<{ revision: string; url: string } | null>(null);
  if (assetUrl._tag === "Success" && !assetUrl.waiting && loaded?.revision !== contentRevision) {
    setLoaded({ revision: contentRevision, url: assetUrl.url });
  }
  if (assetUrl._tag === "Failure")
    return (
      <FileSurfaceFailure
        message={gt`Unable to load file preview.`}
        onRetry={() => {
          setRevision((value) => value + 1);
          void refreshAssetUrl().catch(showError);
        }}
      />
    );
  if (assetUrl._tag !== "Success" || loaded === null) return <FileSurfaceLoading />;
  const src = `${loaded.url}${loaded.url.includes("?") ? "&" : "?"}revision=${encodeURIComponent(loaded.revision)}`;
  const retry = () => {
    void refreshAssetUrl()
      .then(() => setRevision((value) => value + 1))
      .catch(showError);
  };
  return (
    <LargeFilePreview
      key={`${src}:${revision}`}
      src={src}
      name={props.name}
      preview={props.preview}
      sizeBytes={props.sizeBytes}
      delimiter={props.delimiter}
      markdownCwd={props.markdownCwd}
      threadRef={props.threadRef}
      workspaceMutationId={assetRevision}
      copyContents={props.copyContents}
      onRetry={retry}
      onPostRender={props.onPostRender}
      revealLine={props.revealLine}
      revealRequestId={props.revealRequestId}
      wordWrap={props.wordWrap}
      {...(props.onQuoteSelection ? { onQuoteSelection: props.onQuoteSelection } : {})}
    />
  );
}
