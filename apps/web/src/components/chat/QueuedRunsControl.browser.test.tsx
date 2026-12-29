import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import { MessageId, RunId, type OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, type Atom, AtomRegistry } from "effect/reactivity";
import { createRef, Profiler, type ComponentProps } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  threadState: null as unknown as Atom.Writable<AsyncResult.AsyncResult<EnvironmentThreadState>>,
  commandResult: undefined as unknown,
  commandCalls: 0,
}));

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The linked environment is connected, but its thread is not in the loaded shell.
  useQuietThreadShell: ((target: { readonly environmentId: string } | null) =>
    target === null || target.environmentId === "environment:linked"
      ? null
      : { title: "Release lead" }) as never,
}));

vi.mock(import("../../state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: ((environmentId: string | null) =>
    environmentId === "environment:linked" ? { environmentId } : null) as never,
}));

vi.mock(import("../../state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({
    data: { tasks: [{ id: "task:webhook", title: "PR dispatcher" }] },
  })) as never,
}));

// The thread detail atoms are real, fed by one state atom the test writes.
vi.mock(import("../../state/threads"), async (importOriginal) => {
  const { createEnvironmentThreadDetailAtoms, EMPTY_ENVIRONMENT_THREAD_STATE } =
    await import("@t3tools/client-runtime/state/threads");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const { makeThreadProjectionFixture } = await import("../../test-fixtures");
  state.threadState = Atom.make<AsyncResult.AsyncResult<EnvironmentThreadState>>(
    AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some(makeThreadProjectionFixture()),
    }),
  ).pipe(Atom.keepAlive);
  return {
    ...(await importOriginal()),
    environmentThreadDetails: createEnvironmentThreadDetailAtoms(() => state.threadState),
  };
});

vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => async () => {
    state.commandCalls += 1;
    return state.commandResult;
  }) as never,
}));

vi.mock(import("../../assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrls: ((_environmentId: never, resources: ReadonlyArray<{ attachmentId: string }>) =>
    resources.map((resource) => `https://assets.test/${resource.attachmentId}`)) as never,
}));

import "~/index.css";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";

import { act, render as renderUi } from "../../../test/render";
import { makeStreamingTimelineFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import { QueuedRunsControl, type QueuedRunsControlHandle } from "./QueuedRunsControl";

const baseProps = {
  canOperateThread: true,
  environmentId: "environment:test" as never,
  pendingMessages: [],
  threadId: "thread:test" as never,
  editingRunId: null,
  editBlockedReason: null,
  onEditQueuedRun: () => undefined,
  onCancelEdit: () => undefined,
  timestampFormat: "locale",
  onOpenThread: () => undefined,
  onImageExpand: () => undefined,
} satisfies ComponentProps<typeof QueuedRunsControl>;

function setup(...queued: ReadonlyArray<readonly [RunId, string]>) {
  state.commandCalls = 0;
  state.commandResult = undefined;
  const registry = AtomRegistry.make();
  onTestFinished(() => registry.dispose());
  const base = makeThreadProjectionFixture();
  const { thread } = base;
  const rows: ReadonlyArray<readonly [RunId, string]> = [
    [RunId.make("run:active"), "Current"],
    ...queued,
  ];
  const projection: OrchestrationV2ThreadProjection = {
    ...base,
    runs: rows.map(([id], index) => ({
      id,
      threadId: thread.id,
      status: index === 0 ? "starting" : "queued",
      ordinal: index + 1,
      userMessageId: MessageId.make(`message:${id}`),
      providerInstanceId: thread.providerInstanceId,
      modelSelection: thread.modelSelection,
      activeAttemptId: null,
      providerThreadId: null,
      rootNodeId: null,
      requestedAt: thread.createdAt,
      startedAt: null,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    })),
    messages: rows.map(([runId, text]) => ({
      id: MessageId.make(`message:${runId}`),
      runId,
      threadId: thread.id,
      text,
      role: "user",
      createdBy: "user",
      creationSource: "web",
      nodeId: null,
      attachments: [],
      streaming: false,
      createdAt: thread.createdAt,
      updatedAt: thread.createdAt,
    })),
  };
  registry.set(
    state.threadState,
    AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some(projection),
    }),
  );
  const queue = (props: Partial<ComponentProps<typeof QueuedRunsControl>> = {}) => (
    <RegistryContext.Provider value={registry}>
      <QueuedRunsControl {...baseProps} {...props} />
    </RegistryContext.Provider>
  );
  return { registry, projection, queue };
}

it("only refreshes queued messages when the queue changes during a reply", async () => {
  const {
    registry,
    projection: base,
    queue,
  } = setup([RunId.make("run:queued"), "Run the tests next"]);
  // Each delta replaces only the streaming reply; every other item keeps its identity.
  const timeline = makeStreamingTimelineFixture().visibleTurnItems;
  const thread = (text: string, done = false) => {
    const items = timeline.map((entry) =>
      entry.item.type === "assistant_message" && entry.item.streaming
        ? {
            ...entry,
            item: done
              ? { ...entry.item, text, streaming: false, status: "completed" as const }
              : { ...entry.item, text },
          }
        : entry,
    );
    return AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({
        ...base,
        turnItems: items.map(({ item }) => item),
        visibleTurnItems: items,
      }),
    });
  };
  registry.set(state.threadState, thread("Hel"));
  let renders = 0;
  await using _screen = await renderUi(
    <Profiler id="queue" onRender={() => (renders += 1)}>
      {queue()}
    </Profiler>,
  );
  await expect.element(page.getByText("Run the tests next", { exact: true })).toBeVisible();
  const settled = renders;

  await act(() => registry.set(state.threadState, thread("Hello")));
  await act(() => registry.set(state.threadState, thread("Hello there")));
  expect(renders).toBe(settled);

  await act(() => registry.set(state.threadState, thread("Hello there", true)));
  expect(renders).toBe(settled);
  await act(() =>
    registry.set(
      state.threadState,
      AsyncResult.success({
        ...EMPTY_ENVIRONMENT_THREAD_STATE,
        data: Option.some({
          ...base,
          messages: base.messages.map((message, i) =>
            i === 1 ? { ...message, text: "Updated follow up" } : message,
          ),
        }),
      }),
    ),
  );
  await expect.element(page.getByText("Updated follow up", { exact: true })).toBeVisible();
});

it("waits for the queued message before opening it in the composer", async () => {
  const runId = RunId.make("run:later");
  const { registry, projection, queue } = setup([runId, "Keep this text"]);
  const loaded = registry.get(state.threadState);
  registry.set(
    state.threadState,
    AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({ ...projection, messages: projection.messages.slice(0, 1) }),
    }),
  );
  const ref = createRef<QueuedRunsControlHandle>();
  const onEditQueuedRun = vi.fn();
  await using _screen = await renderUi(queue({ ref, onEditQueuedRun }));

  const edit = page.getByRole("button", { name: "Edit queued message" });
  await expect.element(edit).toBeDisabled();
  expect(ref.current?.editLatest(false)).toBe(false);
  expect(onEditQueuedRun).not.toHaveBeenCalled();

  await act(() => registry.set(state.threadState, loaded));
  await expect.element(edit).toBeEnabled();
  await act(() => {
    expect(ref.current?.editLatest(false)).toBe(true);
  });
  expect(onEditQueuedRun).toHaveBeenCalledWith(
    expect.objectContaining({ runId, text: "Keep this text" }),
  );
});

it("keeps the send shortcut without sending while editing the first queued message", async () => {
  const firstRunId = RunId.make("run:first");
  const secondRunId = RunId.make("run:second");
  const { queue } = setup([firstRunId, "First follow up"], [secondRunId, "Second follow up"]);
  const ref = createRef<QueuedRunsControlHandle>();
  await using screen = await renderUi(queue({ ref, editingRunId: firstRunId }));

  await expect.element(page.getByText("First follow up", { exact: true })).toBeVisible();
  expect(ref.current?.steerNext(false)).toBe(true);
  expect(state.commandCalls).toBe(0);

  await screen.rerender(queue({ ref, editingRunId: secondRunId }));
  await act(async () => {
    expect(ref.current?.steerNext(false)).toBe(true);
  });
  expect(state.commandCalls).toBe(1);
  const moveDown = page.getByRole("button", { name: "Move down" });
  await expect.element(moveDown).toBeEnabled();
  await screen.rerender(queue({ canOperateThread: false }));
  await expect.element(moveDown).not.toBeInTheDocument();
});

it("shows a queued code fragment with its first line's indentation", async () => {
  const fragment = "  retries: 3\n  timeout: 30";
  const { queue } = setup([RunId.make("run:indented"), fragment]);
  await using _screen = await renderUi(queue());

  const bubble = page.getByText("retries: 3", { exact: false });
  await expect.element(bubble).toBeVisible();
  expect(bubble.element().textContent).toBe(fragment);
});
