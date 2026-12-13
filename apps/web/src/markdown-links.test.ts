import { describe, expect, it } from "vite-plus/test";

import {
  isLocalEditorFileHref,
  replyAppBundleRoot,
  resolveInlineCodeFileLinkMeta,
  resolveMarkdownFileLinkMeta,
  resolveReplyBundleLink,
  sshFileCandidate,
} from "./markdown-links";
import {
  markdownFileCopyPaths,
  markdownFileEditorTarget,
  resolveMarkdownFileHostPath,
} from "./markdownFileHostPath";

describe("isLocalEditorFileHref", () => {
  it("accepts absolute file deep links of known editors", () => {
    for (const href of [
      "cursor://file/Users/me/repo/file.md:186",
      "vscode://file/Users/me/repo/file.md:3:7",
      "vscode-insiders://file/Users/me/repo/file.md",
      "VSCODE://file/C:/Users/me/repo/file.md:3",
    ]) {
      expect(isLocalEditorFileHref(href), href).toBe(true);
    }
  });

  it("rejects other hosts, userinfo, relative paths, and unknown schemes", () => {
    for (const href of [
      "cursor://anysphere.cursor-deeplink/prompt?text=hi",
      "vscode://user@file/Users/me/repo/file.md",
      "vscode://file:8080/Users/me/repo/file.md",
      "vscode://vscode-remote/ssh-remote+example.com/home/user/project",
      "cursor://file",
      "cursor:file/Users/me/repo/file.md",
      "foo://file/Users/me/repo/file.md",
      "zed://file/Users/me/repo/file.md",
      "javascript:alert(1)",
      "./file.md",
      "",
    ]) {
      expect(isLocalEditorFileHref(href), href).toBe(false);
    }
  });
});

describe("relative links inside a rendered host file", () => {
  it("anchor to the file's directory while workspace membership follows cwd", () => {
    const meta = resolveMarkdownFileLinkMeta("appendix.md", "/repo", "/tmp/report");
    expect(meta).toMatchObject({
      filePath: "/tmp/report/appendix.md",
      workspaceRelativePath: null,
    });
    const inline = resolveInlineCodeFileLinkMeta("Makefile:12", "/repo", "/tmp/report");
    expect(inline).toMatchObject({ filePath: "/tmp/report/Makefile", line: 12 });
    expect(resolveMarkdownFileLinkMeta("src/main.ts", "/repo", "/repo/docs")).toMatchObject({
      filePath: "/repo/docs/src/main.ts",
      workspaceRelativePath: "docs/src/main.ts",
    });
  });
});

describe("resolveInlineCodeFileLinkMeta", () => {
  it("keeps a plug-in and its host app's identically named files distinct", () => {
    const cwd = "/Users/me/project";
    const root = "/Applications/Example App.app";
    const plugin = "PlugIns/Example.bundle/Contents/MacOS/config.ini";
    const host = "Contents/MacOS/config.ini:12:3";
    const absolute = resolveMarkdownFileLinkMeta(
      "file:///Applications/Example%20App.app/Contents/" + plugin,
      cwd,
    )!;
    const resolve = (source: string) =>
      resolveReplyBundleLink(source, resolveInlineCodeFileLinkMeta(source, cwd)!, root, cwd);
    expect(replyAppBundleRoot([absolute])).toBe(root);
    expect(resolve(plugin).filePath).toBe(absolute.filePath);
    expect(resolve(host)).toMatchObject({
      targetPath: root + "/" + host,
      workspaceLookupPath: null,
      line: 12,
      column: 3,
    });
    expect(resolve("./" + host).filePath).toBe(cwd + "/Contents/MacOS/config.ini");
    expect(
      replyAppBundleRoot([
        absolute,
        resolveMarkdownFileLinkMeta("/Other.app/Contents/a.ini", cwd)!,
      ]),
    ).toBeNull();
    expect(
      replyAppBundleRoot([
        resolveMarkdownFileLinkMeta("ssh://dev/Remote.app/Contents/a.ini", cwd)!,
      ]),
    ).toBeNull();
  });

  it("links bare filenames only when a line suffix marks them as file references", () => {
    expect(resolveInlineCodeFileLinkMeta("script.ts:10", "/Users/julius/project")).toMatchObject({
      targetPath: "/Users/julius/project/script.ts:10",
      line: 10,
    });
    expect(resolveInlineCodeFileLinkMeta("AGENTS.md", "/Users/julius/project")).toBeNull();
  });

  it("ignores hosts, ports, and versions", () => {
    expect(resolveInlineCodeFileLinkMeta("127.0.0.1:3000", "/Users/julius/project")).toBeNull();
    expect(resolveInlineCodeFileLinkMeta("localhost:3000", "/Users/julius/project")).toBeNull();
    expect(
      resolveInlineCodeFileLinkMeta("example.com/index.html", "/Users/julius/project"),
    ).toBeNull();
    expect(resolveInlineCodeFileLinkMeta("example.com:8080", "/Users/julius/project")).toBeNull();
    expect(resolveInlineCodeFileLinkMeta("10.0.0.1:80:1", "/Users/julius/project")).toBeNull();
    expect(
      resolveInlineCodeFileLinkMeta("localhost/index.html", "/Users/julius/project"),
    ).toBeNull();
    expect(
      resolveInlineCodeFileLinkMeta("example.uk/index.html", "/Users/julius/project"),
    ).toBeNull();
  });
});

describe("chat file chip paths", () => {
  const cwd = String.raw`C:\Users\alice\project`;

  it("keeps Linux links on their original host path even with a matching Mac checkout", () => {
    const root = "/Users/me/repo";
    const path = "/home/dev/repo/src/main.cpp";
    for (const resolve of [resolveMarkdownFileLinkMeta, resolveInlineCodeFileLinkMeta]) {
      expect(resolve(path + ":42:3", root)).toMatchObject({
        filePath: path,
        targetPath: path + ":42:3",
        line: 42,
        column: 3,
        workspaceLookupPath: null,
        workspaceRelativePath: null,
      });
    }
    expect(sshFileCandidate(path, root)).toEqual({ localPath: root + "/src/main.cpp" });
    expect(sshFileCandidate("/home/dev/other/src/main.cpp", root)).toEqual({ localPath: null });
    expect(sshFileCandidate(path, "/home/dev/repo")).toBeNull();
    expect(sshFileCandidate(root + "/src/main.cpp", root)).toBeNull();
  });

  it("opens and copies the indexed file for a bare filename, preserving its line and column", async () => {
    const meta = resolveMarkdownFileLinkMeta("user.ts:261:7", cwd);
    if (!meta) throw new Error("Expected a file link");
    const hostPath = await resolveMarkdownFileHostPath({
      meta,
      cwd,
      findWorkspaceMatch: async () => "src/discord/events/user.ts",
    });

    expect(markdownFileEditorTarget(meta, hostPath)).toBe(
      String.raw`C:\Users\alice\project\src\discord\events\user.ts:261:7`,
    );
    expect(markdownFileCopyPaths(meta, hostPath, cwd)).toEqual({
      fullPath: String.raw`C:\Users\alice\project\src\discord\events\user.ts:261:7`,
      relativePath: "src/discord/events/user.ts:261:7",
    });
  });
});

it("preserves numeric SSH aliases and rejects non-alias destinations and control characters", () => {
  expect(resolveMarkdownFileLinkMeta("ssh://30/srv/a%20b.ts:42:3", "/Users/dev")).toMatchObject({
    sshHost: "30",
    filePath: "/srv/a b.ts",
    line: 42,
    column: 3,
    workspaceRelativePath: null,
  });
  for (const href of [
    "ssh://user@host/tmp/a",
    "ssh://host:22/tmp/a",
    "ssh://-o/tmp/a",
    "ssh://host/a%0Ab",
    "ssh://host/%2e%2e/file",
  ]) {
    expect(resolveMarkdownFileLinkMeta(href)).toBeNull();
  }
});
