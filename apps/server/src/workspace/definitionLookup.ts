// oxlint-disable effecttsgo/node-builtin-import -- vscode-jsonrpc requires the child process's Node streams and file URLs.
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import * as NodeSea from "node:sea";
import * as NodeURL from "node:url";
import { definitionLanguage, definitionNameAt } from "@t3tools/shared/definitionLanguage";
import type { ProjectDefinitionInput, ProjectDefinitionResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import type ts from "typescript";
import { createMessageConnection } from "vscode-jsonrpc/node.js";

import { isWithinRoot } from "./KnownWorkspaces.ts";
import type { WorkspaceEntries, WorkspaceEntriesError } from "./WorkspaceEntries.ts";

const servers = {
  cpp: [
    "clangd",
    "--background-index=false",
    "--clang-tidy=false",
    "--enable-config=false",
    "-j=2",
  ],
  swift: ["sourcekit-lsp"],
  go: ["gopls"],
  rust: ["rust-analyzer"],
  ruby: ["ruby-lsp"],
  lua: ["lua-language-server"],
  php: ["intelephense", "--stdio"],
  shell: ["bash-language-server", "start"],
  dart: ["dart", "language-server", "--protocol=lsp"],
  zig: ["zls"],
} as const;
type Language = "python" | "typescript" | keyof typeof servers;
const clangLanguages: Record<string, string> = {
  c: "c",
  m: "objective-c",
  mm: "objective-cpp",
  cu: "cuda-cpp",
  cuh: "cuda-cpp",
};
type Range = { start: { line: number; character: number } };
type Location = { uri: string; range: Range } | { targetUri: string; targetSelectionRange: Range };

// In a single-executable build, execPath launches the T3 CLI instead of the language server.
const nodeExecutable = NodeSea.isSea() ? "node" : process.execPath;

function startTypeScript(cwd: string) {
  const entry = NodeModule.createRequire(import.meta.url)
    .resolve("typescript/lib/tsserver.js")
    .replace("/app.asar/node_modules/typescript/", "/app.asar.unpacked/node_modules/typescript/");
  const child = NodeChildProcess.fork(
    entry,
    ["--useNodeIpc", "--disableAutomaticTypingAcquisition", "--noGetErrOnBackgroundUpdate"],
    {
      cwd,
      execPath: nodeExecutable,
      execArgv: [],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  );
  let seq = 0;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
  };
  child.once("error", close);
  child.once("exit", close);
  const send = (command: string, args: object) =>
    child.send({ seq: ++seq, type: "request", command, arguments: args });
  return {
    cwd,
    close,
    get closed() {
      return closed;
    },
    async definition(input: ProjectDefinitionInput, file: string): Promise<Location[]> {
      send("open", {
        file,
        ...(input.prepareOnly ? {} : { fileContent: input.contents }),
        projectRootPath: cwd,
      });
      try {
        const request = seq + 1;
        const { promise, resolve, reject } = Promise.withResolvers<Location[]>();
        const failed = () => reject(new Error("TypeScript server stopped"));
        const receive = (message: ts.server.protocol.DefinitionResponse) => {
          if (message.type !== "response" || message.request_seq !== request) return;
          if (!message.success) return failed();
          if (input.prepareOnly) return resolve([]);
          resolve(
            (message.body ?? []).map((span) => ({
              uri: NodeURL.pathToFileURL(span.file).href,
              range: { start: { line: span.start.line - 1, character: span.start.offset - 1 } },
            })),
          );
        };
        child.on("message", receive);
        child.once("exit", failed);
        child.once("error", failed);
        try {
          if (input.prepareOnly) send("projectInfo", { file, needFileNameList: false });
          else send("definition", { file, line: input.line + 1, offset: input.character + 1 });
          return await promise;
        } finally {
          child.off("message", receive);
          child.off("exit", failed);
          child.off("error", failed);
        }
      } finally {
        if (child.connected) send("close", { file });
      }
    },
  };
}

function startServer(cwd: string, language: Language) {
  if (language === "typescript") return startTypeScript(cwd);
  const python = language === "python";
  const child = NodeChildProcess.spawn(
    python ? nodeExecutable : servers[language][0],
    python
      ? [
          // Pyright's worker needs a physical entry and adjacent typeshed files.
          NodeModule.createRequire(import.meta.url)
            .resolve("pyright/langserver.index.js")
            .replace("/app.asar/node_modules/pyright/", "/app.asar.unpacked/node_modules/pyright/"),
          "--stdio",
        ]
      : servers[language].slice(1),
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
      // A missing executable emits ENOENT asynchronously. Do not write to its dead pipe.
      if (!child.pid || closed) throw new Error("Language server unavailable");
      if (!initialized) {
        await rpc.sendRequest("initialize", {
          processId: process.pid,
          rootUri: NodeURL.pathToFileURL(cwd).href,
          capabilities: {
            general: { positionEncodings: ["utf-16"] },
            textDocument: { definition: { linkSupport: true } },
          },
        });
        await rpc.sendNotification("initialized", {});
        initialized = true;
      }
      const textDocument = { uri: NodeURL.pathToFileURL(absolutePath).href };
      await rpc.sendNotification("textDocument/didOpen", {
        textDocument: {
          ...textDocument,
          languageId:
            language === "cpp"
              ? (clangLanguages[
                  absolutePath.slice(absolutePath.lastIndexOf(".") + 1).toLowerCase()
                ] ?? "cpp")
              : language === "shell"
                ? "shellscript"
                : language,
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
          // A preview must never evict another workspace or start a system language server.
          if (input.prepareOnly && (language !== "typescript" || (server && !server.closed)))
            return "notFound";
          clearTimeout(idle);
          if (!server || server.closed || server.cwd !== input.cwd) {
            dispose();
            server = startServer(input.cwd, language);
          }
          signal.addEventListener("abort", dispose, { once: true });
          try {
            const matches = await server.definition(input, absolutePath);
            for (const match of matches) {
              const uri = "targetUri" in match ? match.targetUri : match.uri;
              if (!uri.startsWith("file:")) continue;
              const target = NodeURL.fileURLToPath(uri);
              if (!isWithinRoot(path, target, input.cwd)) continue;
              const { line, character } = (
                "targetUri" in match ? match.targetSelectionRange : match.range
              ).start;
              if (!Number.isSafeInteger(line) || line < 0) continue;
              return {
                relativePath: path.relative(input.cwd, target),
                line: line + 1,
                character: Number.isSafeInteger(character) && character >= 0 ? character : 0,
              };
            }
            return "notFound";
          } finally {
            signal.removeEventListener("abort", dispose);
            const idleMs = input.prepareOnly ? 20_000 : 90_000;
            // oxlint-disable-next-line effecttsgo/global-timers-in-effect -- an unrefed idle timer must not keep the CLI process alive
            if (!signal.aborted) idle = setTimeout(dispose, idleMs).unref();
          }
        },
        catch: () => "unavailable" as const,
      }).pipe(
        Effect.timeout("12 seconds"),
        Effect.tapError(() => Effect.sync(dispose)),
        lock.withPermits(1),
      );
  });
  const slots = new Map<string, Effect.Success<ReturnType<typeof makeSlot>>>();
  for (const language of ["python", "typescript", ...Object.keys(servers)] as Language[]) {
    slots.set(language, yield* makeSlot(language));
  }
  return Effect.fnUntraced(function* (input: ProjectDefinitionInput, absolutePath: string) {
    // clangd canonicalizes paths, including /var → /private/var on macOS.
    const cwd = yield* fs.realPath(input.cwd);
    const source = yield* fs.realPath(absolutePath);
    if (!isWithinRoot(path, source, cwd)) return "unavailable" as const;
    const language = definitionLanguage(source);
    const lookup = language && slots.get(language);
    if (!lookup) return "unavailable" as const;
    return yield* lookup({ ...input, cwd }, source).pipe(
      Effect.orElseSucceed(() => "unavailable" as const),
    );
  });
});

// With no server, require one unambiguous declaration, never a plain text occurrence.
const declarations: Partial<Record<NonNullable<ReturnType<typeof definitionLanguage>>, RegExp>> = {
  go: /^\s*(?:func\s+(?:\([^)]*\)\s*)?|(?:type|var|const)\s+)(\p{ID_Continue}+)/u,
  rust: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:fn|struct|trait|enum|type|mod|const|static)\s+(\p{ID_Continue}+)/u,
  swift:
    /^\s*(?:(?:public|private|internal|static|final|open|override)\s+)*(?:func|class|struct|enum|protocol|actor|typealias|var|let)\s+(\p{ID_Continue}+)/u,
  kotlin:
    /^\s*(?:(?:public|private|internal|open|override|data|suspend|inline)\s+)*(?:class|fun|interface|object|val|var)\s+(\p{ID_Continue}+)/u,
  scala:
    /^\s*(?:(?:final|private|override|case|sealed)\s+)*(?:def|class|object|trait|val|var)\s+(\p{ID_Continue}+)/u,
  php: /^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*(?:class|interface|function|trait|enum|const)\s+(\p{ID_Continue}+)/u,
  ruby: /^\s*(?:class|module|def)\s+(?:self\.)?(\p{ID_Continue}+)/u,
  shell: /^\s*(?:function\s+([\w-]+)|([\w-]+)\s*\(\s*\)\s*(?:\{|$))/,
  lua: /^\s*(?:local\s+)?function\s+(?:\p{ID_Continue}+[.:])*(\p{ID_Continue}+)/u,
  zig: /^\s*(?:pub\s+)?(?:fn|const|var)\s+(\p{ID_Continue}+)/u,
  vue: /^\s*(?:export\s+)?(?:async\s+)?(?:function|const|let|class|interface|type)\s+([\p{ID_Continue}$]+)/u,
};
const typedDeclaration =
  /^\s*(?:(?:public|internal|private|protected|static|final|virtual|async|abstract|sealed|override|partial|synchronized)\s+)*(?:class|interface|enum|struct|record|[\p{ID_Continue}.]+(?:<[^>]+>)?(?:\[\])?\??(?=\s+\p{ID_Continue}+\s*\())\s+(\p{ID_Continue}+)/u;
export const findDeclaration = Effect.fnUntraced(function* (
  input: ProjectDefinitionInput,
  search: WorkspaceEntries["Service"]["searchContents"],
): Effect.fn.Return<ProjectDefinitionResult, WorkspaceEntriesError> {
  const language = definitionLanguage(input.relativePath);
  const pattern =
    language === "java" || language === "csharp" || language === "dart"
      ? typedDeclaration
      : language && declarations[language];
  if (!pattern || !language) return "unavailable";
  const lines = input.contents.split("\n");
  const token = definitionNameAt(lines[input.line], input.character, language);
  if (!token) return "notFound";
  const { name } = token;
  const declarationOffset = (line: string) => {
    if (/^\s*(?:return|throw|new|await|yield|case)\b/.test(line)) return;
    const match = pattern.exec(line);
    if (match && (match[1] === name || match[2] === name)) return match[0].lastIndexOf(name);
  };
  const matches = yield* search({
    cwd: input.cwd,
    query: name,
    caseSensitive: true,
    wholeWord: true,
    useRegex: false,
    limit: 200,
  });
  if (matches.truncated) return "notFound";
  let target: ProjectDefinitionResult = "notFound";
  for (const entry of matches.matches) {
    if (entry.path === input.relativePath || definitionLanguage(entry.path) !== language) continue;
    const character = declarationOffset(entry.lineContent);
    if (character === undefined) continue;
    if (target !== "notFound") return "notFound";
    target = { relativePath: entry.path, line: entry.lineNumber, character };
  }
  for (const [i, line] of lines.entries()) {
    const character = declarationOffset(line);
    if (character === undefined) continue;
    if (target !== "notFound") return "notFound";
    target = { relativePath: input.relativePath, line: i + 1, character };
  }
  return target;
});
