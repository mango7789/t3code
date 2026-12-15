import { expect, it } from "vite-plus/test";
import { parsePatch } from "diff";
import {
  absoluteDiffPath,
  netFilePatch,
  indexTurnEdits,
  extraTurnFiles,
  turnLineChanges,
} from "./turnFiles";
import * as DateTime from "effect/DateTime";
import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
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
