import {
  turnChanges,
  type TurnChangesSource,
} from "@t3tools/client-runtime/state/thread-repositories";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { sshCommandHost } from "@t3tools/client-runtime/work-log/command-label";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import type { OrchestrationV2TurnItem, RunId } from "@t3tools/contracts";
import { resolveMarkdownLinkPath, resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import {
  FILE_HEADERS_ONLY,
  formatPatch,
  parsePatch,
  structuredPatch,
  type StructuredPatch,
} from "diff";
import type { ToolCallDiffTarget } from "../diffPanelStore";
import type { TurnDiffSummary } from "../types";
import { toolCallDiff } from "./toolCallDiff";

export function absoluteDiffPath(path: string, root?: string) {
  if (!root || path.startsWith("ssh://")) return path;
  const resolved =
    path.startsWith("~/") || path.startsWith("~\\")
      ? resolvePathLinkTarget(path, root)
      : resolveMarkdownLinkPath(path, root);
  return isWindowsAbsolutePath(resolved) ? resolved.replaceAll("/", "\\") : resolved;
}

export function shortDiffPath(path: string, cwd?: string) {
  if (!cwd || path.startsWith("ssh://")) return path;
  const home = resolvePathLinkTarget("~/", cwd);
  return home !== "~/" && path.startsWith(home) ? "~/" + path.slice(home.length) : path;
}

export interface TurnEdit {
  target: ToolCallDiffTarget;
  paths: string[];
  pathOnly?: boolean;
  aggregate?: boolean;
  stats?: { additions: number; deletions: number };
}

// Only literal targets in a successful, fail-fast SSH script. Never evaluate its
// contents, infer a remote home from the Mac, or use files mentioned in stdout.
function remoteWrites(
  item: Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
  folders: Map<string, string>,
) {
  const script = item.input;
  if (item.exitCode !== 0 || !script.includes("ssh ") || !/\nset -e\w*\n/.test(script)) return [];
  const host = sshCommandHost(
    script
      .split("\n", 1)[0]!
      .replace(/^.*?\bssh /, "ssh ")
      .split("<<")[0]!,
  );
  if (!host) return [];
  const cd = /^cd ((?:~)?\/[\w./-]+)\s*$/m.exec(script);
  if (!cd || cd[1]!.split("/").includes("..")) return [];
  const folder = cd[1]!;
  const key = JSON.stringify([item.threadId, host, folder]);
  const reported = item.reportedDirectory;
  if (reported && reported.endsWith(folder.replace(/^~/, "")) && !reported.includes("..")) {
    folders.set(key, reported);
  }
  const root = folder.startsWith("/") ? folder : folders.get(key);
  if (!root) return [];
  const body = script.slice(cd.index + cd[0].length).split(/(?:^|[;\n])\s*(?:cd|pushd|popd)\s/)[0]!;
  const targets = new Set<string>();
  const variables = new Map<string, string>();
  const writers = new Set<string>();
  for (const line of body.split("\n")) {
    const redirect = /^cat\s+>\s*([^\s'"<>]+)\s*<</.exec(line);
    if (redirect) targets.add(redirect[1]!);
    const assignment = /^(\w+)\s*=\s*(?:Path\()?['"]([^'"]+)['"]/.exec(line);
    if (assignment) variables.set(assignment[1]!, assignment[2]!);
    const write = /^(?:(\w+)\.write_(?:text|bytes)\(|open\((\w+),\s*['"]wb?['"]\)\.write\()/.exec(
      line,
    );
    const target = write && variables.get(write[1] ?? write[2]!);
    if (target) targets.add(target);
    const helper = /^def (\w+)\((\w+),/.exec(line);
    if (helper && body.includes("Path(" + helper[2] + ")") && body.includes(".write_text("))
      writers.add(helper[1]!);
    const call = /^(\w+)\(['"]([^'"]+)['"],/.exec(line);
    if (call && writers.has(call[1]!)) targets.add(call[2]!);
    if (targets.size >= 128) break;
  }
  return [...targets]
    .filter((name) => /^[\w.-][\w./-]*$/.test(name) && !name.split("/").includes(".."))
    .map((name) => "ssh://" + host + root + "/" + name);
}

export function indexTurnEdits(items: readonly ThreadStructureVisibleTurnItem[], cwd?: string) {
  const runs = new Map<RunId, TurnEdit[]>();
  const folders = new Map<string, string>();
  for (const { item, sourceThreadId, sourceItemId } of items) {
    if (
      (item.type !== "file_change" && item.type !== "command_execution") ||
      item.status !== "completed" ||
      !item.runId
    )
      continue;
    const paths =
      item.type === "command_execution"
        ? (item.writtenPatchPaths ?? remoteWrites(item, folders))
        : item.changes?.length
          ? item.changes.map((change) => change.path)
          : [item.fileName];
    if (!paths?.length) continue;
    const edits = runs.get(item.runId) ?? [];
    const target = {
      threadId: sourceThreadId,
      itemId: sourceItemId,
      revision: turnItemDetailRevision(item),
    };
    edits.push({
      target,
      ...(item.type === "command_execution" && !item.writtenPatchPaths ? { pathOnly: true } : {}),
      paths: paths.map((path) => absoluteDiffPath(path, cwd)),
      ...(item.type === "file_change" &&
      paths.length === 1 &&
      item.additions !== undefined &&
      item.deletions !== undefined
        ? { stats: { additions: item.additions, deletions: item.deletions } }
        : {}),
    });
    if (item.type === "file_change" && item.turnDiffPaths?.length) {
      edits.push({
        target,
        paths: item.turnDiffPaths.map((path) => absoluteDiffPath(path, cwd)),
        aggregate: true,
      });
    }
    runs.set(item.runId, edits);
  }
  return runs;
}

// Linked repositories are snapshotted even for unrelated turns in the parent
// folder. Only credit their files when this run recorded a write to that path.
export function attributedTurn(
  summary: TurnDiffSummary,
  edits: readonly TurnEdit[] | undefined,
): TurnDiffSummary {
  if (!summary.repositories?.length) return summary;
  const written = new Set(edits?.flatMap((edit) => edit.paths));
  const { repositories, ...root } = summary;
  const matched = repositories.flatMap((repo) => {
    if (repo.relativePath === "" || repo.relativePath === ".") return [repo];
    const files = repo.files.filter((file) => written.has(absoluteDiffPath(file.path, repo.cwd)));
    if (!files.length) return [];
    const { filesTotal: _allFiles, ...scope } = repo;
    return [{ ...scope, files }];
  });
  return matched.length ? { ...root, repositories: matched } : root;
}

export function hasLineChanges(stats: { additions: number; deletions: number }) {
  return stats.additions !== 0 || stats.deletions !== 0;
}

// Keep the full checkpoint for edit deduplication. Only the displayed list is filtered.
function withLineChanges<T extends TurnChangesSource>(list: T): T {
  const files = list.files.filter(hasLineChanges);
  const total = list.filesTotal;
  if (!total) return { ...list, files };
  // A truncated checkpoint only identifies the zero-line files in its visible prefix.
  const count = hasLineChanges(total) ? total.count - (list.files.length - files.length) : 0;
  return { ...list, files, filesTotal: { ...total, count } };
}

export function turnLineChanges(turn: TurnChangesSource) {
  const root = withLineChanges(turn);
  const repositories = turn.repositories
    ?.map(withLineChanges)
    .filter((repo) => (repo.filesTotal?.count ?? repo.files.length) > 0);
  return turnChanges({ ...root, repositories });
}

export function extraTurnFiles(
  edits: readonly TurnEdit[] | undefined,
  summary: TurnDiffSummary | undefined,
  root?: string,
) {
  const extra = new Map<string, TurnEdit[]>();
  if (!edits?.length) return extra;
  const covered = new Set(summary?.files.map((file) => absoluteDiffPath(file.path, root)));
  for (const repo of summary?.repositories ?? []) {
    for (const file of repo.files) covered.add(absoluteDiffPath(file.path, repo.cwd));
  }
  for (const edit of edits) {
    for (const path of new Set(edit.paths)) {
      if (covered.has(path)) continue;
      const history = extra.get(path);
      if (history && !edit.aggregate) history.push(edit);
      else extra.set(path, [edit]);
    }
  }
  return extra;
}

type FileChange = Extract<OrchestrationV2TurnItem, { type: "file_change" | "command_execution" }>;

export function recordedPatches(item: FileChange, cwd?: string, aggregate = false) {
  const { patch, truncated } =
    item.type === "command_execution"
      ? { patch: item.output, truncated: item.output?.endsWith("… output truncated for transport") }
      : aggregate
        ? { patch: item.turnDiffStr, truncated: false }
        : toolCallDiff(item);
  if (!patch || truncated) return [];
  try {
    const files = parsePatch(patch);
    return files
      .filter((file) => file.hunks.length > 0)
      .map((file) => {
        const raw = file.newFileName === "/dev/null" ? file.oldFileName : file.newFileName;
        const name = raw?.replace(/^[ab]\//, "");
        const path =
          item.type === "command_execution"
            ? name && item.input.includes("Path.home()") && item.input.includes("~/" + name)
              ? "~/" + name
              : name
            : aggregate
              ? name
              : item.changes?.length === 1 && files.length === 1
                ? item.changes[0]!.path
                : !item.changes?.length && files.length === 1
                  ? item.fileName
                  : name;
        return { path: path ? absoluteDiffPath(path, cwd) : null, file };
      });
  } catch {
    return [];
  }
}

// Reconstruct only lines observed in consecutive hunks. Unknown lines keep their
// identity on both sides and must never appear in exported context.
function combinePatches(patches: StructuredPatch[]) {
  if (patches.length === 1) return patches[0];
  type Line = { text?: string };
  const before: Line[] = [];
  const current: Line[] = [];
  let budget = 2_000_000;
  for (const patch of patches) {
    for (const hunk of patch.hunks) {
      const start = hunk.newStart - 1;
      const end = start + hunk.oldLines;
      budget -= Math.max(current.length, end) + hunk.lines.length;
      if (start < 0 || end > 100_000 || hunk.lines.length > 20_000 || budget < 0) return;
      while (current.length < end) {
        const line: Line = {};
        before.push(line);
        current.push(line);
      }
      let i = start;
      const next: Line[] = [];
      for (const raw of hunk.lines) {
        if (raw[0] === "\\") return;
        const text = raw.slice(1);
        if (raw[0] === "+") next.push({ text });
        else {
          const line = current[i++];
          if (!line || (line.text !== undefined && line.text !== text)) return;
          line.text = text;
          if (raw[0] === " ") next.push(line);
        }
      }
      if (i !== end || next.length !== hunk.newLines) return;
      current.splice(start, hunk.oldLines, ...next);
    }
  }
  const ids = new Map(before.map((line, i) => [line, i]));
  const render = (lines: Line[]) =>
    lines.map((line) => (line.text ?? "\0" + ids.get(line)) + "\n").join("");
  const net = structuredPatch(
    "before",
    "after",
    render(before),
    render(current),
    undefined,
    undefined,
    { context: 0, maxEditLength: 2000 },
  );
  if (net?.hunks.some((h) => h.lines.some((line) => line.includes("\0")))) return;
  return net;
}

export function netFilePatch(path: string, patches: StructuredPatch[]) {
  const net = combinePatches(patches);
  if (!net) return null;
  let additions = 0,
    deletions = 0;
  for (const hunk of net.hunks)
    for (const line of hunk.lines) {
      if (line.startsWith("+")) additions++;
      if (line.startsWith("-")) deletions++;
    }
  return {
    additions,
    deletions,
    patch: net.hunks.length
      ? formatPatch(
          {
            isGit: true,
            hunks: net.hunks,
            oldHeader: "",
            newHeader: "",
            oldFileName: "a/" + path,
            newFileName: "b/" + path,
          },
          FILE_HEADERS_ONLY,
        )
      : "",
  };
}
