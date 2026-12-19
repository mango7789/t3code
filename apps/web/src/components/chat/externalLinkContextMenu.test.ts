import { describe, expect, it } from "vite-plus/test";

import {
  isFeishuDocument,
  resolveExternalWebLink,
  resolveExternalWebLinkHref,
} from "./externalLinkContextMenu";

describe("external chat link context menu", () => {
  it("identifies document paths only on Feishu and Lark domains", () => {
    for (const link of [
      "https://team.feishu.cn/wiki/abc?from=chat#heading",
      "https://docs.larksuite.com/docx/abc",
      "https://team.feishu.cn/sheets/book",
    ]) {
      expect(isFeishuDocument(resolveExternalWebLink(link))).toBe(true);
    }
    for (const link of [
      "https://feishu.cn.example.com/wiki/abc",
      "https://notfeishu.cn/wiki/abc",
      "https://www.feishu.cn/login",
      "https://example.com/?url=https://team.feishu.cn/wiki/abc",
    ]) {
      expect(isFeishuDocument(resolveExternalWebLink(link))).toBe(false);
    }
  });

  it.each([
    [
      "https://example.com/docs?topic=security#links",
      "https://example.com/docs?topic=security#links",
    ],
  ])("resolves the safe external web-link href for %s as %s", (href, expected) => {
    expect(resolveExternalWebLinkHref(href)).toBe(expected);
  });

  it.each([
    "javascript:alert(document.domain)",
    " \nJaVaScRiPt:alert(document.domain)",
    "/relative/path",
  ])("rejects unsafe external web-link href %s", (href) => {
    expect(resolveExternalWebLinkHref(href)).toBeNull();
  });
});
