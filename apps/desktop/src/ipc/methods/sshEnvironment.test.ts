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
  it.effect("requires one-time approval for each permission-denied SSH file", () =>
    Effect.gen(function* () {
      const host = {
        alias: "lab",
        hostname: "lab.test",
        username: null,
        port: null,
        source: "ssh-config" as const,
      };
      const path = "/opt/private/a 'quoted' file";
      let approved = false;
      let approvals = 0;
      const preview = (file = path, page?: number) =>
        readSshPreview(
          host,
          file,
          page,
          Effect.sync(() => {
            approvals++;
            return approved;
          }),
        );
      const denied = (exitCode: number) =>
        Effect.fail(
          new SshCommandError({ command: ["ssh"], exitCode, message: "failed", stderr: "" }),
        );
      using run = vi.spyOn(Ssh, "runSshCommand").mockReturnValue(denied(77));
      run.mockReturnValueOnce(denied(1));
      yield* preview();
      yield* preview(path, 0);
      yield* preview("/opt/../private");
      assert.equal(approvals, 0);
      assert.isNull(yield* preview());
      assert.equal(run.mock.calls.length, 4);
      assert.equal(approvals, 1);
      approved = true;
      run
        .mockReturnValueOnce(denied(77))
        .mockReturnValueOnce(Effect.succeed({ stdout: "sample", stderr: "" }));
      assert.deepEqual(yield* preview(), { kind: "file", host: "lab", text: "sample" });
      approved = false;
      const retry = run.mock.calls[5]?.[1];
      assert.equal(retry?.stdin, path + "\n");
      assert.isTrue(retry?.privateOutput);
      assert.deepEqual(retry?.remoteCommandArgs?.slice(0, 3), ["/usr/bin/sudo", "-n", "--"]);
      assert.isFalse(retry?.remoteCommandArgs?.join(" ").includes(path));
      assert.isNull(yield* preview());
      assert.equal(approvals, 3);
      assert.equal(run.mock.calls.length, 7);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
