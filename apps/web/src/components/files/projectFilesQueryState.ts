import { filePreviewKind } from "@t3tools/shared/filePreview";
import { isHostPath } from "@t3tools/shared/path";
import { previewLimitBytes } from "./largeTextProtocol";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useMessages, msg } from "gt-react";
import {
  type EnvironmentId,
  type ProjectListEntriesResult,
  PROJECT_COMPARISON_MAX_BYTES,
  ProjectReadFileError,
  type ProjectReadFileResult,
  T3_PROJECT_FILE_NAME,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import type { MessageResolver } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { projectEnvironment } from "~/state/projects";
import { useProjectPathSearch } from "~/state/queries";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";

const EMPTY_PROJECT_FILE_PATH = "";
const EMPTY_PROJECT_ENTRIES_QUERY_ATOM = Atom.make(
  AsyncResult.initial<ProjectListEntriesResult, never>(false),
);
const EMPTY_PROJECT_FILE_QUERY_ATOM = Atom.make(
  AsyncResult.initial<ProjectReadFileResult, never>(false),
).pipe(Atom.withLabel("project-file-query:empty"));
export function optimisticFileAtom(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
) {
  return projectEnvironment.optimisticFile({ environmentId, cwd, relativePath });
}

// Dirty contents must survive a closed preview, including failed or unauthorized saves.
const unsavedFileMounts = new Map<ReturnType<typeof optimisticFileAtom>, () => void>();

function releaseUnsavedFile(atom: ReturnType<typeof optimisticFileAtom>): void {
  const unmount = unsavedFileMounts.get(atom);
  unsavedFileMounts.delete(atom);
  unmount?.();
}

interface ProjectQueryState<A> {
  readonly data: A | null;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly refresh: () => void;
}

interface ProjectFileQueryState extends ProjectQueryState<ProjectReadFileResult> {
  readonly access: ReturnType<typeof useFilesystemReadAccess>;
  /** Undefined while saving normally, null when the disk copy is unavailable. */
  readonly conflictingFile?: ProjectReadFileResult | null;
  readonly readError: ProjectReadFileError | null;
  readonly isNotFile: boolean;
  readonly isFile: boolean;
}

function getProjectEntriesQueryAtom(
  environmentId: EnvironmentId,
  cwd: string,
  directoryPath?: string,
) {
  return projectEnvironment.listEntries({
    environmentId,
    input: { cwd, ...(directoryPath !== undefined ? { directoryPath } : {}) },
  });
}

export function getProjectFileQueryAtom(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string | null,
  forComparison = false,
) {
  return projectEnvironment.readFile({
    environmentId,
    input: {
      cwd,
      relativePath: relativePath ?? EMPTY_PROJECT_FILE_PATH,
      // A missing workspace file must settle as absent instead of reviving a cached read.
      ...(relativePath && !isHostPath(relativePath)
        ? { includeVersion: true, allowMissing: true }
        : {}),
      ...(forComparison
        ? { forComparison: true as const, previewMaxBytes: PROJECT_COMPARISON_MAX_BYTES }
        : relativePath === T3_PROJECT_FILE_NAME
          ? {}
          : { previewMaxBytes: previewLimitBytes(filePreviewKind({ name: relativePath ?? "" })) }),
    },
  });
}

export function setProjectFileQueryData(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
  contents: string,
  version?: string,
): void {
  const atom = optimisticFileAtom(environmentId, cwd, relativePath);
  if (!unsavedFileMounts.has(atom)) {
    unsavedFileMounts.set(atom, appAtomRegistry.mount(atom));
  }
  // Most editor snapshots are replaced before any preview needs their UTF-8 size.
  const pending = appAtomRegistry.get(atom);
  // A write can finish before the next keystroke's render. Keep its newer base.
  const contentVersion = pending?.data.contentVersion ?? version;
  let byteLength: number | undefined;
  appAtomRegistry.set(atom, {
    saved: false,
    ...(!pending?.saved && pending?.conflict ? { conflict: true } : {}),
    data: {
      relativePath,
      contents,
      ...(contentVersion ? { contentVersion } : {}),
      get byteLength() {
        return (byteLength ??= new TextEncoder().encode(contents).byteLength);
      },
      truncated: false,
    },
  });
}

export function getOptimisticProjectFileQueryData(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
): ProjectReadFileResult | null {
  return appAtomRegistry.get(optimisticFileAtom(environmentId, cwd, relativePath))?.data ?? null;
}

export function getProjectFileContents(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
): string | undefined {
  const optimistic = getOptimisticProjectFileQueryData(environmentId, cwd, relativePath);
  if (optimistic) return optimistic.contents;
  const result = appAtomRegistry.get(getProjectFileQueryAtom(environmentId, cwd, relativePath));
  const data = Option.getOrUndefined(AsyncResult.value(result));
  return data?.exists === false ? undefined : data?.contents;
}

export function getUnsavedProjectFile(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
) {
  const optimistic = appAtomRegistry.get(optimisticFileAtom(environmentId, cwd, relativePath));
  return optimistic?.saved ? null : optimistic;
}

/** Advance even a newer local draft after the preceding save, or pause the whole file. */
export function updateProjectFileVersion(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
  version: string | null,
): void {
  const atom = optimisticFileAtom(environmentId, cwd, relativePath);
  const draft = appAtomRegistry.get(atom);
  if (!draft || draft.saved) return;
  if (version === null) {
    appAtomRegistry.set(atom, { ...draft, conflict: true });
    appAtomRegistry.refresh(getProjectFileQueryAtom(environmentId, cwd, relativePath));
    return;
  }
  appAtomRegistry.set(atom, {
    saved: false,
    data: { ...draft.data, contentVersion: version },
  });
}

export function confirmProjectFileQueryData(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
  contents: string,
): boolean {
  const atom = optimisticFileAtom(environmentId, cwd, relativePath);
  const optimisticFile = appAtomRegistry.get(atom);
  if (optimisticFile?.data.contents !== contents) return false;

  const queryAtom = getProjectFileQueryAtom(environmentId, cwd, relativePath);
  appAtomRegistry.set(atom, {
    ...optimisticFile,
    saved: true,
    confirmingQuery: queryAtom,
  });
  // Refresh first: it restarts the idle read's TTL, so the read never outlives this overlay.
  appAtomRegistry.refresh(queryAtom);
  releaseUnsavedFile(atom);
  return true;
}

export function resolveProjectFileQueryData(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string | null,
  data: ProjectReadFileResult | null,
): ProjectReadFileResult | null {
  if (relativePath === null) return data;
  return appAtomRegistry.get(optimisticFileAtom(environmentId, cwd, relativePath))?.data ?? data;
}

export function clearProjectFileQueryData(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
): void {
  const atom = optimisticFileAtom(environmentId, cwd, relativePath);
  appAtomRegistry.set(atom, null);
  releaseUnsavedFile(atom);
}

function failureCause<A>(result: AsyncResult.AsyncResult<A, unknown>): unknown {
  return result._tag === "Failure" ? Cause.squash(result.cause) : null;
}

function errorMessage(cause: unknown, resolve: MessageResolver): string | null {
  if (cause === null) return null;
  return thrownErrorMessage(cause, resolve) ?? resolve(msg("Workspace query failed."));
}

const isProjectReadFileError = Schema.is(ProjectReadFileError);

/** `revision` is the workspace mutation id; a new one refetches the listing. */
export function useProjectEntriesQuery(
  environmentId: EnvironmentId,
  cwd: string,
  directoryPath?: string,
  revision?: string | null,
  providedResolve?: MessageResolver,
): ProjectQueryState<ProjectListEntriesResult> {
  const currentMessages = useMessages();
  const resolve = providedResolve ?? currentMessages;
  const fileAccess = useFilesystemReadAccess(environmentId, resolve);
  const { canReadFiles } = fileAccess;
  const atom = canReadFiles
    ? getProjectEntriesQueryAtom(environmentId, cwd, directoryPath)
    : EMPTY_PROJECT_ENTRIES_QUERY_ATOM;
  const result = useAtomValue(revisionedQuery(atom, canReadFiles ? revision : undefined));
  const refreshAtom = useAtomRefresh(atom);
  const refresh = () => refreshAtom();
  return {
    data: AsyncResult.getOrElse(result, () => null),
    error: fileAccess.isPending
      ? null
      : canReadFiles
        ? errorMessage(failureCause(result), resolve)
        : (fileAccess.error ?? resolve(msg("This connection cannot read host files."))),
    isPending: fileAccess.isPending || result.waiting,
    refresh,
  };
}

/** Empty queries return frecency-ranked files without transferring the full workspace listing. */
export function useProjectFilePickerQuery(
  environmentId: EnvironmentId,
  cwd: string,
  query: string | null,
  limit: number,
  options?: { readonly imageOnly?: boolean },
  providedResolve?: MessageResolver,
) {
  const currentMessages = useMessages();
  const resolve = providedResolve ?? currentMessages;
  const search = useProjectPathSearch(
    {
      environmentId,
      cwd,
      query,
      kind: "file",
      ...(options?.imageOnly ? { imageOnly: true } : {}),
    },
    limit,
    { allowEmptyQuery: true },
    resolve,
  );

  return {
    // Kept entries answer the earlier query, so pickers must not open one while this is pending.
    entries: search.entries,
    error: search.error,
    isPending: search.isPending,
    matchedQuery: search.searchedQuery,
    flush: search.flush,
  };
}

export function useComparisonFileQuery(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string | null,
) {
  return useProjectFileQuery(
    environmentId,
    cwd,
    relativePath,
    relativePath !== null,
    undefined,
    undefined,
    true,
  );
}

export function useProjectFileQuery(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string | null,
  enabled = true,
  revision?: string | null,
  providedResolve?: MessageResolver,
  forComparison = false,
): ProjectFileQueryState {
  const currentMessages = useMessages();
  const resolve = providedResolve ?? currentMessages;
  // Read media-like paths too; a failed read is how folders with those names are detected.
  const fileAccess = useFilesystemReadAccess(environmentId, resolve);
  const { canReadFiles } = fileAccess;
  const atom =
    enabled && canReadFiles
      ? getProjectFileQueryAtom(environmentId, cwd, relativePath, forComparison)
      : EMPTY_PROJECT_FILE_QUERY_ATOM;
  // Reading the bare atom first makes a new file look cached and immediately refetches it.
  const result = useAtomValue(
    revisionedQuery(atom, enabled && canReadFiles ? revision : undefined),
  );
  const refreshAtom = useAtomRefresh(atom);
  const refresh = () => refreshAtom();
  const readData = AsyncResult.getOrElse(result, () => null);
  const isMissing = readData?.exists === false;
  const optimisticResult = useAtomValue(
    optimisticFileAtom(environmentId, cwd, relativePath ?? EMPTY_PROJECT_FILE_PATH),
  );
  const optimisticFile = relativePath === null ? null : optimisticResult;
  const cause = failureCause(result);
  const conflict = canReadFiles && !optimisticFile?.saved && optimisticFile?.conflict;
  const readError = !conflict && isProjectReadFileError(cause) ? cause : null;
  const data = canReadFiles ? (optimisticFile?.data ?? (isMissing ? null : readData)) : null;
  const isNotFile = readError?.failure === "path_not_file";

  return {
    access: fileAccess,
    data,
    ...(conflict
      ? {
          conflictingFile:
            result._tag === "Success" && !result.waiting && !isMissing ? readData : null,
        }
      : {}),
    error:
      !enabled || fileAccess.isPending || conflict
        ? null
        : canReadFiles
          ? isMissing && !optimisticFile
            ? resolve(msg`'${{ path: relativePath }}' does not exist.`)
            : errorMessage(cause, resolve)
          : (fileAccess.error ?? resolve(msg("This connection cannot read host files."))),
    isPending: enabled && (fileAccess.isPending || result.waiting),
    readError,
    isNotFile,
    // A folder error overrides cached contents retained across failed refreshes.
    isFile: !isNotFile && (data !== null || readError?.failure === "binary_file"),
    refresh,
  };
}
