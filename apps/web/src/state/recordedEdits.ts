import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { ToolCallDiffTarget } from "../diffPanelStore";
import type { TurnDiffSummary } from "../types";
import {
  attributedTurn,
  extraTurnFiles,
  netFilePatch,
  recordedPatches,
  type TurnEdit,
} from "../lib/turnFiles";
import { orchestrationEnvironment } from "./orchestration";

type Request = [
  EnvironmentId,
  string | null,
  ToolCallDiffTarget[],
  [string, number[]][],
  boolean[],
];
type RecordedPatch = NonNullable<ReturnType<typeof netFilePatch>>;
const empty = { files: new Map<string, RecordedPatch>(), pending: false };
const noEdits = Atom.make(empty);
const recordedEditAtoms = Atom.family((key: string) => {
  const [environmentId, root, targets, histories, aggregates] = JSON.parse(key) as Request;
  const requests = targets.map((input) =>
    orchestrationEnvironment.turnItem({ environmentId, input }),
  );
  return Atom.make((get) => {
    let pending = 0;
    const results = [];
    for (const atom of requests) {
      const result = get(atom);
      if (result._tag === "Initial" && ++pending === 4) break;
      results.push(result);
    }
    if (pending) return { ...empty, pending: true };
    const files = new Map<string, RecordedPatch>();
    const patches = results.map((result, index) => {
      if (
        result._tag !== "Success" ||
        (result.value.item?.type !== "file_change" &&
          result.value.item?.type !== "command_execution") ||
        result.value.item.status !== "completed"
      )
        return [];
      return recordedPatches(result.value.item, root ?? undefined, aggregates[index]);
    });
    for (const [path, history] of histories) {
      const found = history.flatMap(
        (index) => patches[index]?.filter((p) => p.path === path).map((p) => p.file) ?? [],
      );
      if (found.length !== history.length) continue;
      const net = netFilePatch(path, found);
      if (net) files.set(path, net);
    }
    return { files, pending: false };
  }).pipe(Atom.setIdleTTL(0));
});

// Prefer the run's own patch over a snapshot that can contain edits by other writers.
export function useTurnChanges(
  environmentId: EnvironmentId | undefined,
  cwd: string | undefined,
  root: string | undefined,
  edits: readonly TurnEdit[] | undefined,
  checkpoint: TurnDiffSummary | undefined,
  load: boolean | "small",
) {
  const candidates = extraTurnFiles(edits, undefined);
  const enabled =
    load === "small"
      ? candidates.size <= 4 &&
        Array.from(candidates.values()).every((history) => history.length <= 4)
      : load;
  const recorded = useRecordedEdits(environmentId, cwd, candidates, enabled);
  // While detail is deferred, never flash workspace totals for a file with a pending patch.
  const fallback =
    enabled && !recorded.pending ? edits : edits?.filter((edit) => edit.checkpointOnly);
  const summary = checkpoint && attributedTurn(checkpoint, fallback, root, recorded.files);
  return { summary, recorded, extras: extraTurnFiles(edits, summary, root) };
}

function useRecordedEdits(
  environmentId: EnvironmentId | undefined,
  cwd: string | undefined,
  extras: ReadonlyMap<string, readonly TurnEdit[]>,
  enabled: boolean,
) {
  const edits =
    enabled && environmentId
      ? Array.from(new Set(Array.from(extras.values()).flat())).filter((edit) => !edit.pathOnly)
      : [];
  const indices = new Map(edits.map((edit, index) => [edit, index]));
  return useAtomValue(
    edits.length && environmentId
      ? recordedEditAtoms(
          JSON.stringify([
            environmentId,
            cwd ?? null,
            edits.map((edit) => edit.target),
            Array.from(extras, ([path, history]) => [
              path,
              history.map((edit) => indices.get(edit) ?? -1),
            ]),
            edits.map((edit) => edit.aggregate === true),
          ] satisfies Request),
        )
      : noEdits,
  );
}
