import { expect, it } from "vite-plus/test";
import { parsePatch } from "diff";
import {
  absoluteDiffPath,
  attributedTurn,
  createRestartCardsProjector,
  createTurnEditsProjector,
  netFilePatch,
  indexTurnEdits,
  extraTurnFiles,
  turnLineChanges,
} from "./turnFiles";
import * as DateTime from "effect/DateTime";
import { CheckpointRef, MessageId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { getRenderablePatch, resolveFileDiffPath } from "./diffRendering";

it("excludes zero-line files without losing changes beyond a checkpoint prefix", () => {
  const image = { path: "image.png", kind: "modified", additions: 0, deletions: 0 };
  const text = { ...image, path: "main.ts", deletions: 2 };
  const mixed = turnLineChanges({ files: [image, text] });
  expect(mixed.rootFiles).toEqual([text]);
  expect(mixed.totals).toEqual({ count: 1, additions: 0, deletions: 2 });
  const prefix = { files: [image], filesTotal: { count: 3, additions: 0, deletions: 0 } };
  expect(turnLineChanges(prefix).totals.count).toBe(0);
  expect(
    turnLineChanges({ ...prefix, filesTotal: { ...prefix.filesTotal, additions: 5 } }).totals.count,
  ).toBe(2);
});

it("retains distinct absolute file identities when displaying a merged edit", () => {
  const path = "/home/me/.agents/AGENTS.md";
  const patch = (old: string, next: string) =>
    parsePatch(`--- a/AGENTS.md\n+++ b/AGENTS.md\n@@ -80 +80 @@\n-${old}\n+${next}\n`)[0]!;
  const result = netFilePatch(path, [patch("start", "middle"), patch("middle", "end")]);
  expect(result).toMatchObject({ additions: 1, deletions: 1 });
  expect(result?.patch).not.toContain("middle");
  expect(result?.patch).toContain("-start\n+end");
  const view = getRenderablePatch(result?.patch);
  expect(view?.kind === "files" && view.files.length).toBe(1);
  expect(view?.kind === "files" && resolveFileDiffPath(view.files[0]!)).toBe(path);
  expect(netFilePatch(path, [patch("start", "middle"), patch("middle", "start")])?.patch).toBe("");
  expect(netFilePatch(path, [patch("start", "middle"), patch("unknown", "end")])).toBeNull();
  expect(absoluteDiffPath("../.agents/AGENTS.md", "/home/me/project")).toBe(path);
  expect(absoluteDiffPath("ssh://lab/etc/example", "/home/me")).toBe("ssh://lab/etc/example");
  expect(absoluteDiffPath("src/main.ts", "C:\\repo")).toBe("C:\\repo\\src\\main.ts");
});

it("binds successful SSH writes to their own observed folder, never to a read or a different host", () => {
  const runId = RunId.make("run");
  const command = (host: string, script: string, reportedDirectory?: string, exitCode = 0) =>
    ({
      sourceThreadId: ThreadId.make("thread"),
      sourceItemId: TurnItemId.make(script),
      item: {
        type: "command_execution",
        status: "completed",
        threadId: ThreadId.make("thread"),
        runId,
        updatedAt: DateTime.makeUnsafe(0),
        exitCode,
        reportedDirectory,
        input:
          '/bin/zsh -lc "ssh -o BatchMode=yes ' +
          host +
          " 'bash -s' <<'EOF'\nset -e\ncd ~/repo\n" +
          script +
          '\nEOF"',
      },
    }) as unknown as Parameters<typeof indexTurnEdits>[0][number];
  const write = "p=Path('main.cpp')\np.write_text(s)";
  const files = extraTurnFiles(
    indexTurnEdits(
      [
        command("lab", "pwd; git status", "/home/dev/repo"),
        command("lab", "git diff user.ts"),
        command("lab", write),
        command("lab", "cat >main.cpp <<'EOF'"),
        command("other", write),
        command("lab", "cat >fail.cpp <<'EOF'", undefined, 1),
      ],
      "/Users/me/project",
    ).get(runId),
    undefined,
  );
  expect([...files.keys()]).toEqual(["ssh://lab/home/dev/repo/main.cpp"]);
  expect(files.values().next().value).toHaveLength(2);
});

it("attributes only written files and prefers a run patch over concurrent changes to the same file", () => {
  const runId = RunId.make("run");
  const file = { path: "owned.ts", kind: "modified", additions: 80, deletions: 5 };
  const checkpoint = {
    runId,
    checkpointTurnCount: 2,
    checkpointRef: CheckpointRef.make("refs/t3/2"),
    completedAt: "2026-01-01T00:00:00Z",
    assistantMessageId: null,
    status: "ready" as const,
    files: [file, { ...file, path: "other.ts" }],
    filesTotal: { count: 67, additions: 200, deletions: 15 },
  };
  const target = {
    threadId: ThreadId.make("thread"),
    itemId: TurnItemId.make("edit"),
    revision: "1",
  };
  const edits = [{ target, paths: ["/repo/owned.ts"] }];
  const empty = attributedTurn(checkpoint, undefined, "/repo", new Map());
  expect(turnLineChanges(empty).totals).toEqual({ count: 0, additions: 0, deletions: 0 });
  expect(attributedTurn(checkpoint, edits, "/repo", new Map()).files).toEqual([file]);
  const attributed = attributedTurn(
    checkpoint,
    edits,
    "/repo",
    new Map([["/repo/owned.ts", true]]),
  );
  expect(attributed.files).toEqual([]);
  expect([...extraTurnFiles(edits, attributed, "/repo").keys()]).toEqual(["/repo/owned.ts"]);
});

it("keeps turnEdits and restartCards references stable across unrelated items and read-only commands", () => {
  const projectEdits = createTurnEditsProjector();
  const projectRestartCards = createRestartCardsProjector();
  const run1 = RunId.make("run-1");
  const run2 = RunId.make("run-2");
  const run3 = RunId.make("run-3");
  type Item = Parameters<typeof indexTurnEdits>[0][number];
  const makeItem = (id: string, item: Record<string, unknown>) =>
    ({
      sourceThreadId: ThreadId.make("thread"),
      sourceItemId: TurnItemId.make(id),
      item: {
        threadId: ThreadId.make("thread"),
        updatedAt: DateTime.makeUnsafe(0),
        ...item,
      },
    }) as unknown as Item;

  const edit1 = makeItem("e1", {
    type: "file_change",
    status: "completed",
    runId: run1,
    fileName: "src/a.ts",
    additions: 3,
    deletions: 1,
  });
  const reasoning = makeItem("r1", {
    type: "reasoning",
    status: "in_progress",
    runId: run2,
    text: "thinking...",
  });
  const readCmd = makeItem("c1", {
    type: "command_execution",
    status: "completed",
    runId: run2,
    exitCode: 0,
    input: "git status",
  });
  const sshFolder = makeItem("c2", {
    type: "command_execution",
    status: "completed",
    runId: run2,
    exitCode: 0,
    reportedDirectory: "/home/dev/repo",
    input: "/bin/zsh -lc \"ssh lab 'bash -s' <<'EOF'\nset -e\ncd ~/repo\npwd\nEOF\"",
  });
  const sshWrite = makeItem("c3", {
    type: "command_execution",
    status: "completed",
    runId: run2,
    exitCode: 0,
    input: "/bin/zsh -lc \"ssh lab 'bash -s' <<'EOF'\nset -e\ncd ~/repo\ncat >out.txt <<'X'\nEOF\"",
  });

  const first = projectEdits([edit1], "/repo");
  const afterReasoning = projectEdits([edit1, reasoning], "/repo");
  const afterReadCmd = projectEdits([edit1, reasoning, readCmd], "/repo");
  const afterSshPwd = projectEdits([edit1, reasoning, readCmd, sshFolder], "/repo");
  expect(afterReasoning).toBe(first);
  expect(afterReadCmd).toBe(first);
  expect(afterSshPwd).toBe(first);

  const afterSshWrite = projectEdits([edit1, reasoning, readCmd, sshFolder, sshWrite], "/repo");
  expect(afterSshWrite).not.toBe(first);
  // Prior run edits keep their array identity while the new run resolves SSH folder incrementally.
  expect(afterSshWrite.get(run1)).toBe(first.get(run1));
  expect(afterSshWrite).toEqual(
    indexTurnEdits([edit1, reasoning, readCmd, sshFolder, sshWrite], "/repo"),
  );

  // Prefix rollback falls back cleanly to a full rebuild matching indexTurnEdits.
  const rolledBack = projectEdits([edit1], "/repo");
  expect(rolledBack).toEqual(indexTurnEdits([edit1], "/repo"));

  const summaries = [
    {
      runId: run1,
      checkpointTurnCount: 1,
      checkpointRef: CheckpointRef.make("refs/t3/1"),
      completedAt: "2026-01-01T00:00:00Z",
      assistantMessageId: MessageId.make("m1"),
      status: "ready" as const,
      files: [{ path: "src/a.ts", kind: "modified", additions: 3, deletions: 1 }],
    },
    {
      runId: run2,
      checkpointTurnCount: 2,
      checkpointRef: CheckpointRef.make("refs/t3/2"),
      completedAt: "2026-01-01T00:01:00Z",
      assistantMessageId: MessageId.make("m2"),
      status: "ready" as const,
      files: [],
    },
  ];
  const baseRuns = [
    { id: run1, ordinal: 1, status: "interrupted" },
    { id: run2, ordinal: 2, restartContinuationOfRunId: run1, status: "completed" },
  ];
  const cards1 = projectRestartCards(baseRuns, summaries, rolledBack);
  const cards2 = projectRestartCards(
    [...baseRuns, { id: run3, ordinal: 3, status: "running" }],
    summaries,
    rolledBack,
  );
  expect(cards1?.get(run2)).toBe(summaries[0]);
  expect(cards2).toBe(cards1);
});
