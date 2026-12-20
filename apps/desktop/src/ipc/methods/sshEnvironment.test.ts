import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Ssh from "@t3tools/ssh/command";
import { vi } from "vite-plus/test";
import { readSshPreview } from "../../ssh/DesktopSshEnvironment.ts";
import { assert, describe, it } from "@effect/vitest";
import { SshCommandError, SshHttpBridgeError } from "@t3tools/ssh/errors";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  DesktopSshEnvironmentRequestError,
  fetchSshEnvironmentDescriptor,
} from "./sshEnvironment.ts";

function jsonResponse(request: HttpClientRequest.HttpClientRequest, body: unknown, status = 200) {
  return HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function layerHttpClient(
  handler: (
    request: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, never>,
) {
  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => handler(request)),
  );
}

describe("SSH environment IPC", () => {
  it.effect("rejects non-loopback HTTP endpoints before issuing a request", () => {
    let requestCount = 0;
    const layer = layerHttpClient((request) =>
      Effect.sync(() => {
        requestCount += 1;
        return jsonResponse(request, {});
      }),
    );

    return Effect.gen(function* () {
      const exit = yield* Effect.exit(
        fetchSshEnvironmentDescriptor.handler({
          httpBaseUrl: "http://remote.example.com:41773/",
        }),
      );
      assert(Exit.isFailure(exit));
      const failure = Cause.findErrorOption(exit.cause);
      assert(Option.isSome(failure));
      const error = failure.value;

      assert.instanceOf(error, DesktopSshEnvironmentRequestError);
      assert.instanceOf(error.cause, SshHttpBridgeError);
      assert.equal(requestCount, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("retries only permission-denied SSH files using noninteractive sudo", () =>
    Effect.gen(function* () {
      const host = {
        alias: "lab",
        hostname: "lab.test",
        username: null,
        port: null,
        source: "ssh-config" as const,
      };
      const path = "/opt/private/a 'quoted' file";
      const denied = (exitCode: number) =>
        Effect.fail(
          new SshCommandError({ command: ["ssh"], exitCode, message: "failed", stderr: "" }),
        );
      using run = vi.spyOn(Ssh, "runSshCommand").mockReturnValue(denied(77));
      for (const invalid of [
        "",
        "relative",
        "relative/file",
        "/a\nb",
        "~/../escape",
        "/opt/../private",
      ]) {
        assert.deepEqual(yield* readSshPreview(host, invalid), {
          kind: "error",
          code: "read-failed",
        });
      }
      assert.equal(run.mock.calls.length, 0);

      run.mockReturnValueOnce(
        Effect.succeed({ stdout: "d/home/dev/data/\0f./a.txt\0d./sub\0", stderr: "" }),
      );
      assert.deepEqual(yield* readSshPreview(host, "~/data/"), {
        kind: "directory",
        host: "lab",
        path: "/home/dev/data",
        more: false,
        entries: [
          { name: "sub", directory: true },
          { name: "a.txt", directory: false },
        ],
      });
      assert.equal(run.mock.calls[0]?.[1]?.stdin, "~/data/\n");
      run.mockClear();

      run.mockReturnValueOnce(
        Effect.succeed({ stdout: "118\nf/srv/Graph.h\0class Graph {};", stderr: "" }),
      );
      assert.deepEqual(yield* readSshPreview(host, "/srv/source.cpp", undefined, "Graph"), {
        kind: "file",
        host: "lab",
        path: "/srv/Graph.h",
        line: 118,
        text: "class Graph {};",
      });
      yield* readSshPreview(host, "/srv/source.cpp", undefined, "secret");
      assert.equal(run.mock.calls.length, 2);
      assert.isTrue(
        run.mock.calls.every(
          ([, options]) => options?.remoteCommandArgs?.[0] === "/usr/bin/python3",
        ),
      );
      run.mockClear();

      const file = { kind: "file", host: "lab", path, text: "sample" } as const;
      const success = Effect.succeed({ stdout: `f${path}\0${file.text}`, stderr: "" });
      run.mockReturnValueOnce(success);
      assert.deepEqual(yield* readSshPreview(host, path), file);
      assert.equal(run.mock.calls.length, 1);
      run.mockClear();

      run.mockReturnValueOnce(denied(1));
      yield* readSshPreview(host, path);
      yield* readSshPreview(host, path, 0);
      yield* readSshPreview(host, "/proc/version");
      assert.equal(run.mock.calls.length, 3);
      assert.isTrue(
        run.mock.calls.every(([, options]) => options?.remoteCommandArgs?.[0] === "sh"),
      );
      run.mockClear();

      run.mockReturnValueOnce(denied(77)).mockReturnValueOnce(success);
      assert.deepEqual(yield* readSshPreview(host, path), file);
      const retry = run.mock.calls[1]?.[1];
      assert.equal(retry?.stdin, path + "\n");
      assert.isTrue(retry?.privateOutput);
      assert.deepEqual(retry?.remoteCommandArgs?.slice(0, 3), ["/usr/bin/sudo", "-n", "--"]);
      assert.isFalse(retry?.remoteCommandArgs?.join(" ").includes(path));

      run.mockClear();
      run.mockReturnValueOnce(denied(77)).mockReturnValueOnce(denied(1));
      assert.deepEqual(yield* readSshPreview(host, path), { kind: "error", code: "read-failed" });
      assert.equal(run.mock.calls.length, 2);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
