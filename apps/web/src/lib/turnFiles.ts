import {
  turnChanges,
  type TurnChangesSource,
} from "@t3tools/client-runtime/state/thread-repositories";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { commandDisplayText, sshCommandHost } from "@t3tools/client-runtime/work-log/command-label";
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
  checkpointOnly?: boolean;
  aggregate?: boolean;
  stats?: { additions: number; deletions: number };
}

export type RestartRun = {
  readonly id: RunId;
  readonly ordinal: number;
  readonly restartContinuationOfRunId?: RunId | null | undefined;
  readonly status?: string;
};

// Only move the card. Its checkpoint range, edit lookup and reveal target stay on the writer.
export function restartCardSources(
  runs: readonly RestartRun[],
  summaries: readonly TurnDiffSummary[],
  edits: ReadonlyMap<RunId, readonly TurnEdit[]> | undefined,
) {
  if (!edits?.size || !runs.some((run) => run.restartContinuationOfRunId)) return;
  const byId = new Map(runs.map((run) => [run.id, run]));
  const checkpoints = new Map(summaries.map((summary) => [summary.runId, summary]));
  const cards = new Map<RunId, TurnDiffSummary | null>();
  for (const run of runs) {
    if (
      run.status !== "completed" ||
      !run.restartContinuationOfRunId ||
      edits.get(run.id)?.length ||
      !checkpoints.get(run.id)?.assistantMessageId
    )
      continue;
    let current = run;
    const intermediates: RunId[] = [];
    while (current.restartContinuationOfRunId) {
      const previous = byId.get(current.restartContinuationOfRunId);
      if (
        !previous ||
        previous.ordinal + 1 !== current.ordinal ||
        previous.status === "rolled_back"
      )
        break;
      if (edits.get(previous.id)?.length) {
        const source = checkpoints.get(previous.id);
        if (source) {
          cards.set(previous.id, null);
          for (const id of intermediates) cards.set(id, null);
          cards.set(run.id, source);
        }
        break;
      }
      intermediates.push(previous.id);
      current = previous;
    }
  }
  return cards;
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

// Only accept a literal destination from a successful copy. Source paths and
// arbitrary command arguments are not evidence that the run wrote a file.
function localWriteTargets(input: string) {
  if (!input.includes("cp ") && !input.includes(".write_")) return [];
  const command = commandDisplayText(input);
  const match =
    /^(?:\/bin\/)?cp\s+(?:-[a-zA-Z]+\s+)*[^\s;&|"'$<>]+\s+(\/[^\s;&|"'$<>]+)(?=\s*(?:&&|$))/.exec(
      command.trim(),
    );
  return match?.[1] ? [match[1]] : pythonWriteTargets(command);
}

// A script is evidence only for matching checkpoint paths. Never execute it or
// infer writes from filenames in output, comments, or embedded multiline text.
function pythonWriteTargets(input: string) {
  if (!input.includes(".write_") || !input.includes("Path(")) return [];
  const start =
    /(?:^|[;\n]|&&)\s*(?:\/[\w./-]+\/)?python(?:3(?:\.\d+)?)?\s+-\s*<<\s*['"]*(\w+)['"]*\r?\n/.exec(
      input,
    );
  if (!start || /\b(?:ssh|cd|pushd|popd)\s/.test(input.slice(0, start.index))) return [];
  const variables = new Map<string, string>();
  const paths = new Set<string>();
  let quote: string | undefined;
  for (const line of input.slice(start.index + start[0].length).split(/\r?\n/)) {
    if (line === start[1]) return [...paths];
    const inside = quote !== undefined;
    for (const match of line.matchAll(/'''|"""/g)) {
      if (!quote) quote = match[0];
      else if (quote === match[0]) quote = undefined;
    }
    if (inside || line.startsWith("#")) continue;
    const assignment = /^(\w+)\s*=(?!=)\s*/.exec(line);
    if (assignment) variables.delete(assignment[1]!);
    const literal = /^(?:(\w+)\s*=\s*)?Path\((['"])([^'"\\\r\n]+)\2\)/.exec(line);
    if (literal?.[1] && /^\s*(?:;|#|$)/.test(line.slice(literal[0].length))) {
      variables.set(literal[1], literal[3]!);
    }
    const write = /^(?:(\w+)|Path\((['"])([^'"\\\r\n]+)\2\))\.write_(?:text|bytes)\(/.exec(
      literal?.[1] ? line.slice(literal[0].length).replace(/^\s*;\s*/, "") : line,
    );
    const path = write?.[1] ? variables.get(write[1]) : write?.[3];
    if (path && !path.startsWith("~")) paths.add(path);
  }
  return [];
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
    const local =
      item.type === "command_execution" && item.exitCode === 0 && !item.writtenPatchPaths
        ? localWriteTargets(item.input)
        : [];
    const paths =
      item.type === "command_execution"
        ? (item.writtenPatchPaths ?? (local.length ? local : remoteWrites(item, folders)))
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
      ...(item.type === "command_execution" && !item.writtenPatchPaths
        ? local.length
          ? { checkpointOnly: true }
          : { pathOnly: true }
        : {}),
      paths: paths.map((path) => absoluteDiffPath(path, cwd)),
      ...(item.type === "file_change" &&
      paths.length === 1 &&
      item.additions !== undefined &&
      item.deletions !== undefined
        ? { stats: { additions: item.additions, deletions: item.deletions } }
        : {}),
    });
    if (item.type === "file_change" && item.turnDiffPaths?.length) {
      // A final provider diff may cover more than the edits reported by this run.
      const written = new Set(edits.flatMap((edit) => edit.paths));
      const paths = item.turnDiffPaths
        .map((path) => absoluteDiffPath(path, cwd))
        .filter((path) => written.has(path));
      if (paths.length) edits.push({ target, paths, aggregate: true });
    }
    runs.set(item.runId, edits);
  }
  return runs;
}

// Snapshots include other sessions and edits made between turns, even at the root.
export function attributedTurn(
  summary: TurnDiffSummary,
  edits: readonly TurnEdit[] | undefined,
  root: string | undefined,
  recorded: ReadonlyMap<string, unknown>,
): TurnDiffSummary {
  const written = new Set(edits?.flatMap((edit) => edit.paths));
  const include = (file: string, cwd?: string) => {
    const path = absoluteDiffPath(file, cwd);
    return written.has(path) && !recorded.has(path);
  };
  const { repositories, filesTotal: _total, ...scope } = summary;
  const files = summary.files.filter((file) => include(file.path, root));
  const matched = repositories?.flatMap((repo) => {
    const selected = repo.files.filter((file) => include(file.path, repo.cwd));
    if (!selected.length) return [];
    const { filesTotal: _allFiles, ...repository } = repo;
    return [{ ...repository, files: selected }];
  });
  return { ...scope, files, ...(matched?.length ? { repositories: matched } : {}) };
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
    if (edit.checkpointOnly) continue;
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
