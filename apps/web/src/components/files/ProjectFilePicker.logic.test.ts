import { assert, describe, it } from "vite-plus/test";

import { getProjectFilePickerMatches, parseProjectFileQuery } from "./ProjectFilePicker.logic";

function pathsForQuery(entries: Parameters<typeof getProjectFilePickerMatches>[0], query: string) {
  return getProjectFilePickerMatches(entries, query).map(({ name, path }) => ({ name, path }));
}

it("splits only a trailing source position from a quick-open search", () => {
  const path = "C:\\work (old)\\#tools\\demo.ts";
  for (const suffix of [":42:7", "#L42C7", "(42,7)", ":42, 7:", "#42:7", ":42:7-58:4"]) {
    assert.deepEqual(parseProjectFileQuery(path + suffix), {
      path,
      position: { line: 42, column: 7 },
    });
  }
  for (const suffix of [":42", ":42:", ":42-60", "#L42-L60"]) {
    assert.deepEqual(parseProjectFileQuery(path + suffix), {
      path,
      position: { line: 42, column: 1 },
    });
  }
  assert.deepEqual(parseProjectFileQuery(":42:7"), { path: "", position: { line: 42, column: 7 } });
  assert.deepEqual(parseProjectFileQuery(path), { path, position: undefined });
});

describe("getProjectFilePickerMatches", () => {
  it("matches ordered characters while allowing skipped characters", () => {
    const fuzzyEntries = [
      { kind: "file", path: "src/TestFlags.tsx" },
      { kind: "file", path: "src/SubtestFlow.tsx" },
      { kind: "file", path: "src/useSubtestFlags.ts" },
      {
        kind: "file",
        path: "src/useSubtestFlags/useTabActivity.ts",
      },
    ] as const;

    assert.deepEqual(
      pathsForQuery(fuzzyEntries, "testf").map(({ name }) => name),
      ["TestFlags.tsx", "SubtestFlow.tsx", "useSubtestFlags.ts", "useTabActivity.ts"],
    );
    assert.deepEqual(getProjectFilePickerMatches(fuzzyEntries, "tsfl")[0], {
      name: "TestFlags.tsx",
      nameMatchIndices: [0, 2, 4, 5],
      path: "src/TestFlags.tsx",
      pathMatchIndices: [4, 6, 8, 9],
    });
  });
});
