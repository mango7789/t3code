import { localEnvironmentIdAtom } from "./state/primaryEnvironment";
import {
  AuthOrchestrationOperateScope,
  buildRemoteOpenUrl,
  EDITORS,
  type ContextMenuItem,
  type EditorId,
  type EnvironmentId,
  type ContextMenuSource,
} from "@t3tools/contracts";

import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { isHostPath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import type { MouseEvent as ReactMouseEvent } from "react";
import { isElementOfAnyWindow } from "./lib/ownerWindow";
import { contextMenuSourceOf } from "./contextMenuSource";
import { joinDiffFilePath, resolveDiffPathForWorkspace } from "./diffFileActions";
import {
  revealInFileExplorerLabelForKind,
  revealInFileExplorerLabelForOs,
} from "~/components/preview/fileExplorerLabel";
import { writeTextToClipboard } from "./hooks/useCopyToClipboard";
import { useEditorMenuIcons } from "./editorMenuIcons";
import { readLocalApi } from "./localApi";
import {
  openRemoteEditorUrl,
  useRemoteCapableEditors,
  useRemoteOpenResolution,
} from "./remoteOpen";
import { serverEnvironment } from "./state/server";
import { useEnvironmentScope } from "./state/session";
import { shellEnvironment } from "./state/shell";
import { useAtomCommand } from "./state/use-atom-command";
import { toastManager } from "./components/ui/toast";
import { useAtomValue } from "@effect/atom-react";
import { msg, useMessages } from "gt-react";

import type { MessageResolver } from "./i18n/messages";

export type FileContextMenuAction =
  | "reveal-in-folder"
  | "open"
  /** Submenu parent; never the activated id. */
  | "open-with"
  | `editor:${EditorId}`;

export interface FileContextMenuTarget {
  readonly environmentId: EnvironmentId | null;
  /** Repo- or workspace-relative file path, as shown in diffs. */
  readonly filePath: string;
  readonly workspaceRoot: string | undefined;
  readonly repositoryRoot?: string | undefined;
  readonly isDirectory?: boolean;
}

function resolveFileContextMenuAbsolutePath(target: FileContextMenuTarget): string | null {
  const workspaceFilePath = resolveDiffPathForWorkspace({
    filePath: target.filePath,
    workspaceRoot: target.workspaceRoot,
    repositoryRoot: target.repositoryRoot,
  });
  if (workspaceFilePath === null) return null;
  if (target.workspaceRoot === undefined) {
    return workspaceFilePath.startsWith("/") || /^[a-zA-Z]:/.test(workspaceFilePath)
      ? workspaceFilePath
      : null;
  }
  return joinDiffFilePath(target.workspaceRoot, workspaceFilePath);
}

const EDITOR_LABEL_BY_ID = new Map(EDITORS.map((editor) => [editor.id, editor.label]));

export interface FileContextMenuCapabilities {
  readonly revealLabel: string | undefined;
  readonly canOpenDefault: boolean;
  readonly editorIds: ReadonlyArray<EditorId>;
}

function buildFileContextMenuItems(input: {
  readonly hasAbsolutePath: boolean;
  readonly capabilities: FileContextMenuCapabilities;
  readonly editorIcons: ReadonlyMap<EditorId, string>;
  readonly resolve: MessageResolver;
}): readonly ContextMenuItem<FileContextMenuAction>[] {
  if (!input.hasAbsolutePath) return [];
  const items: ContextMenuItem<FileContextMenuAction>[] = [];
  if (input.capabilities.canOpenDefault) {
    items.push({
      id: "open",
      label: input.resolve(msg({ context: "verb, opens a file" })`Open`),
      icon: "pencil",
    });
  }
  if (input.capabilities.revealLabel !== undefined) {
    items.push({
      id: "reveal-in-folder",
      label: input.capabilities.revealLabel,
      icon: "folder-tree",
    });
  }
  const editorIds = input.capabilities.editorIds.filter((id) => id !== "file-manager");
  if (editorIds.length > 0) {
    items.push({
      id: "open-with",
      label: input.resolve(msg("Open with")),
      children: editorIds.map((editorId) => {
        const iconImage = input.editorIcons.get(editorId);
        return {
          id: `editor:${editorId}` as FileContextMenuAction,
          label: EDITOR_LABEL_BY_ID.get(editorId) ?? editorId,
          ...(iconImage === undefined ? {} : { iconImage }),
        };
      }),
    });
  }
  return items;
}

function useFileActions(environmentId: EnvironmentId | null) {
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const configAtom = serverEnvironment.configValueAtom(environmentId);
  const resolve = useMessages();

  const remoteOpen = useRemoteOpenResolution(environmentId);
  const remoteCapableEditors = useRemoteCapableEditors();
  const mode = environmentId !== null && remoteOpen.isResolved ? remoteOpen.state.mode : null;
  // Shell actions run on the server host, which is the viewer's machine only in local-exec.
  const canOperateHost = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const isLocalExec = mode === "local-exec" && canOperateHost;
  const remoteHost = remoteOpen.state.mode === "remote-links" ? remoteOpen.state.host : null;

  const localEditors = useAtomValue(configAtom, (config) => config?.availableEditors);
  const availableEditors = isLocalExec
    ? (localEditors ?? [])
    : mode === "remote-links"
      ? remoteCapableEditors
      : [];
  // WSL can reveal in Windows Explorer despite reporting Linux; use server wording.
  const revealLabel = useAtomValue(configAtom, (config) =>
    isLocalExec &&
    config?.shellRevealInFileManager === true &&
    config.availableEditors.includes("file-manager")
      ? config.shellRevealInFileManagerKind === undefined
        ? revealInFileExplorerLabelForOs(config.environment.platform.os, resolve)
        : revealInFileExplorerLabelForKind(config.shellRevealInFileManagerKind, resolve)
      : undefined,
  );
  const capabilities: FileContextMenuCapabilities = {
    revealLabel,
    canOpenDefault: isLocalExec && availableEditors.includes("file-manager"),
    editorIds: availableEditors,
  };

  const editorFailureTitle = (editor: EditorId) =>
    resolve(msg`Could not open in ${{ editor: EDITOR_LABEL_BY_ID.get(editor) ?? editor }}`);

  const activatePath = async (
    action: FileContextMenuAction,
    absolutePath: string,
    isDirectory = false,
  ): Promise<void> => {
    if (environmentId === null) return;

    const reveal = action === "reveal-in-folder";
    const editor =
      action === "open" || reveal
        ? ("file-manager" as const)
        : (action.slice("editor:".length) as EditorId);
    if (action === "open" && !capabilities.canOpenDefault) return;
    if (reveal && capabilities.revealLabel === undefined) return;
    if (action !== "open" && !reveal && !capabilities.editorIds.includes(editor)) return;

    if (remoteHost !== null) {
      const url = buildRemoteOpenUrl({
        editor,
        ...remoteHost,
        absolutePath,
        isFile: !isDirectory,
      });
      if (url !== undefined && (await openRemoteEditorUrl(url))) return;
      toastManager.add({
        type: "error",
        title: editorFailureTitle(editor),
        description: absolutePath,
      });
      return;
    }

    const result = await openInEditor({
      environmentId,
      input: { cwd: absolutePath, editor, position: {}, ...(reveal ? { reveal: true } : {}) },
    });
    if (result._tag !== "Failure") return;
    toastManager.add({
      type: "error",
      title:
        action === "open"
          ? resolve(msg("Could not open file"))
          : reveal
            ? resolve(msg("Unable to reveal file"))
            : editorFailureTitle(editor),
      description: absolutePath,
    });
  };

  return { capabilities, activatePath };
}

export function useWorkspaceReveal() {
  const localId = useAtomValue(localEnvironmentIdAtom);
  const { capabilities, activatePath } = useFileActions(localId);
  const onMac = useAtomValue(
    serverEnvironment.configValueAtom(localId),
    (config) => config?.environment.platform.os === "darwin",
  );
  return (environmentId: EnvironmentId, cwd: string | null | undefined) =>
    environmentId === localId && cwd && onMac && capabilities.revealLabel
      ? () => activatePath("reveal-in-folder", cwd, true)
      : null;
}

export function showPathMenu(
  event: ReactMouseEvent<HTMLElement>,
  target: string,
  resolve: MessageResolver,
  options?: {
    root?: string | undefined;
    revealLabel?: string | undefined;
    reveal: () => Promise<void>;
  },
) {
  const api = readLocalApi();
  if (!api || event.defaultPrevented || !isHostPath(target)) return;
  event.preventDefault();
  event.stopPropagation();
  const relative = workspaceRelativeFilePath(target, options?.root);
  const items: ContextMenuItem<"absolute" | "relative" | "reveal">[] = [
    { id: "absolute", label: resolve(msg("Copy absolute path")) },
  ];
  if (relative !== null) items.push({ id: "relative", label: resolve(msg("Copy relative path")) });
  if (options?.revealLabel) items.push({ id: "reveal", label: options.revealLabel });
  const position = { x: event.clientX, y: event.clientY };
  const source = contextMenuSourceOf(event);
  void settlePromise(async () => {
    const action = await api.contextMenu.show(items, position, source);
    if (action === "reveal") return options?.reveal();
    const value = action === "absolute" ? target : action === "relative" ? relative : null;
    if (value) {
      await writeTextToClipboard(value).catch(() => {
        toastManager.add({ type: "error", title: resolve(msg("Failed to copy path")) });
      });
    }
  });
}

export function useFilePreviewReveal(
  environmentId: EnvironmentId | null,
  path: string | null,
  root?: string,
) {
  const { capabilities, activatePath } = useFileActions(environmentId);
  const resolve = useMessages();
  const label = path && isHostPath(path) ? capabilities.revealLabel : undefined;
  const reveal = () => {
    if (path && label) void activatePath("reveal-in-folder", path);
  };
  const onContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (!label || event.defaultPrevented) return;
    const nodes = event.nativeEvent.composedPath();
    if (
      !nodes.includes(event.currentTarget) ||
      nodes.some(
        (node) =>
          isElementOfAnyWindow(node) &&
          (node.matches("input,textarea,select,button,a[href],audio,video,[role=textbox]") ||
            (node as HTMLElement).isContentEditable),
      )
    )
      return;
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (selection && !selection.isCollapsed) return;
    if (path) onPathContextMenu(event, path, false);
  };
  const onPathContextMenu = (
    event: ReactMouseEvent<HTMLElement>,
    target: string,
    directory: boolean,
  ) =>
    showPathMenu(event, target, resolve, {
      root,
      revealLabel: capabilities.revealLabel,
      reveal: () => activatePath("reveal-in-folder", target, directory),
    });
  return { label, reveal, onContextMenu, onPathContextMenu };
}

export function useFileContextMenu(environmentId: EnvironmentId | null) {
  const { capabilities, activatePath } = useFileActions(environmentId);
  const resolve = useMessages();
  const editorIcons = useEditorMenuIcons(capabilities.editorIds);
  const activate = async (action: FileContextMenuAction, target: FileContextMenuTarget) => {
    const absolutePath = resolveFileContextMenuAbsolutePath(target);
    if (absolutePath !== null) await activatePath(action, absolutePath, target.isDirectory);
  };
  const show = async (
    target: FileContextMenuTarget,
    position?: { x: number; y: number },
    source?: ContextMenuSource,
  ): Promise<void> => {
    const api = readLocalApi();
    const items = buildFileContextMenuItems({
      hasAbsolutePath: resolveFileContextMenuAbsolutePath(target) !== null,
      capabilities,
      editorIcons,
      resolve,
    });
    if (items.length === 0 || api === undefined) return;
    const clicked = await api.contextMenu.show(items, position, source);
    if (clicked === null) return;
    await activate(clicked as FileContextMenuAction, target);
  };

  return {
    buildItems: (target: FileContextMenuTarget) =>
      buildFileContextMenuItems({
        hasAbsolutePath: resolveFileContextMenuAbsolutePath(target) !== null,
        capabilities,
        editorIcons,
        resolve,
      }),
    capabilities,
    activate,
    show,
  };
}

export function useFileContextMenuHandler(environmentId: EnvironmentId | null) {
  const contextMenu = useFileContextMenu(environmentId);
  return (
    target: FileContextMenuTarget,
    event?: Pick<MouseEvent, "type" | "button" | "detail" | "clientX" | "clientY">,
  ) => {
    void contextMenu.show(
      target,
      event ? { x: event.clientX, y: event.clientY } : undefined,
      event ? contextMenuSourceOf(event) : undefined,
    );
  };
}
