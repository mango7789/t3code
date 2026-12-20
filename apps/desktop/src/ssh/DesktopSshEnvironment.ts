import type {
  DesktopDiscoveredSshHost,
  DesktopSshFilePreview,
  DesktopSshEnvironmentBootstrap,
  DesktopSshEnvironmentTarget,
  DesktopSshEnvironmentEnsureOptions,
} from "@t3tools/contracts";
import { CLI_RELEASE_BASE_URL_ENV } from "@t3tools/shared/cliRelease";
import * as NetService from "@t3tools/shared/Net";
import * as SshAuth from "@t3tools/ssh/auth";
import { resolveSshTarget, runSshCommand, shellSingleQuote } from "@t3tools/ssh/command";
import { discoverSshHosts } from "@t3tools/ssh/config";
import {
  SshCommandError,
  SshHostDiscoveryError,
  SshInvalidTargetError,
  SshLaunchError,
  SshPairingError,
  SshPasswordPromptError,
  SshReadinessError,
} from "@t3tools/ssh/errors";
import * as SshTunnel from "@t3tools/ssh/tunnel";
import * as Context from "effect/Context";
import type * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Option from "effect/Option";
import serverPackageJson from "../../../server/package.json" with { type: "json" };

import type * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";

import * as DesktopSshPasswordPrompts from "./DesktopSshPasswordPrompts.ts";

export type DesktopSshEnvironmentRuntimeServices =
  | ChildProcessSpawner.ChildProcessSpawner
  | Digest.Digest
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | NetService.NetService;

export type DesktopSshEnvironmentOperationError =
  | SshCommandError
  | SshInvalidTargetError
  | SshLaunchError
  | SshPairingError
  | SshReadinessError
  | SshPasswordPromptError
  | NetService.NetError;

export type DesktopSshEnvironmentDiscoverError = SshHostDiscoveryError;

export class DesktopSshEnvironment extends Context.Service<
  DesktopSshEnvironment,
  {
    readonly discoverHosts: (input?: {
      readonly homeDir?: string;
    }) => Effect.Effect<readonly DesktopDiscoveredSshHost[], DesktopSshEnvironmentDiscoverError>;
    readonly readPreview: (
      target: DesktopDiscoveredSshHost,
      path: string,
      directoryPage?: number,
      definition?: string,
    ) => Effect.Effect<DesktopSshFilePreview>;
    readonly resolveHost: (
      alias: string,
    ) => Effect.Effect<DesktopSshEnvironmentTarget, SshCommandError | SshInvalidTargetError>;
    readonly ensureEnvironment: (
      target: DesktopSshEnvironmentTarget,
      options?: DesktopSshEnvironmentEnsureOptions,
    ) => Effect.Effect<DesktopSshEnvironmentBootstrap, DesktopSshEnvironmentOperationError>;
    readonly finishTunnelClaim: (claim: string, retain: boolean) => Effect.Effect<void>;
    readonly disconnectEnvironment: (
      target: DesktopSshEnvironmentTarget,
    ) => Effect.Effect<void, DesktopSshEnvironmentOperationError>;
    readonly closeAllTunnels: Effect.Effect<void>;
  }
>()("@t3tools/desktop/ssh/DesktopSshEnvironment") {}

export interface DesktopSshEnvironmentLayerOptions {
  readonly resolveCliRunner?: Effect.Effect<SshTunnel.RemoteT3RunnerOptions>;
  readonly resolveLauncherId?: Effect.Effect<string | null>;
}

export const resolveDesktopSshCliRunner = (
  environment: DesktopEnvironment.DesktopEnvironment["Service"],
  env: NodeJS.ProcessEnv,
): SshTunnel.RemoteT3RunnerOptions => {
  const devRemoteEntryPath = Option.getOrUndefined(environment.devRemoteT3ServerEntryPath);
  if (environment.isDevelopment && devRemoteEntryPath !== undefined) {
    return {
      nodeScriptPath: devRemoteEntryPath,
      nodeEngineRange: serverPackageJson.engines.node,
    };
  }
  const releaseBaseUrl = env[CLI_RELEASE_BASE_URL_ENV]?.trim() || undefined;
  return {
    archiveVersion: environment.appVersion,
    ...(releaseBaseUrl === undefined ? {} : { releaseBaseUrl }),
  };
};

// Remote servers record this ID as their owner, so it has to outlive restarts,
// updates and edits to a saved connection. Without a stored one there is none.
export const readOrCreateLauncherId = Effect.fn("desktop.ssh.readOrCreateLauncherId")(
  function* (filePath: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const random = yield* SecureRandom.SecureRandom;
    // Any other read failure may hide a stored ID, which a new one would overwrite.
    const stored = yield* fileSystem.readFileString(filePath).pipe(
      Effect.catchIf(
        (cause) => cause.reason._tag === "NotFound",
        () => Effect.succeed(""),
      ),
    );
    if (/^[0-9a-f]{32}$/u.test(stored.trim())) return stored.trim();
    const launcherId = (yield* random.uuidV4()).replace(/-/g, "");
    yield* fileSystem.writeFileString(filePath, `${launcherId}\n`);
    return launcherId;
  },
  Effect.orElseSucceed(() => null),
);

function discoverDesktopSshHostsEffect(input?: { readonly homeDir?: string }) {
  return discoverSshHosts(input ?? {});
}

const isSshPasswordPromptError = Schema.is(SshPasswordPromptError);

export function isDesktopSshPasswordPromptCancellation(
  error: unknown,
): error is SshPasswordPromptError {
  return (
    isSshPasswordPromptError(error) &&
    DesktopSshPasswordPrompts.isDesktopSshPasswordPromptCancellation(error.cause)
  );
}

function unexpectedPasswordPromptError(error: never): never {
  throw new Error(`Unhandled desktop SSH password prompt error: ${String(error)}`);
}

function toSshPasswordPromptError(
  cause: DesktopSshPasswordPrompts.DesktopSshPasswordPromptRequestError,
): SshPasswordPromptError {
  let message: string;
  switch (cause._tag) {
    case "DesktopSshPromptRequestIdGenerationError":
      message = "Secure randomness is unavailable.";
      break;
    case "DesktopSshPromptWindowUnavailableError":
    case "DesktopSshPromptPresentationError":
      message = "T3 Code window is not available for SSH authentication.";
      break;
    case "DesktopSshPromptTimedOutError":
      message = `SSH authentication timed out for ${cause.destination}.`;
      break;
    case "DesktopSshPromptCancelledError":
      message = `SSH authentication cancelled for ${cause.destination}.`;
      break;
    case "DesktopSshPromptWindowClosedError":
      message = "SSH authentication was cancelled because the app window closed.";
      break;
    case "DesktopSshPromptServiceStoppedError":
      message = "SSH password prompt service stopped.";
      break;
    default:
      return unexpectedPasswordPromptError(cause);
  }
  return new SshPasswordPromptError({ message, cause });
}

const makePasswordPrompt = (
  prompts: DesktopSshPasswordPrompts.DesktopSshPasswordPrompts["Service"],
): SshAuth.SshPasswordPrompt["Service"] => ({
  isAvailable: true,
  request: (request: SshAuth.SshPasswordRequest) =>
    prompts.request(request).pipe(Effect.mapError(toSshPasswordPromptError)),
});

// A single user-triggered lookup, limited to the source and its direct quoted headers.
// No project commands, recursive search, background index or elevated reads.
const cppDefinition = String.raw`import os, re, stat, sys
source, name = (sys.stdin.buffer.readline().rstrip(b"\n") for _ in range(2))
base = os.path.dirname(source)
def read(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_NOCTTY)
        with os.fdopen(fd, "rb") as f:
            info = os.fstat(fd)
            if stat.S_ISREG(info.st_mode) and info.st_size <= 1048576:
                return f.read(1048576)
    except OSError:
        pass
    return b""
body = read(source)
files = {source: body}
root = os.path.realpath(base)
for header in re.findall(rb'^[ \t]*#[ \t]*include[ \t]*"([\w.+/-]+)"', body, re.M):
    if header.startswith(b"/") or b".." in header.split(b"/"):
        continue
    if len(files) >= 17:
        sys.exit(0)
    path = os.path.normpath(os.path.join(base, header))
    if os.path.commonpath([root, os.path.realpath(path)]) == root:
        files[path] = read(path)
symbol = re.escape(name)
decl = re.compile(rb"^(?:(?:class|struct|enum|union|using|namespace)\s+" + symbol + rb"\b|(?:[\w:<>,*&~]+\s+)+(?:\w+::)*" + symbol + rb"\s*\()")
hits = []
for path, data in files.items():
    if name not in data or b"\0" in data:
        continue
    for number, line in enumerate(data.split(b"\n"), 1):
        line = line.strip()
        if name not in line or re.match(rb"(?:return|throw|new|if|while|else|for|case|delete)\b", line):
            continue
        if decl.match(line):
            hits.append((path, number))
            if len(hits) > 1:
                sys.exit(0)
if not hits:
    sys.exit(0)
path, number = hits[0]
sys.stdout.buffer.write(str(number).encode() + b"\nf" + path + b"\0" + files[path])`;

export const readSshPreview = Effect.fnUntraced(function* (
  target: DesktopDiscoveredSshHost,
  path: string,
  directoryPage?: number,
  definition?: string,
): Effect.fn.Return<
  DesktopSshFilePreview,
  never,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> {
  if (!/^~?\/[^\x00-\x1f\x7f]*$/u.test(path) || path.split("/").includes(".."))
    return { kind: "error", code: "read-failed" };
  if (
    definition !== undefined &&
    (!/^[a-zA-Z_]\w{0,127}$/u.test(definition) ||
      !path.startsWith("/") ||
      directoryPage !== undefined)
  )
    return { kind: "error", code: "read-failed" };
  const limit = 1024 * 1024;
  const pageSize = 200;
  // Resolve HOME as the SSH login user. Return the actual path and type with the first page.
  const script = `IFS= read -r file || exit 1
case "$file" in "~/"*)
  case "$HOME" in /*) file="\${HOME%/}/\${file#*/}" ;; *) exit 1 ;; esac
esac
case "$file" in /*) ;; *) exit 1 ;; esac
if test -d "$file"; then
  cd "$file" && test -r . && test -x . || exit 1
  printf 'd%s\\000' "$file"
else
  ${directoryPage === undefined ? "" : "exit 1"}
  if test -f "$file"; then
    test -r "$file" || exit 77
    printf 'f%s\\000' "$file"
    exec head -c ${limit + 1} < "$file"
  fi
  dir=\${file%/*}
  while test -n "$dir"; do
    if test -d "$dir" && ! test -x "$dir"; then exit 77; fi
    dir=\${dir%/*}
  done
  exit 1
fi
skip=${(directoryPage ?? 0) * pageSize}
count=0
for file in ./* ./.[!.]* ./..?*; do
  if test -d "$file"; then kind=d; elif test -f "$file"; then kind=f; else continue; fi
  if test "$skip" -gt 0; then skip=$((skip-1)); continue; fi
  printf '%s%s\\000' "$kind" "$file"
  count=$((count+1))
  if test "$count" -gt ${pageSize}; then break; fi
done`;
  const run = (remoteCommandArgs: string[]) =>
    runSshCommand(target, {
      preHostArgs: ["-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no"],
      remoteCommandArgs,
      stdin: definition ? path + "\n" + definition + "\n" : path + "\n",
      timeoutMs: 15000,
      privateOutput: true,
    }).pipe(Effect.result);
  let result = yield* run(
    definition
      ? ["/usr/bin/python3", "-I", "-S", "-B", "-c", shellSingleQuote(cppDefinition)]
      : ["sh", "-c", shellSingleQuote(script)],
  );
  if (
    Result.isFailure(result) &&
    result.failure._tag === "SshCommandError" &&
    result.failure.exitCode === 77 &&
    definition === undefined &&
    directoryPage === undefined &&
    target.source === "ssh-config" &&
    path.startsWith("/") &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(path) &&
    !/^\/(?:dev|proc|sys)(?:\/|$)/u.test(path) &&
    path
      .split("/")
      .slice(1)
      .every((part) => part && part !== "." && part !== "..")
  ) {
    // Pin each directory by descriptor so a symlink swap cannot redirect the privileged read.
    const reader = `import os, stat, sys
path = sys.stdin.buffer.readline()[:-1]
parts = path.split(b"/")[1:]
parent = os.open("/", os.O_DIRECTORY)
for part in parts[:-1]:
    child = os.open(part, os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    os.close(parent)
    parent = child
fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY, dir_fd=parent)
if not stat.S_ISREG(os.fstat(fd).st_mode):
    sys.exit(1)
sys.stdout.buffer.write(b"f" + path + bytes(1))
sys.stdout.buffer.write(os.fdopen(fd, "rb").read(${limit + 1}))`;
    result = yield* run([
      "/usr/bin/sudo",
      "-n",
      "--",
      "/usr/bin/python3",
      "-I",
      "-S",
      "-B",
      "-c",
      shellSingleQuote(reader),
      "2>/dev/null",
    ]);
  }
  if (Result.isFailure(result)) return { kind: "error", code: "read-failed" };
  const output = result.success.stdout;
  const lineEnd = definition ? output.indexOf("\n") : -1;
  const line = definition ? Number(output.slice(0, lineEnd)) : undefined;
  if (definition && (!line || !Number.isSafeInteger(line) || line < 1))
    return { kind: "error", code: "read-failed" };
  const stdout = output.slice(lineEnd + 1);
  const separator = stdout.indexOf("\0");
  const resolved = stdout.slice(1, separator).replace(/\/+$/u, "") || "/";
  if (separator < 2 || !/^[df]/u.test(stdout) || !/^\/[^\x00-\x1f\x7f]*$/u.test(resolved))
    return { kind: "error", code: "read-failed" };
  const text = stdout.slice(separator + 1);
  if (new TextEncoder().encode(text).length > limit)
    return { kind: "error", code: "document-too-large" };
  if (stdout.startsWith("d")) {
    const records = text.split("\0").filter(Boolean);
    const entries = records.slice(0, pageSize).flatMap((record) => {
      const name = record.slice(3);
      if (
        !/^[df]\.\//u.test(record) ||
        !name ||
        name === "." ||
        name === ".." ||
        /[\\/\x00-\x1f\x7f\ufffd]/u.test(name)
      )
        return [];
      return [{ name, directory: record.startsWith("d") }];
    });
    entries.sort(
      (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name),
    );
    return {
      kind: "directory",
      host: target.alias,
      path: resolved,
      entries,
      more: records.length > pageSize,
    };
  }
  if (text.includes("\0")) return { kind: "error", code: "text-binary" };
  return { kind: "file", host: target.alias, path: resolved, text, ...(line ? { line } : {}) };
});

/** @public */
export const make = Effect.gen(function* () {
  const manager = yield* SshTunnel.SshEnvironmentManager;
  const prompts = yield* DesktopSshPasswordPrompts.DesktopSshPasswordPrompts;
  const runtimeContext = yield* Effect.context<DesktopSshEnvironmentRuntimeServices>();
  const passwordPrompt = SshAuth.SshPasswordPrompt.of(makePasswordPrompt(prompts));
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  yield* powerMonitor.onSimpleEvent("resume", () => {
    runSync(manager.markTunnelsUnverified);
  });

  return DesktopSshEnvironment.of({
    discoverHosts: Effect.fn("desktop.ssh.discoverHosts")(function* (input) {
      return yield* discoverDesktopSshHostsEffect(input);
    }, Effect.provide(runtimeContext)),
    readPreview: Effect.fn("desktop.ssh.readPreview")(function* (...args) {
      return yield* readSshPreview(...args);
    }, Effect.provide(runtimeContext)),
    resolveHost: Effect.fn("desktop.ssh.resolveHost")(function* (alias) {
      return yield* resolveSshTarget(alias.trim());
    }, Effect.provide(runtimeContext)),
    ensureEnvironment: Effect.fn("desktop.ssh.ensureEnvironment")(
      function* (target, ensureOptions) {
        return yield* manager.ensureEnvironment(target, ensureOptions);
      },
      Effect.provideService(SshAuth.SshPasswordPrompt, passwordPrompt),
      Effect.provide(runtimeContext),
    ),
    finishTunnelClaim: manager.finishTunnelClaim,
    disconnectEnvironment: Effect.fn("desktop.ssh.disconnectEnvironment")(
      function* (target) {
        return yield* manager.disconnectEnvironment(target);
      },
      Effect.provideService(SshAuth.SshPasswordPrompt, passwordPrompt),
      Effect.provide(runtimeContext),
    ),
    closeAllTunnels: manager.closeAllTunnels,
  });
});

export const layer = (options: DesktopSshEnvironmentLayerOptions = {}) =>
  Layer.effect(DesktopSshEnvironment, make).pipe(
    Layer.provide(
      SshTunnel.SshEnvironmentManager.layer({
        ...(options.resolveCliRunner === undefined
          ? {}
          : { resolveCliRunner: options.resolveCliRunner }),
        ...(options.resolveLauncherId === undefined
          ? {}
          : { resolveLauncherId: options.resolveLauncherId }),
      }),
    ),
  );
