import { describe, expect, it } from "vite-plus/test";

import { parseLineJump, resolveFileLineScrollTop, sourceCharacter } from "./fileLineReveal";

it("uses display columns for keyboard jumps and source offsets for links without splitting graphemes", () => {
  const text = "\t你e\u0301👩‍💻x";
  const jump = (query: string) => parseLineJump(query, 2, ["", text]);
  expect(jump("-1:3")).toEqual({ line: 2, character: 1 });
  expect(jump("2,5")).toEqual({ line: 2, character: 2 });
  expect(jump("2#6")).toEqual({ line: 2, character: 4 });
  expect(jump("2:-1")).toEqual({ line: 2, character: text.length - 1 });
  expect(jump("2:90")).toEqual({ line: 2, character: text.length });
  expect(jump("2:0")).toBeNull();
  expect(parseLineJump("2:1", 2)).toBeNull();
  expect(sourceCharacter(text, 2)).toBe(2);
  expect(sourceCharacter(text, 3)).toBe(2);
  expect(sourceCharacter(text, 7)).toBe(4);
});

describe("resolveFileLineScrollTop", () => {
  it("corrects a stale estimate from the rendered line geometry", () => {
    expect(
      resolveFileLineScrollTop({
        scrollTop: 830,
        scrollHeight: 2_000,
        viewportTop: 100,
        viewportHeight: 400,
        fileTop: 20,
        estimatedLine: { top: 1_000, height: 20 },
        renderedLine: { top: 620, height: 20 },
      }),
    ).toBe(1_255);
  });
});
