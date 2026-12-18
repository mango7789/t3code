// oxlint-disable effecttsgo/node-builtin-import -- vscode-jsonrpc requires the child process's Node streams and file URLs.
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
import type { ProjectDefinitionInput, ProjectDefinitionResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import { createMessageConnection } from "vscode-jsonrpc/node.js";

import { isWithinRoot } from "./KnownWorkspaces.ts";

type Language = "python" | "cpp";
type Location = { uri: string; range: { start: { line: number } } };

function startServer(cwd: string, language: Language) {
  const python = language === "python";
  const child = NodeChildProcess.spawn(
    python ? process.execPath : "clangd",
    python
      ? [
          // Pyright's worker needs a physical entry and adjacent typeshed files.
          NodeModule.createRequire(import.meta.url)
            .resolve("pyright/langserver.index.js")
            .replace("/app.asar/node_modules/pyright/", "/app.asar.unpacked/node_modules/pyright/"),
          "--stdio",
        ]
      : ["--background-index=false", "--clang-tidy=false", "--enable-config=false", "-j=2"],
    {
      cwd,
      stdio: ["pipe", "pipe", "ignore"],
      env: python ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env,
    },
  );
  const rpc = createMessageConnection(child.stdout, child.stdin);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    rpc.dispose();
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
  };
  child.once("error", close);
  child.once("exit", close);
  child.stdin.on("error", close);
  rpc.onClose(close);
  rpc.listen();
  let initialized = false;
  let version = 0;
  return {
    cwd,
    close,
    get closed() {
      return closed;
    },
    async definition(input: ProjectDefinitionInput, absolutePath: string) {
      if (!initialized) {
        await rpc.sendRequest("initialize", {
          processId: process.pid,
          rootUri: NodeURL.pathToFileURL(cwd).href,
          capabilities: { general: { positionEncodings: ["utf-16"] } },
        });
        await rpc.sendNotification("initialized", {});
        initialized = true;
      }
      const textDocument = { uri: NodeURL.pathToFileURL(absolutePath).href };
      await rpc.sendNotification("textDocument/didOpen", {
        textDocument: {
          ...textDocument,
          languageId: language,
          version: ++version,
          text: input.contents,
        },
      });
      try {
        const result = await rpc.sendRequest<Location | Location[] | null>(
          "textDocument/definition",
          {
            textDocument,
            position: { line: input.line, character: input.character },
          },
        );
        return Array.isArray(result) ? result : result ? [result] : [];
      } finally {
        if (!closed) await rpc.sendNotification("textDocument/didClose", { textDocument });
      }
    },
  };
}

// Keep at most one warm process per language. Serialize open/request/close so
// two clients looking at different drafts of the same URI never share text.
export const makeDefinitionLookup = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const makeSlot = Effect.fnUntraced(function* (language: Language) {
    const lock = yield* Semaphore.make(1);
    let server: ReturnType<typeof startServer> | undefined;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const dispose = () => {
      clearTimeout(idle);
      server?.close();
      server = undefined;
    };
    yield* Effect.addFinalizer(() => Effect.sync(dispose));
    return (input: ProjectDefinitionInput, absolutePath: string) =>
      Effect.tryPromise({
        try: async (signal): Promise<ProjectDefinitionResult> => {
          clearTimeout(idle);
          if (!server || server.closed || server.cwd !== input.cwd) {
            dispose();
            server = startServer(input.cwd, language);
          }
          signal.addEventListener("abort", dispose, { once: true });
          try {
            const matches = await server.definition(input, absolutePath);
            for (const match of matches) {
              if (!match.uri.startsWith("file:")) continue;
              const target = NodeURL.fileURLToPath(match.uri);
              if (!isWithinRoot(path, target, input.cwd)) continue;
              return {
                relativePath: path.relative(input.cwd, target),
                line: match.range.start.line + 1,
              };
            }
            return "notFound";
          } finally {
            signal.removeEventListener("abort", dispose);
            // oxlint-disable-next-line effecttsgo/global-timers-in-effect -- an unrefed idle timer must not keep the CLI process alive
            if (!signal.aborted) idle = setTimeout(dispose, 90_000).unref();
          }
        },
        catch: () => "unavailable" as const,
      }).pipe(
        Effect.timeout("12 seconds"),
        Effect.tapError(() => Effect.sync(dispose)),
        lock.withPermits(1),
      );
  });
  const python = yield* makeSlot("python");
  const cpp = yield* makeSlot("cpp");
  return Effect.fnUntraced(function* (input: ProjectDefinitionInput, absolutePath: string) {
    // clangd canonicalizes paths, including /var → /private/var on macOS.
    const cwd = yield* fs.realPath(input.cwd);
    const source = yield* fs.realPath(absolutePath);
    if (!isWithinRoot(path, source, cwd)) return "unavailable" as const;
    if (/\.pyi?$/i.test(source)) return yield* python({ ...input, cwd }, source);
    if (/\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|ipp|tpp|inl)$/i.test(source))
      return yield* cpp({ ...input, cwd }, source);
    return "unavailable" as const;
  });
});
