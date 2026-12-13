import { isLocalEditorFileUrl } from "@t3tools/contracts";
import { fileBasename, isAbsolutePath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import {
  inlineCodeFilePathCandidate,
  isRelativeFilePath,
  normalizeMarkdownLinkDestination,
  parseMarkdownFileLink,
  resolveMarkdownFileLink,
} from "@t3tools/shared/markdownLinks";
import { parseFileUrlHref, splitFilePathPosition } from "@t3tools/shared/fileLinks";

import { formatWorkspaceRelativePath } from "./filePathDisplay";
import { isTerminalLinkActivation } from "./terminal-links";

export interface MarkdownFileLinkMeta {
  filePath: string;
  workspaceLookupPath: string | null;
  targetPath: string;
  displayPath: string;
  workspaceRelativePath: string | null;
  basename: string;
  line?: number;
  column?: number;
  endLine?: number;
}

export function shouldOpenMarkdownFileLinkInEditor(
  event: Pick<MouseEvent, "metaKey" | "ctrlKey">,
  platform?: string,
): boolean {
  return isTerminalLinkActivation(event, platform);
}

export function rewriteMarkdownFileUriHref(href: string | undefined): string | null {
  if (!href) return null;
  const normalized = normalizeMarkdownLinkDestination(href);
  const target = parseFileUrlHref(normalized);
  if (!target) return null;
  const rewritten = `${target.path}${target.hash}`;
  // Only the scheme marks some host paths, like `/nix/store/x/bin/tool`, as files.
  return parseMarkdownFileLink(rewritten) || !parseMarkdownFileLink(normalized)
    ? rewritten
    : normalized;
}

const WINDOWS_DRIVE_PATH_REGEX = /^[A-Za-z]:[\\/]/;

export function normalizeMarkdownLinkHrefKey(href: string): string {
  const normalizedHref = normalizeMarkdownLinkDestination(href);
  const rewrittenHref = rewriteMarkdownFileUriHref(normalizedHref) ?? normalizedHref;
  return WINDOWS_DRIVE_PATH_REGEX.test(rewrittenHref)
    ? rewrittenHref.replaceAll("\\", "/")
    : rewrittenHref;
}

export function isLocalEditorFileHref(href: string): boolean {
  try {
    return isLocalEditorFileUrl(new URL(href));
  } catch {
    return false;
  }
}

// Every message resolves its links and code spans more than once while rendering.
const MAX_MEMOIZED = 4_000;
const inlineCodeMetas = new Map<string, MarkdownFileLinkMeta | null>();
const linkMetas = new Map<string, MarkdownFileLinkMeta | null>();

function memoized(
  cache: Map<string, MarkdownFileLinkMeta | null>,
  key: string,
  resolve: () => MarkdownFileLinkMeta | null,
): MarkdownFileLinkMeta | null {
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  if (cache.size >= MAX_MEMOIZED) cache.clear();
  const meta = resolve();
  cache.set(key, meta);
  return meta;
}

export function resolveInlineCodeFileLinkMeta(
  codeText: string,
  cwd?: string,
  baseDir: string | undefined = cwd,
): MarkdownFileLinkMeta | null {
  return memoized(inlineCodeMetas, `${cwd ?? ""}\u0000${baseDir ?? ""}\u0000${codeText}`, () =>
    resolveInlineCodeFileLinkMetaUncached(codeText, cwd, baseDir),
  );
}

function resolveInlineCodeFileLinkMetaUncached(
  codeText: string,
  cwd: string | undefined,
  baseDir: string | undefined,
): MarkdownFileLinkMeta | null {
  const candidate = inlineCodeFilePathCandidate(codeText);
  if (candidate === null) return null;

  return resolveMarkdownFileLinkMeta(
    candidate,
    cwd,
    inlineCodePathNamesFromWorkspaceRoot(candidate, cwd, baseDir) ? cwd : baseDir,
  );
}

function inlineCodePathNamesFromWorkspaceRoot(
  candidate: string,
  cwd: string | undefined,
  baseDir: string | undefined,
): boolean {
  if (!cwd || !baseDir || !isRelativeFilePath(candidate)) return false;
  if (/^(?:~|\.{1,2})\//.test(candidate)) return false;
  if (!splitFilePathPosition(candidate).path.includes("/")) return false;
  return workspaceRelativeFilePath(baseDir, cwd) !== null;
}

export function resolveMarkdownFileLinkMeta(
  href: string | undefined,
  cwd?: string,
  baseDir: string | undefined = cwd,
): MarkdownFileLinkMeta | null {
  if (href === undefined) return null;
  return memoized(linkMetas, `${cwd ?? ""}\u0000${baseDir ?? ""}\u0000${href}`, () =>
    resolveMarkdownFileLinkMetaUncached(href, cwd, baseDir),
  );
}

const REMOTE_LINUX_HOME_RE = /^\/(?:home\/[^/]+|root)\/(.+)$/;

function mapRemoteLinuxPathToLocalWorkspace(
  filePath: string,
  cwd: string | undefined,
): { filePath: string; workspaceRelativePath: string | null; workspaceLookupPath: string | null } | null {
  if (!cwd || !cwd.startsWith("/Users/")) return null;
  const match = REMOTE_LINUX_HOME_RE.exec(filePath);
  if (!match?.[1]) return null;
  const rest = match[1];
  const cleanCwd = cwd.replace(/\/+$/, "");
  const cwdBase = fileBasename(cleanCwd);
  if (cwdBase) {
    const marker = `${cwdBase}/`;
    const idx = rest === cwdBase ? -1 : rest.indexOf(marker);
    if (idx === 0 || (idx > 0 && rest[idx - 1] === "/")) {
      const rel = rest.slice(idx + marker.length).replace(/^\/+/, "");
      if (rel) {
        return {
          filePath: `${cleanCwd}/${rel}`,
          workspaceRelativePath: rel,
          workspaceLookupPath: rel,
        };
      }
    }
  }
  // Different top-level folder name on remote server: strip first segment so workspace lookup can match.
  const slash = rest.indexOf("/");
  if (slash > 0 && slash < rest.length - 1) {
    const rel = rest.slice(slash + 1).replace(/^\/+/, "");
    if (rel) {
      return {
        filePath,
        workspaceRelativePath: null,
        workspaceLookupPath: rel,
      };
    }
  }
  return null;
}

function resolveMarkdownFileLinkMetaUncached(
  href: string | undefined,
  cwd: string | undefined,
  baseDir: string | undefined,
): MarkdownFileLinkMeta | null {
  const resolved = resolveMarkdownFileLink(href, cwd, baseDir);
  if (!resolved) return null;
  const {
    sourcePath,
    targetPath,
    position: { path, ...lines },
  } = resolved;
  const directRelative = workspaceRelativeFilePath(path, cwd);
  const remoteMapped =
    directRelative === null ? mapRemoteLinuxPathToLocalWorkspace(path, cwd) : null;
  const effectivePath = remoteMapped?.filePath ?? path;
  const effectiveTarget =
    remoteMapped && remoteMapped.filePath !== path
      ? `${remoteMapped.filePath}${lines.line !== undefined ? `:${lines.line}` : ""}`
      : targetPath;
  const effectiveRelative = remoteMapped?.workspaceRelativePath ?? directRelative;
  const effectiveLookup =
    remoteMapped?.workspaceLookupPath ??
    (!isAbsolutePath(sourcePath) &&
    baseDir !== undefined &&
    workspaceRelativeFilePath(baseDir, cwd) === "."
      ? sourcePath
      : null);

  return {
    filePath: effectivePath,
    targetPath: effectiveTarget,
    displayPath: formatWorkspaceRelativePath(effectiveTarget, cwd),
    workspaceRelativePath: effectiveRelative,
    basename: fileBasename(effectivePath),
    ...lines,
    workspaceLookupPath: effectiveLookup,
  };
}
