import { describe, expect, it } from "vite-plus/test";

import { diffFileTreeAdditions, diffFileTreeModel } from "./diffFileTree.logic";

describe("diffFileTreeAdditions", () => {
  it("adds a new file's directories before the file", () => {
    const first = diffFileTreeModel(["README.md"]);
    const next = diffFileTreeModel(["README.md", "src/lib/a.ts"]);
    expect(diffFileTreeAdditions(first, next)).toEqual([
      { type: "add", path: "src/" },
      { type: "add", path: "src/lib/" },
      { type: "add", path: "src/lib/a.ts" },
    ]);
  });
});

describe("diffFileTreeModel", () => {
  it("keeps conflict-free paths as they are", () => {
    const paths = ["src/a.ts", "README.md"];
    expect(diffFileTreeModel(paths).paths).toBe(paths);
  });

  it("aliases a file that shares a directory's path away from names in other directories", () => {
    const model = diffFileTreeModel(["docs", "docs/a.md", "lib/DOCS\u200b"]);
    expect(model.paths[0]).toBe("docs\u200b\u200b");
    expect(model.selectionPath("docs\u200b\u200b")).toBe("docs");
  });
});
