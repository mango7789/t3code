import { VirtualizedFile } from "@pierre/diffs";
import { getSyntaxHighlighterPromise } from "~/lib/syntaxHighlighting";
import {
  EnvironmentId,
  ThreadId,
  ProjectReadFileError,
  type ProjectReadFileResult,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { StrictMode, useSyncExternalStore, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import appCss from "~/index.css?inline";
import { isMacPlatform } from "~/lib/utils";
import { createWorkspaceFocusController, workspaceAreaProps } from "~/lib/workspaceFocus";

const state = vi.hoisted(() => ({
  file: null as ProjectReadFileResult | null,
  readError: null as ProjectReadFileError | null,
  fileRefresh: vi.fn(),
  optimistic: null as ProjectReadFileResult | null,
  fileListeners: new Set<() => void>(),
  writeFile: vi.fn(),
  assetUrl: { _tag: "Loading" } as import("~/assets/assetUrls").AssetUrlState,
  assetUrlForRevision: null as
    | ((revision: string | null | undefined) => import("~/assets/assetUrls").AssetUrlState)
    | null,
  assetResources: [] as Array<import("@t3tools/contracts").AssetResource>,
  mintUrl: vi.fn<() => Promise<string | null>>(),
  browserAssetMints: 0,
  openedBrowserUrls: [] as string[],
  diffWorkersReady: true,
}));

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: ((_registry: unknown, _command: unknown, request: unknown) =>
    state.writeFile(request)) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.writeFile) as never,
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const noConfig = Atom.make(null);
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => noConfig) as never },
  };
});
vi.mock(import("~/remoteOpen"), async (original) => ({
  ...(await original()),
  useRemoteOpenState: () => ({ mode: "local-exec" }) as never,
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }) as never,
}));
vi.mock(import("~/hooks/useTheme"), async (original) => ({
  ...(await original()),
  useTheme: () => ({ resolvedTheme: "dark" }) as never,
  useRenderedAppearance: () => "dark",
}));
vi.mock(import("~/hooks/useWorkspaceMutationRefresh"), () => ({
  useWorkspaceMutationRefresh: vi.fn(),
}));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlRefresh: () => state.mintUrl,
  useAssetUrlState: (
    _environmentId: unknown,
    resource: import("@t3tools/contracts").AssetResource | null,
    revision?: string | null,
  ) => {
    if (resource) state.assetResources.push(resource);
    return state.assetUrlForRevision ? state.assetUrlForRevision(revision) : state.assetUrl;
  },
}));
vi.mock(import("~/browser/previewRuntime"), async (original) => ({
  ...(await original()),
  usePreviewAvailable: () => true,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentHttpBaseUrl: () => "http://environment.test",
}));
vi.mock(import("~/state/assets"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  // Like the real query family, a minted URL stays cached until the atom is refreshed.
  const createUrl = Atom.family((_key: string) =>
    Atom.make(
      Effect.sync(() => ({
        relativeUrl: `/api/assets/mint-${++state.browserAssetMints}/page.html`,
        expiresAt: Number.MAX_SAFE_INTEGER,
      })),
    ).pipe(Atom.keepAlive),
  );
  return {
    ...actual,
    assetEnvironment: {
      ...actual.assetEnvironment,
      createUrl: ((target: { input: { resource: { path: string } } }) =>
        createUrl(target.input.resource.path)) as never,
    },
  };
});
vi.mock(import("~/browser/openFileInPreview"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    openFileInPreview: (async (input: Parameters<typeof actual.openFileInPreview>[0]) => {
      const result = await input.createAssetUrl({
        environmentId: input.threadRef.environmentId,
        input: {
          resource: {
            _tag: "workspace-file",
            threadId: input.threadRef.threadId,
            path: input.filePath,
          },
        },
      });
      if (result._tag === "Success") state.openedBrowserUrls.push(result.value.relativeUrl);
      return AsyncResult.success(undefined);
    }) as never,
  };
});
// The Word engine compiles a large WebAssembly bundle; these tests only need the URL it loads.
vi.mock(import("./OfficeFilePreview"), () => ({
  OfficeFilePreview: ({ src }: { src: string }) => <div data-testid="office-preview">{src}</div>,
}));
vi.mock(import("./FileBreadcrumbs"), () => ({ FileBreadcrumbs: () => <></> }));
vi.mock(import("./FileBrowserPanel"), () => ({
  default: ({ onRefreshSelectedFile }: { onRefreshSelectedFile?: () => void }) => (
    <div role="tree">
      {onRefreshSelectedFile ? (
        <button type="button" onClick={onRefreshSelectedFile}>
          Refresh workspace files
        </button>
      ) : null}
      <button type="button" role="treeitem" data-item-path="src/">
        src
      </button>
      <button type="button" role="treeitem" data-item-path="server.ts">
        server.ts
      </button>
    </div>
  ),
}));
vi.mock(import("../DiffWorkerPoolProvider"), () => ({
  // Like the real provider, a pool that is still starting unmounts the viewer it wraps.
  DiffWorkerPoolProvider: ({ children }: { children?: ReactNode }) => (
    <>{state.diffWorkersReady ? children : null}</>
  ),
}));
vi.mock(import("./projectFilesQueryState"), async (original) => ({
  ...(await original()),
  useProjectFileQuery: () => {
    // Without this notification the parent keeps supplying the disk version
    // and the editor treats an immediate undo as a reload.
    const staged = useSyncExternalStore(
      (notify) => {
        state.fileListeners.add(notify);
        return () => state.fileListeners.delete(notify);
      },
      () => state.optimistic,
    );
    return {
      access: { canReadFiles: true, isPending: false, error: null },
      data: staged && staged.relativePath === state.file?.relativePath ? staged : state.file,
      error: null,
      isPending: false,
      readError: state.readError,
      isNotFile: false,
      isFile: true,
      refresh: state.fileRefresh,
    };
  },
  getOptimisticProjectFileQueryData: () => state.optimistic,
  getProjectFileContents: (_environmentId, _cwd, relativePath) =>
    state.optimistic?.relativePath === relativePath ? state.optimistic.contents : undefined,
  getUnsavedProjectFile: () =>
    state.optimistic ? { saved: false as const, data: state.optimistic } : null,
  setProjectFileQueryData: (
    _environmentId: EnvironmentId,
    _cwd: string,
    relativePath: string,
    contents: string,
    contentVersion?: string,
  ) => {
    state.optimistic = {
      relativePath,
      contents,
      truncated: false,
      byteLength: contents.length,
      contentVersion,
    };
    for (const listener of state.fileListeners) listener();
  },
  confirmProjectFileQueryData: () => true,
}));

import { __resetClientSettingsPersistenceForTests } from "~/hooks/useSettings";
import { useComposerDraftStore } from "~/composerDraftStore";
import FilePreviewPanel from "./FilePreviewPanel";
import { FileNavigation, FileNavigationContext } from "./fileNavigation";

const environmentId = EnvironmentId.make("markdown-preview-test");
const threadRef = { environmentId, threadId: ThreadId.make("thread") };
// Constrain the real viewport so large-file tests only mount their visible rows.
function installAppStyles() {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

function setup() {
  const keys = ["t3code.fileExplorerOpen", "t3code.renderMarkdown", "t3code.renderBrowserFile"];
  const previous = keys.map((key) => localStorage.getItem(key));
  localStorage.setItem(keys[0]!, "false");
  localStorage.setItem(keys[1]!, "true");
  localStorage.removeItem(keys[2]!);
  state.file = null;
  state.readError = null;
  state.fileRefresh.mockReset();
  state.optimistic = null;
  state.assetUrl = { _tag: "Loading" };
  state.assetUrlForRevision = null;
  state.assetResources = [];
  state.openedBrowserUrls = [];
  state.diffWorkersReady = true;
  let mints = 0;
  state.mintUrl.mockReset().mockImplementation(async () => `/assets/report.docx?mint=${++mints}`);
  state.writeFile.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  return {
    [Symbol.dispose]() {
      for (const [index, key] of keys.entries()) {
        const value = previous[index];
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    },
  };
}

function markdownPreview(
  truncated: boolean,
  contents = "- [ ] Keep the rest of this file\n",
  relativePath = "tasks.md",
) {
  state.file = {
    relativePath,
    contents,
    byteLength: truncated ? 1_200_000 : contents.length,
    truncated,
  };
  return filePreview(relativePath);
}

function filePreview(
  relativePath: string,
  workspaceMutationId: string | null = null,
  reveal: { line: number; requestId: number } | null = null,
  thread = threadRef,
) {
  return (
    <FilePreviewPanel
      environmentId={environmentId}
      cwd="/workspace"
      projectName="Project"
      relativePath={relativePath}
      threadRef={thread}
      composerDraftTarget={thread}
      keybindings={[]}
      availableEditors={[]}
      openInShortcutEnabled={false}
      revealLine={reveal?.line ?? null}
      revealRequestId={reveal?.requestId ?? 0}
      onOpenFile={vi.fn()}
      onNavigateFolder={vi.fn()}
      onPendingChange={vi.fn()}
      selectedFilePending={false}
      workspaceMutationId={workspaceMutationId}
    />
  );
}

function documentPreview(workspaceMutationId: string, fileRevision: string) {
  state.file = null;
  state.assetUrl = {
    _tag: "Success",
    url: "/assets/report.docx",
    expiresAt: Number.MAX_SAFE_INTEGER,
    fileRevision,
  };
  return filePreview("report.docx", workspaceMutationId);
}

function deepActiveElement() {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function toggleWordWrap() {
  document.querySelector("[data-file-text-host]")!.dispatchEvent(
    new KeyboardEvent("keydown", {
      code: "KeyZ",
      altKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe("source file focus", () => {
  it.each(["src/find.ts", "/outside/find.ts"])(
    "updates Find from the selection and returns focus to %s on Escape",
    async (relativePath) => {
      using _settings = setup();
      using _style = installAppStyles();
      await getSyntaxHighlighterPromise("typescript");
      const contents = "\n\n\nconst server = 1;\nconst client = server;\nconst serverName = 2;\n";
      state.file = { relativePath, contents, byteLength: contents.length, truncated: false };
      await using screen = await render(
        <div className="flex h-96 w-96 flex-col">{filePreview(relativePath)}</div>,
      );
      const word = (name: string) => {
        const root = screen.container.querySelector("diffs-container")?.shadowRoot;
        return Array.from(root?.querySelectorAll("[data-line] span") ?? []).find(
          (token) => token.textContent?.trim() === name,
        );
      };
      await vi.waitFor(() => expect(word("server")).toBeDefined());
      await userEvent.dblClick(word("server")!);
      await vi.waitFor(() => expect(CSS.highlights.get("t3-selected-word")?.size).toBe(2));
      await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
      const input = deepActiveElement() as HTMLInputElement;
      expect(input.value).toBe("server");
      await userEvent.dblClick(word("client")!);
      await userEvent.keyboard("{Control>}f{/Control}");
      expect(deepActiveElement()).toBe(input);
      expect(input.value).toBe("client");
      await vi.waitFor(() =>
        expect(Array.from(CSS.highlights.get("diffs-search-current") ?? [], String)).toEqual([
          "client",
        ]),
      );
      expect(document.querySelector("[data-file-selection-toolbar]")).toBeNull();
      // A narrow window hosts the file in a sheet that also dismisses on Escape.
      const dismiss = vi.fn();
      screen.container.addEventListener("keydown", (event) => {
        if (event.key === "Escape") dismiss();
      });
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          isComposing: true,
          composed: true,
          bubbles: true,
        }),
      );
      expect(deepActiveElement()).toBe(input);
      await userEvent.keyboard("{Tab}");
      expect(deepActiveElement()).toBeInstanceOf(HTMLButtonElement);
      await userEvent.keyboard("{Escape}");
      expect(dismiss).not.toHaveBeenCalled();
      expect(input.isConnected).toBe(false);
      await vi.waitFor(() => expect(screen.container.contains(document.activeElement)).toBe(true));
      await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
      expect(deepActiveElement()).toBeInstanceOf(HTMLInputElement);
      expect((deepActiveElement() as HTMLInputElement).value).toBe("client");
    },
  );

  it.each(["src/example.ts", "/outside/example.ts"])(
    "folds nested blocks and reveals original lines in %s",
    async (relativePath) => {
      using _settings = setup();
      using _style = installAppStyles();
      await getSyntaxHighlighterPromise("typescript");
      const contents = [
        "export function formatNames(users: User[]) {",
        "  const names = [];",
        "  for (const user of users) {",
        "    if (user.name) {",
        "      names.push(user.name.trim());",
        "    }",
        "  }",
        "  return names;",
        "}",
        "",
        "function buildIndex() {",
        ...Array.from({ length: 600 }, (_, i) => `  index.add(${i});`),
        "}",
        "",
        "export const version = 1;",
      ].join("\n");
      state.file = { relativePath, contents, byteLength: contents.length, truncated: false };
      const view = (line: number | null) => (
        <div style={{ height: 440, width: 510, display: "flex", flexDirection: "column" }}>
          {filePreview(relativePath, null, line ? { line, requestId: 1 } : null)}
        </div>
      );
      await using screen = await render(view(null));
      const shadow = () => screen.container.querySelector("diffs-container")?.shadowRoot;
      const row = (line: number) => shadow()?.querySelector<HTMLElement>(`[data-line="${line}"]`);
      const fold = (line: number) =>
        shadow()?.querySelector<HTMLButtonElement>(`[data-fold-line="${line}"]`);
      await vi.waitFor(() => expect(fold(3)).toBeTruthy());
      if (relativePath.startsWith("src/")) await userEvent.click(row(4)!);
      await userEvent.click(fold(3)!);
      await vi.waitFor(() => expect(row(4)).toBeNull());
      expect(row(7)).toBeTruthy();
      await userEvent.click(fold(1)!);
      await vi.waitFor(() => expect(row(3)).toBeNull());
      await userEvent.click(fold(1)!);
      await vi.waitFor(() => expect(fold(3)?.getAttribute("aria-expanded")).toBe("false"));
      expect(row(4)).toBeNull();
      await userEvent.click(fold(11)!);
      await vi.waitFor(() => expect(row(614)?.textContent).toContain("version"));
      expect(row(12)).toBeNull();
      await screen.rerender(view(401));
      await vi.waitFor(() => expect(row(401)?.textContent).toContain("index.add(389)"));
      if (relativePath.startsWith("/outside/")) {
        expect(getComputedStyle(row(401)!).backgroundColor).not.toBe(
          getComputedStyle(row(402)!).backgroundColor,
        );
      }
      expect(state.writeFile).not.toHaveBeenCalled();
      if (relativePath.startsWith("src/")) {
        await userEvent.click(row(401)!);
        await userEvent.keyboard(
          isMacPlatform(navigator.platform) ? "{Meta>}f{/Meta}" : "{Control>}f{/Control}",
        );
        await vi.waitFor(() => expect(deepActiveElement()).toBeInstanceOf(HTMLInputElement));
        await userEvent.keyboard("names.push");
        await vi.waitFor(() => expect(row(5)?.textContent).toContain("names.push"));
      }
    },
  );

  it("keeps line selection separate from comments and protects a draft inside a fold", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("typescript");
    const contents = "function run() {\n  return [1,2];\n}\n";
    state.file = {
      relativePath: "run.ts",
      contents,
      byteLength: contents.length,
      truncated: false,
    };
    await using screen = await render(
      <div className="flex h-96 flex-col">{filePreview("run.ts")}</div>,
    );
    const root = () => screen.container.querySelector("diffs-container")?.shadowRoot;
    const cell = () => root()?.querySelector<HTMLElement>('[data-column-number="2"]');
    const fold = () => root()?.querySelector<HTMLButtonElement>('[data-fold-line="1"]');
    await vi.waitFor(() => expect(cell()).toBeTruthy());
    await userEvent.click(cell()!);
    expect(screen.container.querySelector("[data-diff-comment-annotation]")).toBeNull();
    await userEvent.hover(cell()!);
    expect(root()?.querySelector("[data-utility-button]")).toBeNull();
    await userEvent.click(cell()!, { button: "right" });
    await page.getByRole("menuitem", { name: "Comment", exact: true }).click();
    await screen.getByRole("textbox", { name: "Comment on lines L2" }).fill("Note");
    await vi.waitFor(() => expect(fold()?.disabled).toBe(true));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(fold()?.disabled).toBe(false));
    await userEvent.click(fold()!);
    await vi.waitFor(() => expect(cell()).toBeNull());
    expect(state.writeFile).not.toHaveBeenCalled();
  });

  it.each(["src/code.ts", "/outside/code.ts"])(
    "jumps with Ctrl+G and tracks the function in %s",
    async (relativePath) => {
      using _settings = setup();
      using _style = installAppStyles();
      await getSyntaxHighlighterPromise("typescript");
      const contents = [
        "export function buildIndex() {",
        ...Array.from({ length: 500 }, (_, i) => "  index.add(" + i + ");"),
        "}",
      ].join("\n");
      state.file = { relativePath, contents, byteLength: contents.length, truncated: false };
      const navigation = new FileNavigation();
      await using screen = await render(
        <FileNavigationContext value={navigation}>
          <div className="flex h-96 w-96 flex-col">{filePreview(relativePath)}</div>
        </FileNavigationContext>,
      );
      const root = () => screen.container.querySelector("diffs-container")?.shadowRoot;
      const row = (line: number) => root()?.querySelector<HTMLElement>(`[data-line="${line}"]`);
      const map = () =>
        screen.container.querySelector<HTMLCanvasElement>("[data-source-map] canvas");
      const sticky = () => screen.container.querySelector<HTMLElement>("[data-sticky-scope]");
      await vi.waitFor(() => expect(map()?.clientHeight).toBeGreaterThan(0));
      const scroller = screen.container.querySelector<HTMLElement>(".file-preview-virtualizer")!;
      const editor = scroller.getBoundingClientRect();
      const overview = map()!.getBoundingClientRect();
      // Keep a full-width scroll target, but never cover the end of a source line.
      expect(editor.width).toBe(scroller.parentElement!.getBoundingClientRect().width);
      expect(
        scroller.querySelector("diffs-container")!.getBoundingClientRect().right,
      ).toBeLessThanOrEqual(overview.left);
      expect(overview.right).toBeLessThanOrEqual(editor.right);
      expect(overview.width).toBeGreaterThanOrEqual(40);
      expect(overview.left).toBeGreaterThan(editor.left + editor.width / 2);
      expect(overview.bottom).toBeLessThan(editor.top + editor.height / 2);
      const pane = scroller.parentElement!;
      pane.style.maxWidth = "260px";
      await vi.waitFor(() => expect(map()?.parentElement?.hidden).toBe(true));
      expect(getComputedStyle(scroller).paddingRight).toBe("0px");
      pane.style.maxWidth = "";
      await vi.waitFor(() => expect(map()?.clientHeight).toBeGreaterThan(0));
      await userEvent.click(row(2)!);
      if (relativePath.startsWith("src/")) {
        await vi.waitFor(() => {
          const caret = root()?.querySelector<HTMLElement>("[data-caret]");
          expect(caret?.offsetWidth).toBeGreaterThan(2);
        });
        await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
      } else {
        expect(root()?.querySelector("[data-caret]")).toBeNull();
        const caret = screen.container.querySelector<HTMLElement>("[data-reading-caret]")!;
        await vi.waitFor(() => expect(caret.offsetWidth).toBeGreaterThan(2));
        await userEvent.keyboard("{ArrowLeft}{Shift>}{ArrowLeft}{/Shift}");
        await vi.waitFor(() => expect(document.getSelection()?.toString()).toHaveLength(1));
      }
      await userEvent.keyboard("{Control>}g{/Control}");
      await vi.waitFor(() => expect(deepActiveElement()).toBeInstanceOf(HTMLInputElement));
      await userEvent.keyboard("401{Enter}");
      await vi.waitFor(() => expect(row(401)?.hasAttribute("data-jump-line")).toBe(true));
      if (relativePath.startsWith("src/")) {
        const target = { path: relativePath, line: 401, character: 0 };
        expect(navigation.move("back", target, "editor")?.line).toBe(4);
      }
      if (relativePath.startsWith("/outside/")) {
        expect(getComputedStyle(row(401)!).backgroundColor).not.toBe(
          getComputedStyle(row(402)!).backgroundColor,
        );
      }
      await vi.waitFor(() => expect(sticky()?.textContent).toContain("buildIndex"));
      await vi.waitFor(() => {
        const tokens = sticky()!.querySelectorAll<HTMLElement>("span[style]");
        const colors = Array.from(tokens, (token) => token.style.color).filter(Boolean);
        expect(new Set(colors).size).toBeGreaterThan(1);
      });
      await userEvent.click(sticky()!);
      await vi.waitFor(() => expect(row(1)).toBeTruthy());
      await userEvent.click(map()!);
      await vi.waitFor(() => expect(row(251)).toBeTruthy());
      expect(state.writeFile).not.toHaveBeenCalled();
    },
  );

  it("preserves leading indentation and aligns the sticky scope column with code below", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("typescript");
    const contents = [
      "export class Indexer {",
      "    buildIndex() {",
      ...Array.from({ length: 220 }, (_, i) => "      this.add(" + i + ");"),
      "    }",
      "}",
    ].join("\n");
    state.file = {
      relativePath: "src/indented.ts",
      contents,
      byteLength: contents.length,
      truncated: false,
    };
    await using screen = await render(
      <div className="flex h-96 w-96 flex-col">{filePreview("src/indented.ts")}</div>,
    );
    const root = () => screen.container.querySelector("diffs-container")?.shadowRoot;
    const scroller = () => screen.container.querySelector<HTMLElement>(".file-preview-virtualizer");
    const stickyCode = () =>
      screen.container.querySelector<HTMLElement>("[data-sticky-scope-code]");
    await vi.waitFor(() => expect(root()?.querySelector('[data-line="2"]')).toBeTruthy());
    scroller()!.scrollTop = 900;
    await vi.waitFor(() => expect(stickyCode()?.textContent).toBe("    buildIndex() {"));

    const visibleLine = await vi.waitFor(() => {
      const top = scroller()!.getBoundingClientRect().top;
      const candidate = Array.from(root()!.querySelectorAll<HTMLElement>("[data-line]")).find(
        (el) => el.getBoundingClientRect().top >= top + 24 && Number(el.dataset.line) > 2,
      );
      expect(candidate).toBeTruthy();
      return candidate!;
    });
    const stickyRect = stickyCode()!.getBoundingClientRect();
    const lineRect = visibleLine.getBoundingClientRect();
    const linePadLeft = Number.parseFloat(getComputedStyle(visibleLine).paddingLeft) || 0;
    expect(Math.abs(stickyRect.left - (lineRect.left + linePadLeft))).toBeLessThanOrEqual(2);
  });

  it("keeps long lines intact and enables wrapping only for the chosen file", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("typescript");
    const contents = "export const value = " + "item + ".repeat(35) + "last;";
    const panel = (relativePath: string) => {
      state.file = { relativePath, contents, byteLength: contents.length, truncated: false };
      return <div className="flex h-96 w-96 flex-col">{filePreview(relativePath)}</div>;
    };
    await using screen = await render(panel("first.ts"));
    const row = () =>
      screen.container
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector<HTMLElement>('[data-line="1"]');
    await vi.waitFor(() => expect(row()?.textContent).toContain("last;"));
    const height = () => row()!.getBoundingClientRect().height;
    const initial = height();
    expect(initial).toBeLessThan(35);
    for (const name of ["Enable word wrap", "Copy contents", "Save file"]) {
      expect(screen.getByRole("button", { name, exact: true }).query()).toBeNull();
    }
    toggleWordWrap();
    await vi.waitFor(() => expect(height()).toBeGreaterThan(initial));
    await userEvent.click(row()!);
    await userEvent.keyboard("{Control>}g{/Control}");
    await vi.waitFor(() => expect(deepActiveElement()).toBeInstanceOf(HTMLInputElement));
    await userEvent.keyboard("1:188{Enter}");
    await vi.waitFor(() => expect(deepActiveElement()?.matches("[data-content]")).toBe(true));
    toggleWordWrap();
    await vi.waitFor(() => {
      expect(height()).toBe(initial);
      const code = row()!.closest("[data-code]")!;
      const cursor = code.querySelector("[data-caret]")!.getBoundingClientRect();
      expect(code.scrollLeft).toBeGreaterThan(0);
      expect(cursor.left).toBeGreaterThan(code.getBoundingClientRect().left);
      expect(cursor.right).toBeLessThan(code.getBoundingClientRect().right);
    });
    toggleWordWrap();
    await vi.waitFor(() => expect(height()).toBeGreaterThan(initial));
    await screen.rerender(panel("second.ts"));
    await vi.waitFor(() => expect(height()).toBe(initial));
    expect(state.writeFile).not.toHaveBeenCalled();
  });

  it("hands panel focus to the file's editor, which owns mod+f", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("typescript");
    const panel = () => (
      <div {...workspaceAreaProps("panel", 1, "Workspace panel")}>
        <div data-right-panel-surface-content>{filePreview("server.ts")}</div>
      </div>
    );
    const editorHasFocus = () => expect(deepActiveElement()?.matches("[data-content]")).toBe(true);

    await using screen = await render(panel());
    const focus = createWorkspaceFocusController(document);
    using _focus = { [Symbol.dispose]: focus.dispose };
    expect(focus.focus("panel")).toBe(true);
    state.file = {
      relativePath: "server.ts",
      contents: "const server = 1;\n",
      byteLength: 18,
      truncated: false,
    };
    await screen.rerender(panel());
    await vi.waitFor(editorHasFocus);
    await userEvent.keyboard("x");
    await vi.waitFor(() => expect(deepActiveElement()?.textContent).toContain("xconst server"));

    (deepActiveElement() as HTMLElement).blur();
    expect(focus.focus("panel", false)).toBe(true);
    await vi.waitFor(editorHasFocus);
    await userEvent.keyboard(
      isMacPlatform(navigator.platform) ? "{Meta>}f{/Meta}" : "{Control>}f{/Control}",
    );
    await vi.waitFor(() => expect(deepActiveElement()).toBeInstanceOf(HTMLInputElement));

    const findField = deepActiveElement() as HTMLInputElement;
    await userEvent.keyboard("server");
    findField.blur();
    expect(focus.focus("panel", false)).toBe(true);
    await vi.waitFor(editorHasFocus);
    const editor = deepActiveElement() as HTMLElement;
    await userEvent.keyboard("ab");
    await vi.waitFor(() => expect(editor.textContent).toContain("xabconst server"));
    expect(findField.value).toBe("server");
    editorHasFocus();

    // An outside click clears the editor's selection before panel focus returns.
    await userEvent.click(findField);
    expect(focus.focus("panel", false, "[data-file-content-focus]")).toBe(true);
    await vi.waitFor(editorHasFocus);
    await userEvent.keyboard("c");
    await vi.waitFor(() => expect(editor.textContent).toContain("xabcconst server"));
  });

  it("replaces matches beyond the navigation limit in one undoable edit", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    const contents = "xxxxx\r\nxxxxx\n".repeat(10_001);
    const relativePath = "matches.txt";
    state.file = { relativePath, contents, byteLength: contents.length, truncated: false };
    await using screen = await render(
      <div className="flex h-96 w-96 flex-col">{filePreview(relativePath)}</div>,
    );
    const editor = () =>
      screen.container
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector<HTMLElement>('[data-content][contenteditable="true"]');
    await vi.waitFor(() => expect(editor()).toBeTruthy());
    editor()!.focus();
    await userEvent.keyboard("{ControlOrMeta>}{Alt>}f{/Alt}{/ControlOrMeta}");
    await page.getByRole("textbox", { name: "Search", exact: true }).fill("x");
    await page.getByRole("textbox", { name: "Replace", exact: true }).fill("y");
    await page.getByRole("button", { name: "Replace All", exact: true }).click();
    const replaced = contents.replaceAll("x", "y");
    await vi.waitFor(() => expect(state.optimistic?.contents === replaced).toBe(true));
    await userEvent.keyboard("{Escape}");
    expect(deepActiveElement()).toBe(editor());
    await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
    await vi.waitFor(() => expect(state.optimistic?.contents === contents).toBe(true));
  });

  it("types without setting up the file viewer again on every key", async () => {
    using _settings = setup();
    await getSyntaxHighlighterPromise("typescript");
    state.file = { relativePath: "server.ts", contents: "", byteLength: 0, truncated: false };
    await using screen = await render(filePreview("server.ts"));
    const editor = await vi.waitFor(() => {
      const content = screen.container
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector<HTMLElement>('[data-content][contenteditable="true"]');
      expect(content).toBeTruthy();
      return content!;
    });
    await userEvent.click(editor);
    await vi.waitFor(() => expect(deepActiveElement()).toBe(editor));
    // The first key turns the loaded file into an edited one.
    await userEvent.keyboard("a");
    await vi.waitFor(() => expect(editor.textContent).toContain("a"));

    using setOptions = vi.spyOn(VirtualizedFile.prototype, "setOptions");
    await userEvent.keyboard("b");
    await vi.waitFor(() => expect(editor.textContent).toContain("ab"));
    expect(setOptions, "typing set up the file viewer again").not.toHaveBeenCalled();

    // Closing the file flushes its save session.
    await screen.rerender(<div />);
    await vi.waitFor(() =>
      expect(state.writeFile).toHaveBeenLastCalledWith({
        environmentId,
        input: { cwd: "/workspace", relativePath: "server.ts", contents: "ab", ifRevisions: [] },
      }),
    );
  });

  it("does not undo a reload from disk back over the reloaded file", async () => {
    using _settings = setup();
    await getSyntaxHighlighterPromise("typescript");
    const file = (contents: string) => {
      state.file = {
        relativePath: "server.ts",
        contents,
        byteLength: contents.length,
        truncated: false,
      };
      return filePreview("server.ts");
    };
    const editor = () =>
      [...document.querySelectorAll("*")]
        .map((element) => element.shadowRoot?.querySelector<HTMLElement>("[data-content]"))
        .find((content) => content != null);

    await using screen = await render(file("const server = 1;\n"));
    await vi.waitFor(() => expect(editor()?.textContent).toContain("server = 1"));
    await screen.rerender(file("const server = 2;\n"));
    await vi.waitFor(() => expect(editor()?.textContent).toContain("server = 2"));

    editor()!.focus();
    await userEvent.keyboard(
      isMacPlatform(navigator.platform) ? "{Meta>}z{/Meta}" : "{Control>}z{/Control}",
    );
    expect(state.optimistic?.contents ?? "const server = 2;\n").toBe("const server = 2;\n");
    expect(editor()?.textContent).toContain("server = 2");
  });

  it("does not rewrite a file with mixed line endings reloaded from disk", async () => {
    using _settings = setup();
    await getSyntaxHighlighterPromise("typescript");
    const file = (contents: string) => {
      state.file = {
        relativePath: "server.ts",
        contents,
        byteLength: contents.length,
        truncated: false,
      };
      return filePreview("server.ts");
    };
    const editor = () =>
      [...document.querySelectorAll("*")]
        .map((element) => element.shadowRoot?.querySelector<HTMLElement>("[data-content]"))
        .find((content) => content != null);

    await using screen = await render(file("const server = 1;\n"));
    await vi.waitFor(() => expect(editor()?.textContent).toContain("server = 1"));
    // The editor reports one line ending for the whole file.
    await screen.rerender(file("const server = 2;\r\nconst port = 3;\n"));
    await vi.waitFor(() => expect(editor()?.textContent).toContain("port = 3"));
    expect(state.optimistic).toBeNull();
  });

  it("drops a comment draft whose line a reload from disk removed, so lines can be commented again", async () => {
    using _settings = setup();
    await getSyntaxHighlighterPromise("typescript");
    const file = (contents: string) => {
      state.file = {
        relativePath: "server.ts",
        contents,
        byteLength: contents.length,
        truncated: false,
      };
      return filePreview("server.ts");
    };
    const lineNumber = (line: number) =>
      [...document.querySelectorAll("*")]
        .map((element) =>
          element.shadowRoot?.querySelector<HTMLElement>(`[data-column-number="${line}"]`),
        )
        .find((cell) => cell != null);

    await using screen = await render(file("const a = 1;\nconst b = 2;\nconst c = 3;\n"));
    await vi.waitFor(() => expect(lineNumber(3)).toBeDefined());
    const addComment = async (line: number) => {
      await userEvent.click(lineNumber(line)!);
      await userEvent.click(lineNumber(line)!, { button: "right" });
      await page.getByRole("menuitem", { name: "Comment", exact: true }).click();
    };
    await addComment(3);
    await screen.getByRole("textbox", { name: "Comment on lines L3" }).fill("Unsent note");

    await screen.rerender(file("const a = 1;\n"));
    await vi.waitFor(() => expect(lineNumber(3)).toBeUndefined());
    await addComment(1);
    await expect
      .element(screen.getByRole("textbox", { name: "Comment on lines L1" }))
      .toBeInTheDocument();
  });
});

describe("source file scroll", () => {
  it("returns a file tab to where it was scrolled after another file was shown", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("typescript");
    const sourceFile = (relativePath: string, lines: number) => {
      const contents = Array.from({ length: lines }, (_, i) => `const line${i} = ${i};`).join("\n");
      state.file = { relativePath, contents, byteLength: contents.length, truncated: false };
      // The app mounts under StrictMode, whose remount must not wipe the saved offset.
      return (
        <StrictMode>
          <div style={{ height: 400, display: "flex", flexDirection: "column" }}>
            {filePreview(relativePath)}
          </div>
        </StrictMode>
      );
    };
    const scroller = () => document.querySelector<HTMLElement>(".file-preview-virtualizer");

    await using screen = await render(sourceFile("a.ts", 2000));
    await vi.waitFor(() => expect(scroller()?.scrollHeight).toBeGreaterThan(5000));
    scroller()!.scrollTop = 4200;
    await vi.waitFor(() => expect(scroller()?.scrollTop).toBe(4200));

    await screen.rerender(sourceFile("b.ts", 1500));
    await vi.waitFor(() => expect(scroller()?.scrollTop).toBe(0));
    await screen.rerender(sourceFile("a.ts", 2000));

    await vi.waitFor(() => expect(scroller()?.scrollTop).toBe(4200));
  });

  it("places a linked line a quarter down a scrolled read-only file, and again when the viewer is rebuilt", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("text");
    // Wrapped lines of differing lengths, so the viewer estimates heights until it measures them.
    const contents = Array.from(
      { length: 140 },
      (_, i) =>
        `Line ${i + 1}. ${"Notes that wrap across the preview. ".repeat(2 + ((i * 7) % 9))}`,
    ).join("\n");
    // A file outside the workspace is read-only, which CodeView renders.
    const hostFile = (reveal: { line: number; requestId: number } | null) => {
      const relativePath = "/outside/notes.txt";
      state.file = { relativePath, contents, byteLength: contents.length, truncated: false };
      return (
        <div style={{ height: 400, width: 500, display: "flex", flexDirection: "column" }}>
          {filePreview(relativePath, null, reveal)}
        </div>
      );
    };
    const scroller = () => document.querySelector<HTMLElement>(".file-preview-virtualizer");
    const row = (line: number) =>
      document.querySelector("diffs-container")?.shadowRoot?.querySelector(`[data-line="${line}"]`);
    const expectLinePosition = () => {
      const viewport = scroller()!.getBoundingClientRect();
      expect(row(82)?.hasAttribute("data-file-link-reveal")).toBe(true);
      const target = row(82)!.getBoundingClientRect();
      expect(
        Math.abs(target.top - viewport.top - (viewport.height - target.height) / 4),
      ).toBeLessThan(2);
    };

    await using screen = await render(hostFile(null));
    toggleWordWrap();
    await vi.waitFor(() => expect(scroller()?.scrollHeight).toBeGreaterThan(3000));
    scroller()!.scrollTop = 2500;
    // The viewer has moved its window of mounted rows to the new offset.
    await vi.waitFor(() => expect(row(1)).toBeNull());

    await screen.rerender(hostFile({ line: 82, requestId: 1 }));
    await vi.waitFor(expectLinePosition);

    // Starting the worker pool unmounts the viewer and mounts a new one.
    state.diffWorkersReady = false;
    await screen.rerender(hostFile({ line: 82, requestId: 1 }));
    await vi.waitFor(() => expect(scroller()).toBeNull());
    state.diffWorkersReady = true;
    await screen.rerender(hostFile({ line: 82, requestId: 1 }));
    await vi.waitFor(expectLinePosition);

    scroller()!.dispatchEvent(new WheelEvent("wheel"));
    scroller()!.scrollTop = 300;
    await vi.waitFor(() => expect(row(82)).toBeNull());
    await screen.rerender(<div />);
    await screen.rerender(hostFile({ line: 82, requestId: 1 }));
    await vi.waitFor(() => expect(scroller()?.scrollTop).toBe(300));
    await screen.rerender(hostFile({ line: 82, requestId: 2 }));
    await vi.waitFor(expectLinePosition);

    scroller()!.dispatchEvent(new WheelEvent("wheel"));
    scroller()!.scrollTop = scroller()!.scrollHeight;
    await vi.waitFor(() => {
      const bottom = scroller()!.getBoundingClientRect().bottom;
      expect(bottom - row(140)!.getBoundingClientRect().bottom).toBeCloseTo(8);
    });
  });

  it.each([
    {
      label: "keeps a downward drag whose anchor stays mounted across a window shift",
      startLine: 65,
      initialScrollLine: 65,
      direction: "down" as const,
      targetFirstMounted: 101,
      expectedIncludedLine: 121,
    },
    {
      label: "keeps a downward drag whose anchor unmounts on a window shift",
      startLine: 5,
      initialScrollLine: null,
      direction: "down" as const,
      targetFirstMounted: 101,
      expectedIncludedLine: 121,
    },
    {
      label: "keeps an upward drag whose anchor unmounts on a window shift",
      startLine: 385,
      initialScrollLine: 385,
      direction: "up" as const,
      targetFirstMounted: 201,
      expectedIncludedLine: 290,
    },
  ])(
    "$label",
    async ({
      label,
      startLine,
      initialScrollLine,
      direction,
      targetFirstMounted,
      expectedIncludedLine,
    }) => {
      using _settings = setup();
      localStorage.setItem("t3code.renderMarkdown", "false");
      using _style = installAppStyles();
      await getSyntaxHighlighterPromise("markdown");

      const lines = Array.from({ length: 400 }, (_, index) => `line ${index + 1} markdown content`);
      const contents = `${lines.join("\n")}\n`;
      state.file = {
        relativePath: "notes.md",
        contents,
        byteLength: contents.length,
        truncated: false,
      };

      await using screen = await render(
        <div style={{ width: 560, height: 400, display: "flex", flexDirection: "column" }}>
          {/* Each case gets its own thread so it does not resume the previous case's scroll. */}
          {filePreview("notes.md", null, null, { environmentId, threadId: ThreadId.make(label) })}
        </div>,
      );

      // Keep the wrapped viewer's measured overscan for this window-shift scenario.
      toggleWordWrap();
      const shadowRoot = () => screen.container.querySelector("diffs-container")?.shadowRoot;
      const rows = () => shadowRoot()?.querySelectorAll<HTMLElement>("[data-line]") ?? [];
      await vi.waitFor(() =>
        expect(
          shadowRoot()?.querySelector('[data-content][contenteditable="true"]'),
        ).not.toBeNull(),
      );

      const scroller = screen.container.querySelector<HTMLElement>(".file-preview-virtualizer")!;
      if (initialScrollLine !== null) {
        if (direction === "up") {
          await vi.waitFor(() => expect(scroller.scrollHeight).toBeGreaterThan(5000));
          scroller.scrollTop = scroller.scrollHeight;
          await vi.waitFor(() =>
            expect(
              [...rows()].some((row) => row.getAttribute("data-line") === String(startLine)),
            ).toBe(true),
          );
        }
        const target = [...rows()].find(
          (row) => row.getAttribute("data-line") === String(initialScrollLine),
        );
        expect(target).toBeDefined();
        target!.scrollIntoView({ block: direction === "up" ? "end" : "start" });
        await vi.waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0));
      }

      const startRow = [...rows()].find(
        (row) => row.getAttribute("data-line") === String(startLine),
      );
      expect(startRow).toBeDefined();
      const startRect = startRow!.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      const nearEdgeY = direction === "down" ? scrollerRect.bottom - 5 : scrollerRect.top + 5;
      const outsideEdgeY = direction === "down" ? scrollerRect.bottom + 60 : scrollerRect.top - 60;
      const frame = window.frameElement?.getBoundingClientRect();
      const mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number, y: number) =>
        cdp().send("Input.dispatchMouseEvent", {
          type,
          x: x + (frame?.left ?? 0),
          y: y + (frame?.top ?? 0),
          button: "left",
          buttons: type === "mouseReleased" ? 0 : 1,
          clickCount: 1,
        });

      const startX = direction === "up" ? startRect.left + 140 : startRect.left + 2;
      // The editor records the drag anchor on the press's selectionchange; drag only after it.
      const anchored = new Promise((resolve) =>
        document.addEventListener("selectionchange", resolve, { once: true }),
      );
      await mouse("mousePressed", startX, startRect.top + 5);
      await anchored;
      await mouse("mouseMoved", startRect.left + 80, nearEdgeY);
      // Native drag autoscroll moves one step per frame, so a slow runner can take seconds to
      // cross a window. Scroll a few rows at a time instead, extending the drag after each step.
      const reachedTarget = () => {
        const firstMounted = Number(rows()[0]?.getAttribute("data-line"));
        return direction === "down"
          ? firstMounted >= targetFirstMounted
          : firstMounted <= targetFirstMounted;
      };
      for (let step = 0; step < 20 && !reachedTarget(); step++) {
        scroller.scrollTop += (direction === "down" ? 20 : -20) * startRect.height;
        await vi.waitFor(() => {
          const topLine = String(Math.floor(scroller.scrollTop / startRect.height) + 1);
          expect([...rows()].some((row) => row.getAttribute("data-line") === topLine)).toBe(true);
        });
        await mouse("mouseMoved", startRect.left + 80, outsideEdgeY);
      }
      expect(reachedTarget()).toBe(true);
      await mouse("mouseReleased", startRect.left + 80, outsideEdgeY);

      const overlayRanges = shadowRoot()!.querySelectorAll("[data-selection-range]");
      expect(overlayRanges.length).toBeGreaterThan(0);

      const clipboardData = new DataTransfer();
      const contentEl = shadowRoot()!.querySelector("[data-content]")!;
      const handled = !contentEl.dispatchEvent(
        new ClipboardEvent("copy", {
          clipboardData,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      expect(handled).toBe(true);
      const copied = clipboardData.getData("text/plain");
      expect(copied).toContain(`line ${startLine} `);
      expect(copied).toContain(`line ${expectedIncludedLine} markdown content`);
    },
  );
});

describe("rendered Markdown task saves", () => {
  it("renders the whole file of a truncated read, read-only", async () => {
    using _settings = setup();
    state.assetUrl = {
      _tag: "Success",
      url: "/assets/tasks.md",
      expiresAt: Number.MAX_SAFE_INTEGER,
    };
    const realFetch = globalThis.fetch;
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) =>
        new URL(String(input), location.href).pathname === "/assets/tasks.md"
          ? Promise.resolve(
              new Response("- [ ] Keep the rest of this file\n\nPast the first megabyte\n"),
            )
          : realFetch(input, init),
      );
    await using screen = await render(markdownPreview(true));
    await expect.element(screen.getByText("Past the first megabyte")).toBeVisible();
    const checkbox = screen.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.disabled).toBe(true);
    await act(async () => checkbox.click());
    expect(state.optimistic).toBeNull();
    expect(state.writeFile).not.toHaveBeenCalled();
  });

  it("still toggles and saves tasks from a complete read", async () => {
    using _settings = setup();
    await using screen = await render(markdownPreview(false));
    // The virtualized list mounts its pieces after measuring the viewport.
    await expect.element(screen.getByRole("checkbox")).toBeInTheDocument();
    using _timers = fakeTimers();
    const checkbox = screen.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox).not.toBeNull();
    expect(checkbox.disabled).toBe(false);
    await act(async () => checkbox.click());
    await vi.advanceTimersByTimeAsync(500);
    expect(state.writeFile).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: {
        cwd: "/workspace",
        relativePath: "tasks.md",
        contents: "- [x] Keep the rest of this file\n",
      },
    });
  });

  it("uses a newly confirmed version even when the rendered Markdown row has not changed", async () => {
    using _settings = setup();
    const contents = "- [x] First\n- [ ] Second\n";
    const panel = (contentVersion: string) => {
      state.file = {
        relativePath: "tasks.md",
        contents,
        byteLength: contents.length,
        truncated: false,
        contentVersion,
      };
      return filePreview("tasks.md");
    };
    await using screen = await render(panel("base"));
    await expect.element(screen.getByRole("checkbox").last()).toBeInTheDocument();
    await screen.rerender(panel("after-first-save"));
    using _timers = fakeTimers();
    const checkboxes =
      screen.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => checkboxes[1]!.click());
    await vi.advanceTimersByTimeAsync(500);
    expect(state.writeFile).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: {
        cwd: "/workspace",
        relativePath: "tasks.md",
        contents: "- [x] First\n- [x] Second\n",
        expectedVersion: "after-first-save",
      },
    });
  });
});

describe("workspace document previews", () => {
  it("keeps an unchanged document loaded when another workspace change lands", async () => {
    using _settings = setup();
    await using screen = await render(documentPreview("mutation-1", "revision-1"));
    const preview = screen.getByTestId("office-preview");
    await expect.element(preview).toHaveTextContent("/assets/report.docx?mint=1");
    const loaded = preview.element();

    await screen.rerender(documentPreview("mutation-2", "revision-1"));

    expect(state.mintUrl, "an unchanged document re-minted its URL").toHaveBeenCalledOnce();
    expect(screen.container.contains(loaded), "an unchanged document was remounted").toBe(true);
  });

  it("loads the new bytes when the document itself changes", async () => {
    using _settings = setup();
    await using screen = await render(documentPreview("mutation-1", "revision-1"));
    const preview = screen.getByTestId("office-preview");
    await expect.element(preview).toHaveTextContent("/assets/report.docx?mint=1");

    await screen.rerender(documentPreview("mutation-2", "revision-2"));

    await expect.element(preview).toHaveTextContent("/assets/report.docx?mint=2");
  });
});

const SILENT_WAV =
  "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA#preview";

describe("unchanged workspace previews", () => {
  it.each([
    { path: "diagram.png", selector: "img[src^='/favicon-16x16.png']", url: "/favicon-16x16.png" },
    {
      path: "page.html",
      selector: "iframe:not([aria-hidden='true'])",
      url: "data:text/html,same",
    },
    { path: "demo.mp4", selector: "video", url: SILENT_WAV },
    { path: "clip.wav", selector: "audio", url: SILENT_WAV },
  ])("keeps $path loaded across commands and reloads it on refresh", async (file) => {
    using _settings = setup();
    await page.viewport(860, 600);
    localStorage.setItem("t3code.fileExplorerOpen", "true");
    if (file.path.endsWith(".html")) {
      localStorage.setItem("t3code.renderBrowserFile", "true");
    }
    state.assetUrl = {
      _tag: "Success",
      url: file.url,
      expiresAt: Number.MAX_SAFE_INTEGER,
      fileRevision: "revision-1",
    };
    const preview = () => screen.container.querySelector(file.selector);
    await using screen = await render(filePreview(file.path, "mutation-1"));
    await vi.waitFor(() => expect(preview()).not.toBeNull(), { timeout: 5_000 });
    const loaded = preview();
    const loadedSrc = loaded?.getAttribute("src");

    await screen.rerender(filePreview(file.path, "mutation-2"));
    expect(preview(), "an unchanged preview was remounted").toBe(loaded);
    expect(preview()?.getAttribute("src")).toBe(loadedSrc);

    await userEvent.click(screen.getByRole("button", { name: "Refresh workspace files" }));
    await vi.waitFor(() => {
      expect(preview()).not.toBeNull();
      expect(preview()?.getAttribute("src")).not.toBe(loadedSrc);
    });
  });
});

describe("open file in preview browser", () => {
  it("mints a fresh asset URL on every click so the browser cannot reuse cached bytes", async () => {
    using _settings = setup();
    state.file = {
      relativePath: "page.html",
      contents: "<h1>page</h1>",
      byteLength: 13,
      truncated: false,
    };
    await using screen = await render(filePreview("page.html"));
    const button = screen.getByRole("button", { name: "Open file in preview browser" });

    await userEvent.click(button);
    await vi.waitFor(() => expect(state.openedBrowserUrls).toHaveLength(1));
    await userEvent.click(button);
    await vi.waitFor(() => expect(state.openedBrowserUrls).toHaveLength(2));

    expect(state.openedBrowserUrls[1], "the second click reused the first signed URL").not.toBe(
      state.openedBrowserUrls[0],
    );
  });
});

describe("workspace browser preview refresh", () => {
  it.each([
    {
      label: "reloads a rendered HTML preview on refresh when fileRevision advances",
      relativePath: "page.html",
      workspaceMutationId: null as string | null,
      withFileRevision: true,
    },
  ])("$label", async ({ relativePath, workspaceMutationId, withFileRevision }) => {
    using _settings = setup();
    using _native = vi.spyOn(navigator, "pdfViewerEnabled", "get").mockReturnValue(true);
    await page.viewport(860, 600);
    localStorage.setItem("t3code.fileExplorerOpen", "true");
    if (!relativePath.endsWith(".pdf")) {
      localStorage.setItem("t3code.renderBrowserFile", "true");
    }
    const isPdf = relativePath.endsWith(".pdf");
    const mediaType = isPdf ? "application/pdf" : "text/html";
    const v1Url = `data:${mediaType},v1`;
    const v2Url = `data:${mediaType},v2`;
    if (!isPdf) {
      state.file = {
        relativePath,
        contents: "<h1>v1</h1>",
        byteLength: 11,
        truncated: false,
      };
    }
    const seenRevisions: Array<string | null | undefined> = [];
    state.assetUrlForRevision = (revision) => {
      seenRevisions.push(revision);
      const refreshed = revision !== workspaceMutationId;
      return {
        _tag: "Success",
        url: refreshed ? v2Url : v1Url,
        expiresAt: Number.MAX_SAFE_INTEGER,
        ...(withFileRevision ? { fileRevision: refreshed ? "rev-2" : "rev-1" } : {}),
      };
    };

    await using screen = await render(filePreview(relativePath, workspaceMutationId));
    const shownIframeSrc = () =>
      screen.container.querySelector('iframe:not([aria-hidden="true"])')?.getAttribute("src");
    await vi.waitFor(() => expect(shownIframeSrc()?.startsWith(v1Url)).toBe(true));

    await userEvent.click(screen.getByRole("button", { name: "Refresh workspace files" }));

    await vi.waitFor(() => expect(shownIframeSrc()?.startsWith(v2Url)).toBe(true));
    expect(seenRevisions.at(-1)).not.toBe(workspaceMutationId);
    if (isPdf) expect(state.fileRefresh).not.toHaveBeenCalled();
    else expect(state.fileRefresh).toHaveBeenCalledOnce();
  });

  it("opens HTML files in source view by default and toggles to rendered preview", async () => {
    using _settings = setup();
    await getSyntaxHighlighterPromise("html");
    state.file = {
      relativePath: "page.html",
      contents: "<h1>Hello HTML</h1>\n",
      byteLength: 20,
      truncated: false,
    };
    state.assetUrl = {
      _tag: "Success",
      url: "data:text/html,<h1>Hello HTML</h1>",
      expiresAt: Number.MAX_SAFE_INTEGER,
      fileRevision: "rev-1",
    };

    await using screen = await render(filePreview("page.html"));
    const editor = () =>
      screen.container
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector<HTMLElement>('[data-content][contenteditable="true"]');
    const iframe = () => screen.container.querySelector('iframe:not([aria-hidden="true"])');

    await vi.waitFor(() => expect(editor()?.textContent).toContain("Hello HTML"));
    expect(iframe()).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Show rendered page" }));
    await vi.waitFor(() => expect(iframe()).not.toBeNull());
    expect(localStorage.getItem("t3code.renderBrowserFile")).toBe("true");

    await userEvent.click(screen.getByRole("button", { name: "Show HTML source" }));
    await vi.waitFor(() => expect(editor()?.textContent).toContain("Hello HTML"));
    expect(iframe()).toBeNull();
    expect(localStorage.getItem("t3code.renderBrowserFile")).toBe("false");
  });
});

describe("rendered Markdown select all", () => {
  it("copies the whole chunked file with its own line endings", async () => {
    using _settings = setup();
    const contents = `first\r\r# ${"x\r\r# ".repeat(2_000)}end`;
    await using _screen = await render(
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        {markdownPreview(false, contents, "cr.md")}
      </div>,
    );
    const firstChunk = await vi.waitFor(() => {
      const first = document.querySelector("h1");
      expect(first).not.toBeNull();
      return first!;
    });
    await userEvent.click(firstChunk);
    await userEvent.keyboard(
      isMacPlatform(navigator.platform) ? "{Meta>}a{/Meta}" : "{Control>}a{/Control}",
    );
    let copied: string | undefined;
    const read = (event: ClipboardEvent) => {
      copied = event.clipboardData?.getData("text/plain");
    };
    window.addEventListener("copy", read);
    using _listener = { [Symbol.dispose]: () => window.removeEventListener("copy", read) };
    document.execCommand("copy");
    expect(copied).toBe(contents);
  });
});

describe("rendered Markdown fragment links", () => {
  it("scrolls to a heading in a piece the list has not mounted yet", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    const sections = Array.from(
      { length: 40 },
      (_, index) => `## Part ${index}\n\n${"Words. ".repeat(80)}`,
    );
    const contents = `[Jump](#bottom-section) [Missing](#other-pane)\n\n## Setup\n\n${sections.join("\n\n")}\n\n## Bottom Section\n\n<a id="setup">Explicit</a> [Back](#setup-1)\n`;
    await using screen = await render(
      <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
        <div id="user-content-other-pane">Other pane</div>
        {markdownPreview(false, contents, "long.md")}
      </div>,
    );
    const link = screen.getByRole("link", { name: "Jump" });
    await expect.element(link).toBeVisible();
    expect(document.getElementById("user-content-bottom-section")).toBeNull();
    const other = vi.spyOn(screen.getByText("Other pane").element(), "scrollIntoView");
    await userEvent.click(screen.getByRole("link", { name: "Missing" }));
    expect(other).not.toHaveBeenCalled();
    await userEvent.click(link);
    await expect.element(screen.getByRole("heading", { name: "Bottom Section" })).toBeInViewport();
    // The later explicit id="setup" takes the slug, so the earlier heading is setup-1.
    await userEvent.click(screen.getByRole("link", { name: "Back" }));
    await expect.element(screen.getByRole("heading", { name: "Setup" })).toBeInViewport();
  });
});

describe("rendered Markdown relative images", () => {
  it.each([["2026-11-23T14:05/README.md", "/workspace/2026-11-23T14:05/diagram.png"]])(
    "resolves relative images in %s against its folder",
    async (relativePath, expectedPath) => {
      using _settings = setup();
      await using _screen = await render(
        markdownPreview(false, "![diagram](diagram.png)\n", relativePath),
      );
      await vi.waitFor(() => expect(state.assetResources).not.toHaveLength(0));
      expect(state.assetResources).toContainEqual(
        expect.objectContaining({ _tag: "media-file", path: expectedPath }),
      );
    },
  );
});

describe("source file highlight quoting", () => {
  it("quotes a multi-line highlighted selection into the composer and opens comment form from the context menu", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("typescript");
    const quoteThread = {
      environmentId,
      threadId: ThreadId.make("quote-highlight-thread"),
    };
    const contents = [
      "const alpha = 1;",
      "const beta = 2;",
      "const gamma = 3;",
      "const delta = 4;",
    ].join("\n");
    state.file = {
      relativePath: "src/sample.ts",
      contents,
      byteLength: contents.length,
      truncated: false,
    };

    await using screen = await render(
      <div style={{ height: 500, width: 800, display: "flex", flexDirection: "column" }}>
        {filePreview("src/sample.ts", null, null, quoteThread)}
      </div>,
    );

    const root = await vi.waitFor(() => {
      const shadowRoot = screen.container.querySelector("diffs-container")?.shadowRoot;
      expect(shadowRoot?.querySelector("[data-content]")).not.toBeNull();
      return shadowRoot!;
    });
    const firstLine = root.querySelector<HTMLElement>('[data-line="1"]')!;
    await userEvent.click(firstLine);
    await vi.waitFor(() => {
      expect(deepActiveElement()?.matches("[data-content]")).toBe(true);
      expect(root.querySelector("[data-caret]")).not.toBeNull();
    });

    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{ArrowRight}{/Shift}");
    expect(document.querySelector("[data-file-selection-toolbar]")).toBeNull();
    await userEvent.click(firstLine, { button: "right" });
    await page.getByRole("menuitem", { name: "Quote", exact: true }).click();

    await vi.waitFor(() => {
      const comments =
        useComposerDraftStore.getState().getComposerDraft(quoteThread)?.reviewComments ?? [];
      expect(comments).toHaveLength(1);
      expect(comments[0]).toMatchObject({
        filePath: "src/sample.ts",
        sectionId: "file:src/sample.ts",
        sectionTitle: "File excerpt",
        rangeLabel: "L1 to L3",
        text: "",
        fenceLanguage: "ts",
        diff: "const alpha = 1;\nconst beta = 2;\nconst gamma = 3;",
      });
    });
    await vi.waitFor(() =>
      expect(document.querySelector("[data-file-selection-toolbar]")).toBeNull(),
    );

    // Highlight again and click Comment -> inline form exposes zero-note Quote action.
    await userEvent.click(firstLine);
    await vi.waitFor(() => {
      expect(deepActiveElement()?.matches("[data-content]")).toBe(true);
      expect(root.querySelector("[data-caret]")).not.toBeNull();
    });
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowRight}{/Shift}");
    expect(document.querySelector("[data-file-selection-toolbar]")).toBeNull();
    await userEvent.click(firstLine, { button: "right" });
    await page.getByRole("menuitem", { name: "Comment", exact: true }).click();

    const inlineQuoteButton = await vi.waitFor(() => {
      const annotation = screen.container.querySelector("[data-diff-comment-annotation]");
      expect(annotation).not.toBeNull();
      const button = Array.from(annotation!.querySelectorAll("button")).find(
        (candidate) => candidate.textContent?.trim() === "Quote",
      );
      expect(button).toBeDefined();
      return button!;
    });
    await userEvent.click(inlineQuoteButton);
    await vi.waitFor(() => {
      const comments =
        useComposerDraftStore.getState().getComposerDraft(quoteThread)?.reviewComments ?? [];
      expect(comments).toHaveLength(2);
      expect(comments[1]).toMatchObject({
        rangeLabel: "L1 to L2",
        sectionTitle: "File excerpt",
        text: "",
      });
      expect(screen.container.querySelector("[data-diff-comment-annotation]")).toBeNull();
    });
  });

  it("clears the selection on Escape and when the file reloads from disk", async () => {
    using _settings = setup();
    using _style = installAppStyles();
    await getSyntaxHighlighterPromise("typescript");
    const dismissThread = {
      environmentId,
      threadId: ThreadId.make("quote-dismiss-thread"),
    };
    const renderFile = (contents: string) => {
      state.file = {
        relativePath: "src/dismiss.ts",
        contents,
        byteLength: contents.length,
        truncated: false,
      };
      return (
        <div className="flex h-[500px] w-[800px] flex-col">
          {filePreview("src/dismiss.ts", null, null, dismissThread)}
        </div>
      );
    };

    await using screen = await render(renderFile("const one = 1;\nconst two = 2;\n"));
    const root = await vi.waitFor(() => {
      const shadowRoot = screen.container.querySelector("diffs-container")?.shadowRoot;
      expect(shadowRoot?.querySelector("[data-content]")).not.toBeNull();
      return shadowRoot!;
    });
    const firstLine = root.querySelector<HTMLElement>('[data-line="1"]')!;
    await userEvent.click(firstLine);
    await vi.waitFor(() => {
      expect(deepActiveElement()?.matches("[data-content]")).toBe(true);
      expect(root.querySelector("[data-caret]")).not.toBeNull();
    });

    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowRight}{/Shift}");
    await vi.waitFor(() => expect(root.querySelector("[data-selection-range]")).not.toBeNull());

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(root.querySelector("[data-selection-range]")).toBeNull());

    await userEvent.click(firstLine);
    await vi.waitFor(() => {
      expect(deepActiveElement()?.matches("[data-content]")).toBe(true);
      expect(root.querySelector("[data-caret]")).not.toBeNull();
    });
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowRight}{/Shift}");
    await vi.waitFor(() => expect(root.querySelector("[data-selection-range]")).not.toBeNull());

    await screen.rerender(renderFile("const one = 10;\nconst two = 20;\n"));
    await vi.waitFor(() => expect(root.querySelector("[data-selection-range]")).toBeNull());
  });
});

describe("live mirror reading anchor", () => {
  it.each([false, true])(
    "keeps the visible line anchored across edits above and below the viewport (wordWrap=%s)",
    async (wordWrap) => {
      using _settings = setup();
      using _style = installAppStyles();
      await getSyntaxHighlighterPromise("typescript");
      const { default: ReadOnlySourcePreview } = await import("./ReadOnlySourcePreview");
      const lines = Array.from(
        { length: 1200 },
        (_, i) => `const num${i} = sequence(${"index, ".repeat(i % 13)}${i});`,
      );
      const renderPane = (rows: string[]) => (
        <div style={{ display: "flex", width: 322, height: 327 }}>
          <ReadOnlySourcePreview name="test.ts" text={rows.join("\n")} wordWrap={wordWrap} mirror />
        </div>
      );
      await using screen = await render(renderPane(lines));
      const root = () => screen.container.querySelector("diffs-container")?.shadowRoot;
      const scroll = screen.container.querySelector<HTMLElement>(".file-preview-virtualizer")!;
      const thumb = () => screen.container.querySelector<HTMLElement>("[data-source-map] > div")!;
      const firstRow = () =>
        Array.from(root()!.querySelectorAll<HTMLElement>("[data-line]")).find(
          (node) => node.getBoundingClientRect().bottom > scroll.getBoundingClientRect().top + 1,
        )!;
      const anchorName = () => firstRow()?.textContent?.match(/num\d+/)?.[0];
      const anchorIndex = () => Number(anchorName()?.slice(3) ?? Number.NaN);
      const anchorLine = () => Number(firstRow()?.dataset.line ?? Number.NaN);
      const anchorOffset = () =>
        Math.round(firstRow().getBoundingClientRect().top - scroll.getBoundingClientRect().top);

      await vi.waitFor(() => {
        expect(anchorName()).toBe("num0");
        expect(thumb().style.transform).toContain("translateY");
      });

      const inserted = Array.from({ length: 60 }, (_, i) => `const inserted${i} = foo();`);
      for (const place of ["middle", "end"] as const) {
        const prevTransform = thumb().style.transform;
        // The number of wrapped rows depends on the available width beside the minimap.
        scroll.scrollTop = place === "end" ? scroll.scrollHeight : scroll.scrollHeight / 3;
        await vi.waitFor(() => {
          expect(anchorIndex()).toBeGreaterThanOrEqual(place === "end" ? 1100 : 80);
          expect(thumb().style.transform).not.toBe(prevTransform);
        });
        const original = anchorName();
        const originalLine = anchorLine();
        const originalOffset = anchorOffset();
        expect(original).toBeTruthy();

        const steps: ReadonlyArray<readonly [string[], number]> = [
          [[...inserted, ...lines], originalLine + inserted.length],
          [lines, originalLine],
          [lines.slice(45), originalLine - 45],
          [lines, originalLine],
          [[...lines, ...inserted], originalLine],
          [lines, originalLine],
        ];
        for (const [version, expectedLine] of steps) {
          await screen.rerender(renderPane(version));
          await vi.waitFor(() => {
            expect(anchorLine()).toBe(expectedLine);
            expect(anchorName()).toBe(original);
            expect(Math.abs(anchorOffset() - originalOffset)).toBeLessThanOrEqual(1);
          });
        }
      }
    },
  );
});
