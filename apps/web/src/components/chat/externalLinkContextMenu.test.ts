import { describe, expect, it } from "vite-plus/test";

import {
  isFeishuHost,
  resolveExternalWebLink,
  resolveExternalWebLinkHref,
} from "./externalLinkContextMenu";

describe("external chat link context menu", () => {
  it("recognizes only Feishu and Lark hosts", () => {
    for (const link of [
      "https://team.feishu.cn/wiki/abc?from=chat#heading",
      "https://docs.larksuite.com/docx/abc",
      "https://team.feishu.cn/sheets/book",
    ]) {
      expect(isFeishuHost(resolveExternalWebLink(link)!.hostname)).toBe(true);
    }
    for (const link of [
      "https://feishu.cn.example.com/wiki/abc",
      "https://notfeishu.cn/wiki/abc",
      "https://example.com/?url=https://team.feishu.cn/wiki/abc",
    ]) {
      expect(isFeishuHost(resolveExternalWebLink(link)!.hostname)).toBe(false);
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
