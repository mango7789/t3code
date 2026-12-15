import {
  isProviderNativeSubagentThread,
  OrchestrationV2GetNativeChildWorkError,
  type OrchestrationV2GetNativeChildWorkInput,
  type OrchestrationV2GetNativeChildWorkResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { projectTurnItemForDetail } from "./WireProjection.ts";
import {
  readAntigravityChildWork,
  readAntigravityRecordedPatch,
} from "../provider/acp/AntigravityChildWork.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/** Reads what a provider-native subagent's children did, on demand. Other providers stream real child sessions. */
export class NativeChildWorkQuery extends Context.Service<
  NativeChildWorkQuery,
  {
    readonly getTurnItem: ThreadManagement.ThreadManagementServiceShape["getTurnItem"];
    readonly getNativeChildWork: (
      input: OrchestrationV2GetNativeChildWorkInput,
    ) => Effect.Effect<
      OrchestrationV2GetNativeChildWorkResult,
      OrchestrationV2GetNativeChildWorkError
    >;
  }
>()("t3/orchestration-v2/NativeChildWorkQuery") {}

const NO_CHILDREN: OrchestrationV2GetNativeChildWorkResult = { children: [] };

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const path = yield* Path.Path;

  const getNativeChildWork = Effect.fn("NativeChildWorkQuery.getNativeChildWork")(
    function* (input: OrchestrationV2GetNativeChildWorkInput) {
      const { thread } = yield* threads.getThreadRecords(input.threadId, []);
      const parentThreadId = thread.lineage.parentThreadId;
      if (
        !isProviderNativeSubagentThread(thread) ||
        parentThreadId === null ||
        thread.forkedFrom?.type !== "node"
      ) {
        return NO_CHILDREN;
      }
      const subagentId = thread.forkedFrom.nodeId;
      const { subagents } = yield* threads.getThreadRecords(parentThreadId, ["subagents"]);
      const subagent = subagents.find(
        (candidate) => candidate.id === subagentId && candidate.childThreadId === thread.id,
      );
      const nativeTaskId = subagent?.nativeTaskRef?.nativeId;
      if (
        subagent?.driver !== "antigravity" ||
        subagent.origin !== "provider_native" ||
        subagent.runId === null ||
        !nativeTaskId
      ) {
        return NO_CHILDREN;
      }
      const others = subagents.filter(
        (candidate) =>
          candidate.id !== subagent.id &&
          candidate.driver === "antigravity" &&
          candidate.origin === "provider_native" &&
          candidate.providerInstanceId === subagent.providerInstanceId,
      );
      const { runs, providerThreads } = yield* threads.getThreadRecords(
        parentThreadId,
        ["runs", "providerThreads"],
        { runIds: [subagent.runId, ...others.flatMap((other) => other.runId ?? [])] },
      );
      const { attempts } = yield* threads.getThreadRecords(parentThreadId, ["attempts"], {
        attemptIds: runs.flatMap((run) => run.activeAttemptId ?? []),
      });
      const providerThreadOf = (runId: string | null) => {
        const providerThreadId = runs.find((run) => run.id === runId)?.providerThreadId;
        return providerThreads.find((candidate) => candidate.id === providerThreadId);
      };
      // Rollback moves the provider thread to a fresh session; a batch's records stay where it ran.
      const sessionOf = (runId: string | null) => {
        const attemptId = runs.find((run) => run.id === runId)?.activeAttemptId;
        return (
          attempts.find((attempt) => attempt.id === attemptId)?.nativeThreadId ??
          providerThreadOf(runId)?.nativeThreadRef?.nativeId
        );
      };
      const providerThread = providerThreadOf(subagent.runId);
      const rootSessionId = sessionOf(subagent.runId);
      if (!rootSessionId || providerThread?.providerInstanceId !== subagent.providerInstanceId) {
        return NO_CHILDREN;
      }
      const directories = yield* resolveAntigravityInstanceDirectories(
        stateDir,
        subagent.providerInstanceId,
      ).pipe(Effect.provideService(Digest.Digest, digest), Effect.provideService(Path.Path, path));
      const children = yield* readAntigravityChildWork({
        profileDirectory: directories.profile,
        rootSessionId,
        nativeTaskId,
        launch: { title: subagent.title, prompt: subagent.prompt },
        // Only batches from the same agent session can share its records.
        siblings: others.flatMap((other) => {
          const id = other.nativeTaskRef?.nativeId;
          return id && sessionOf(other.runId) === rootSessionId
            ? [{ nativeTaskId: id, title: other.title, prompt: other.prompt }]
            : [];
        }),
      });
      return { children };
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new OrchestrationV2GetNativeChildWorkError({ threadId: input.threadId, cause }),
        ),
      ),
  );

  const getTurnItem: typeof threads.getTurnItem = Effect.fn("NativeChildWorkQuery.getTurnItem")(
    function* (input) {
      const original = yield* threads.getTurnItem(input);
      const { item } = original;
      if (
        item?.type !== "file_change" ||
        item.status !== "completed" ||
        item.diffStr !== undefined ||
        item.oldStr !== undefined ||
        item.newStr !== undefined ||
        item.nativeItemRef?.driver !== "antigravity" ||
        item.nativeItemRef.strength !== "strong"
      )
        return original;
      const callId = item.nativeItemRef.nativeId;
      const runId = item.runId;
      if (!callId || !runId) return original;
      return yield* Effect.gen(function* () {
        const { runs, providerThreads } = yield* threads.getThreadRecords(
          input.threadId,
          ["runs", "providerThreads"],
          { runIds: [runId] },
        );
        const run = runs.find((candidate) => candidate.id === runId);
        const provider = providerThreads.find(
          (candidate) => candidate.id === item.providerThreadId,
        );
        if (
          !run ||
          !provider ||
          run.providerThreadId !== provider.id ||
          provider.nativeThreadRef?.driver !== "antigravity"
        )
          return original;
        const attemptId = run.activeAttemptId;
        const attempt = attemptId
          ? (yield* threads.getThreadRecords(input.threadId, ["attempts"], {
              attemptIds: [attemptId],
            })).attempts.find((candidate) => candidate.id === attemptId)
          : undefined;
        const sessionId = attempt?.nativeThreadId ?? provider.nativeThreadRef.nativeId;
        if (!sessionId) return original;
        const directories = yield* resolveAntigravityInstanceDirectories(
          stateDir,
          provider.providerInstanceId,
        ).pipe(
          Effect.provideService(Digest.Digest, digest),
          Effect.provideService(Path.Path, path),
        );
        const diffStr = yield* Effect.promise(() =>
          readAntigravityRecordedPatch({
            profileDirectory: directories.profile,
            sessionId,
            callId,
            fileName: item.fileName,
          }).catch(() => undefined),
        );
        return diffStr ? { item: projectTurnItemForDetail({ ...item, diffStr }) } : original;
      }).pipe(Effect.orElseSucceed(() => original));
    },
  );
  return NativeChildWorkQuery.of({ getNativeChildWork, getTurnItem });
});

export const layer = Layer.effect(NativeChildWorkQuery, make);
