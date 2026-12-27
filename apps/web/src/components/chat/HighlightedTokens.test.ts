import { describe, expect, it, vi } from "vite-plus/test";

import { keyedLines, resolveCachedHighlightedLines } from "./HighlightedTokens";

function tokensOf(...contents: string[]) {
  let offset = 0;
  return contents.map((content) => {
    const token = { content, offset };
    offset += content.length;
    return token;
  });
}

describe("keyedLines", () => {
  it.each(["git status\ngit diff"])("renders the same text as the source: %j", (code) => {
    const lines = code.split(/\r?\n/u).map((line) => tokensOf(line));
    const rendered = keyedLines(code, lines)
      .map(({ tokens, ending }) => tokens.map((token) => token.content).join("") + ending)
      .join("");
    expect(rendered).toBe(code);
  });

  it("reuses cached tokenization for identical code, language, theme, and embedded spans", () => {
    const tokenize = vi.fn((text: string) => text.split(/\r?\n/u).map((line) => tokensOf(line)));
    const first = resolveCachedHighlightedLines(
      "git status",
      "shellscript",
      "one-dark-pro",
      [],
      tokenize,
    );
    const second = resolveCachedHighlightedLines(
      "git status",
      "shellscript",
      "one-dark-pro",
      [],
      tokenize,
    );
    const otherTheme = resolveCachedHighlightedLines(
      "git status",
      "shellscript",
      "github-light",
      [],
      tokenize,
    );
    expect(second).toBe(first);
    expect(otherTheme).not.toBe(first);
    expect(tokenize).toHaveBeenCalledTimes(2);
  });
});
