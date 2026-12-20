import { sshCommandHost } from "@t3tools/client-runtime/work-log/command-label";
import { isLocalEditorFileUrl } from "@t3tools/contracts";
import { fileBasename, isAbsolutePath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import {
  inlineCodeFilePathCandidate,
  isRelativeFilePath,
  normalizeMarkdownLinkDestination,
  parseMarkdownFileLink,
  resolveMarkdownFileLink,
} from "@t3tools/shared/markdownLinks";
import { expandHomePath, parseFileUrlHref, splitFilePathPosition } from "@t3tools/shared/fileLinks";

import { formatWorkspaceRelativePath } from "./filePathDisplay";
import { isTerminalLinkActivation } from "./terminal-links";

export interface MarkdownFileLinkMeta {
  sshHost?: string;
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
function memoizeFileLink(resolve: typeof resolveInlineCodeFileLinkMetaUncached) {
  const cache = new Map<string, MarkdownFileLinkMeta | null>();
  let keyChars = 0;
  return (
    text: string | undefined,
    cwd?: string,
    baseDir: string | undefined = cwd,
    homeDirectory?: string,
  ): MarkdownFileLinkMeta | null => {
    if (text === undefined) return null;
    const length =
      text.length + (cwd?.length ?? 0) + (baseDir?.length ?? 0) + (homeDirectory?.length ?? 0);
    if (length > 4_096) return resolve(text, cwd, baseDir, homeDirectory);
    const key = [cwd, baseDir, homeDirectory, text].join("\0");
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    if (cache.size >= 4_000 || keyChars + key.length > 500_000) {
      cache.clear();
      keyChars = 0;
    }
    // A short slice of a reply can keep the whole reply alive in V8. Resolve
    // from the joined key so cached paths share only its bounded storage.
    const meta = resolve(key.slice(key.length - text.length), cwd, baseDir, homeDirectory);
    cache.set(key, meta);
    keyChars += key.length;
    return meta;
  };
}

export const resolveInlineCodeFileLinkMeta = memoizeFileLink(resolveInlineCodeFileLinkMetaUncached);
export const resolveMarkdownFileLinkMeta = memoizeFileLink(resolveMarkdownFileLinkMetaUncached);

// Only use literal public GitHub file URLs in command inputs. Never forward a query,
// credentials, shell substitutions or text from command output to the browser.
const GITHUB_FILE_URL =
  /(?:^|[\s"'])(?:https:\/\/raw\.githubusercontent\.com\/([\w.-]+\/[\w.-]+)\/|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/blob\/)([\w.-]+)\/([\w./-]+)(?:#L\d+(?:-L\d+)?)?(?=$|[\s"';|])/gu;

// Only literal file operands inside this environment's home. No shell expansion,
// remote commands, network shares or paths embedded in URLs.
const HOME_FILE_OPERAND =
  /(?:^|\s)(?:(~?\/[\p{L}\p{N}_.+@/-]+)|(["'])(\/[\p{L}\p{N}_.+@ /-]+)\2)(?=$|[\s;|&])/gu;

export type ReplyFileSource = { kind: "file"; path: string } | { kind: "github"; url: string };

interface ReplySource {
  readonly sourceThreadId: string;
  readonly sourceItemId: string;
}

interface ReplyItem extends ReplySource {
  readonly item: {
    readonly runId?: string | null;
    readonly type: string;
    readonly status: string;
    readonly input?: unknown;
    readonly exitCode?: number | undefined;
  };
}

/** Carry a named server across paragraphs only when this turn confirms the same single host. */
export function replySshHomeHost(text: string, items: readonly ReplyItem[], reply: ReplyItem) {
  const lastPath = text.lastIndexOf("~/");
  if (!reply.item.runId || lastPath < 0) return null;
  const context = text.slice(0, lastPath);
  if (/本地|本机|\blocal(?:ly)?\b|\bmac\b|\/Users\/|ssh:\/\//iu.test(context)) return null;
  const opening =
    /^\s*(?:目前|已在|在|当前)?\s*[`*]*([\w][\w.-]{0,254})[`*]*\s*(?:服务器|上|server\b)/iu.exec(
      context,
    );
  if (!opening || /服务器|\bserver\b|\b\d+\s*上/iu.test(context.slice(opening[0].length)))
    return null;
  const end = items.findIndex(
    (row) => row.sourceThreadId === reply.sourceThreadId && row.sourceItemId === reply.sourceItemId,
  );
  let host: string | null = null;
  for (let i = end - 1; i >= 0; i--) {
    const row = items[i]!;
    const item = row.item;
    if (
      row.sourceThreadId !== reply.sourceThreadId ||
      item.runId !== reply.item.runId ||
      item.type !== "command_execution" ||
      item.status !== "completed" ||
      item.exitCode !== 0 ||
      typeof item.input !== "string" ||
      !item.input.includes("ssh")
    )
      continue;
    const alias = sshCommandHost(item.input);
    if (alias !== opening[1] || /\bssh\s[\s\S]*\bssh\s/u.test(item.input)) return null;
    host = alias;
  }
  return host;
}

/** Resolve a shortened code citation using only commands above that reply, including earlier turns. */
export function replyFileSource(
  items: readonly ReplyItem[],
  reply: ReplySource,
  path: string,
  homeDirectory?: string,
): ReplyFileSource | null {
  if (!path.includes("/") || path.split("/").some((part) => !part || part === "." || part === ".."))
    return null;
  const end = items.findIndex(
    (row) => row.sourceThreadId === reply.sourceThreadId && row.sourceItemId === reply.sourceItemId,
  );
  let source: ReplyFileSource | null = null;
  for (let i = end - 1; i >= 0; i--) {
    const row = items[i]!;
    const { item } = row;
    if (
      row.sourceThreadId !== reply.sourceThreadId ||
      item.type !== "command_execution" ||
      item.status !== "completed" ||
      (item.exitCode ?? 0) !== 0 ||
      typeof item.input !== "string" ||
      !item.input.includes(path)
    )
      continue;
    if (homeDirectory?.startsWith("/") && !/\b(?:ssh|scp|sftp|rsync)\b/u.test(item.input)) {
      for (const [, bare, , quoted] of item.input.matchAll(HOME_FILE_OPERAND)) {
        const file = bare?.startsWith("~/")
          ? expandHomePath(bare, homeDirectory, homeDirectory)
          : (quoted ?? bare);
        if (
          !file?.startsWith(homeDirectory + "/") ||
          !file.endsWith("/" + path) ||
          file
            .slice(1)
            .split("/")
            .some((part) => !part || part === "." || part === "..")
        )
          continue;
        if (source && (source.kind !== "file" || source.path !== file)) return null;
        source = { kind: "file", path: file };
      }
    }
    for (const [, rawRepo, blobRepo, ref, file] of item.input.matchAll(GITHUB_FILE_URL)) {
      if (!file || (file !== path && !file.endsWith("/" + path))) continue;
      const target = (rawRepo ?? blobRepo) + "/blob/" + ref + "/" + file;
      if (target.split("/").some((part) => !part || part === "." || part === "..")) continue;
      const url = "https://github.com/" + target;
      if (source && (source.kind !== "github" || source.url !== url)) return null;
      source = { kind: "github", url };
    }
  }
  return source;
}

// Short paths in a macOS bundle can start at either the app or its Contents folder.
// An embedded plug-in can have its own Contents/MacOS with an identically named file.
export function replyAppBundleRoot(links: Iterable<MarkdownFileLinkMeta>): string | null {
  let root: string | null = null;
  for (const link of links) {
    if (link.sshHost || link.workspaceLookupPath !== null || !link.filePath.startsWith("/"))
      continue;
    const index = link.filePath.indexOf(".app/Contents/");
    if (index < 0 || link.filePath.startsWith("//") || link.filePath.includes("/../")) continue;
    const app = link.filePath.slice(0, index + 4);
    if (root && root !== app) return null;
    root = app;
  }
  return root;
}

export function resolveReplyBundleLink(
  source: string,
  meta: MarkdownFileLinkMeta,
  root: string,
  cwd: string | undefined,
): MarkdownFileLinkMeta {
  const path = meta.workspaceLookupPath;
  if (!path || path.split("/").some((part) => !part || part === ".." || part === ".")) return meta;
  const base = path.startsWith("Contents/")
    ? root
    : /^(?:PlugIns|MacOS|Resources|Frameworks|SharedSupport|XPCServices|Helpers)\//u.test(path)
      ? root + "/Contents"
      : null;
  return base ? (resolveMarkdownFileLinkMeta(source, cwd, base) ?? meta) : meta;
}

function resolveInlineCodeFileLinkMetaUncached(
  codeText: string,
  cwd: string | undefined,
  baseDir: string | undefined,
  homeDirectory: string | undefined,
): MarkdownFileLinkMeta | null {
  const candidate = inlineCodeFilePathCandidate(codeText);
  if (candidate === null) return null;

  return resolveMarkdownFileLinkMetaUncached(
    candidate,
    cwd,
    inlineCodePathNamesFromWorkspaceRoot(candidate, cwd, baseDir) ? cwd : baseDir,
    homeDirectory,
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

// URL normalizes a numeric SSH alias such as "30" into an IPv4 address.
export function parseSshFileHref(href: string): MarkdownFileLinkMeta | null {
  if (!href.startsWith("ssh://")) return null;
  const match =
    /^ssh:\/\/([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,254})(\/[^?#]+)(#[Ll]\d+(?:[Cc]\d+|-[Ll]?\d+)?)?$/u.exec(
      href,
    );
  if (!match) return null;
  try {
    const { path: absolute, ...lines } = splitFilePathPosition(
      decodeURIComponent(match[2]!),
      match[3],
    );
    const path = absolute.startsWith("/~/") ? absolute.slice(1) : absolute;
    if (path.startsWith("//") || /[\\\x00-\x1f\x7f]/u.test(path) || path.split("/").includes(".."))
      return null;
    return {
      sshHost: match[1]!,
      filePath: path,
      targetPath: href,
      displayPath: path,
      basename: fileBasename(path),
      workspaceLookupPath: null,
      workspaceRelativePath: null,
      ...lines,
    };
  } catch {
    return null;
  }
}

export function sshFileCandidate(path: string, cwd: string | undefined) {
  if (!cwd?.startsWith("/Users/")) return null;
  if (/^\/opt\/(?!homebrew\/|local\/)/u.test(path)) return { localPath: path };
  if (!/^\/(?:home\/[^/]+|root|srv|mnt|data|workspace|etc\/systemd)\//u.test(path)) return null;
  const root = cwd.replace(/\/+$/u, "");
  const marker = "/" + fileBasename(root) + "/";
  const index = path.indexOf(marker);
  const relative = index === -1 ? "" : path.slice(index + marker.length);
  return {
    localPath:
      relative && !relative.split("/").some((part) => part === ".." || !part)
        ? root + "/" + relative
        : null,
  };
}

function resolveMarkdownFileLinkMetaUncached(
  href: string,
  cwd: string | undefined,
  baseDir: string | undefined,
  homeDirectory: string | undefined,
): MarkdownFileLinkMeta | null {
  if (href.startsWith("ssh://")) return parseSshFileHref(href);
  const resolved = resolveMarkdownFileLink(href, cwd, baseDir, homeDirectory);
  if (!resolved) return null;
  const {
    sourcePath,
    targetPath,
    position: { path, ...lines },
  } = resolved;
  return {
    filePath: path,
    targetPath,
    displayPath: formatWorkspaceRelativePath(targetPath, cwd),
    workspaceRelativePath: workspaceRelativeFilePath(path, cwd),
    basename: fileBasename(path),
    ...lines,
    workspaceLookupPath:
      !isAbsolutePath(sourcePath) &&
      baseDir !== undefined &&
      workspaceRelativeFilePath(baseDir, cwd) === "."
        ? sourcePath
        : null,
  };
}
