import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  type EnvironmentId,
  type AgentSessionScanInput,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useContext, useState } from "react";
import { newProjectId } from "../../lib/utils";
import { resolveOnboardingProjectId } from "../../onboarding/projectImport.logic";
import { agentSessionImport, agentSessionScan } from "../../state/agentSessions";
import { readProjects, useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

type Source = NonNullable<AgentSessionScanInput["historySource"]>;
export function HistoryImport({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const canImport = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [source, setSource] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  if (!canImport) return null;
  return (
    <SettingsSection {...setting("import-history")}>
      <div className="space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          {(["codex", "antigravity"] as const).map((id) => (
            <Button
              key={id}
              size="sm"
              variant={source === id ? "default" : "outline"}
              disabled={busy}
              aria-pressed={source === id}
              onClick={() => setSource(source === id ? null : id)}
            >
              {id === "codex" ? "Codex" : "Antigravity"}
            </Button>
          ))}
          <span className="text-xs text-muted-foreground">{gt`Resume original sessions after import`}</span>
        </div>
        {source && (
          <HistoryScan
            key={source}
            environmentId={environmentId}
            source={source}
            busy={busy}
            setBusy={setBusy}
          />
        )}
      </div>
    </SettingsSection>
  );
}

function HistoryScan({
  environmentId,
  source,
  busy,
  setBusy,
}: {
  environmentId: EnvironmentId;
  source: Source;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const query = agentSessionScan({ environmentId, input: { historySource: source } });
  const result = useAtomValue(query);
  const data = AsyncResult.getOrElse(result, () => null);
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const [destination, setDestination] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const create = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const run = useAtomCommand(agentSessionImport, { reportFailure: false });
  const candidates = data?.historySource === source ? data.candidates : [];
  const target = projects.find((p) => p.id === destination);
  const selected = candidates.filter((c) => selection.includes(c.path));
  const tasks = [
    ...selected.map((candidate) => ({ candidate, unassignedOnly: false })),
    ...(target && data?.unassigned
      ? [
          {
            candidate: { projectId: target.id, path: target.workspaceRoot, title: target.title },
            unassignedOnly: true,
          },
        ]
      : []),
  ];
  async function start() {
    if (busy || !tasks.length) return;
    setBusy(true);
    let imported = 0,
      skipped = 0,
      failed = 0;
    try {
      for (let index = 0; index < tasks.length; index++) {
        const { candidate, unassignedOnly } = tasks[index]!;
        setStatus(`${index + 1}/${tasks.length} · ${candidate.title}`);
        let projectId = resolveOnboardingProjectId(readProjects(), environmentId, candidate);
        if (!projectId) {
          projectId = newProjectId();
          const created = await create({
            environmentId,
            input: {
              projectId,
              commandId: CommandId.make(`history:project:${projectId}`),
              title: candidate.title,
              workspaceRoot: candidate.path,
              createWorkspaceRootIfMissing: false,
              defaultModelSelection: null,
            },
          });
          if (created._tag !== "Success") {
            failed++;
            continue;
          }
        }
        const reply = await run({
          environmentId,
          input: {
            projectId,
            expectedWorkspaceRoot: candidate.path,
            historySource: source,
            unassignedOnly,
          },
        });
        if (reply._tag !== "Success") {
          failed++;
          continue;
        }
        imported += reply.value.importedCount;
        skipped += reply.value.skippedCount;
      }
      setStatus(
        `${gt`Imported`} ${imported} · ${gt`Skipped`} ${skipped}${failed ? ` · ${gt`Failed`} ${failed}` : ""}`,
      );
    } catch {
      setStatus(`${gt`Imported`} ${imported} · ${gt`Failed`}`);
    }
    setBusy(false);
  }
  if (result.waiting || result._tag === "Initial")
    return <div role="status" className="text-sm text-muted-foreground">{gt`Scanning…`}</div>;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {candidates.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              setSelection(
                selection.length === candidates.length ? [] : candidates.map((c) => c.path),
              )
            }
          >
            {selection.length === candidates.length ? gt`Deselect all` : gt`Select all`}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setStatus("");
            setSelection([]);
            setDestination("");
            registry.refresh(query);
          }}
        >{gt`Refresh`}</Button>
        {data?.truncated && (
          <span className="text-xs text-muted-foreground">{gt`Partial results`}</span>
        )}
      </div>
      {result._tag === "Failure" || data?.historySource !== source ? (
        <div role="alert">{gt`Scan failed`}</div>
      ) : !candidates.length && !data.unassigned ? (
        <div className="text-sm text-muted-foreground">{gt`No sessions found. Check that the provider is enabled.`}</div>
      ) : (
        <>
          {candidates.length > 0 && (
            <div className="max-h-64 divide-y overflow-y-auto rounded-lg border">
              {candidates.map((c) => (
                <label
                  key={c.path}
                  className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/50"
                >
                  <Checkbox
                    disabled={busy}
                    checked={selection.includes(c.path)}
                    onCheckedChange={(checked) =>
                      setSelection((prev) =>
                        checked ? [...prev, c.path] : prev.filter((p) => p !== c.path),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{c.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{c.path}</span>
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {c.threadCount}
                  </span>
                </label>
              ))}
            </div>
          )}
          {!!data.unassigned && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {gt`Without a folder`} · {data.unassigned}
              <Select
                value={destination}
                disabled={busy}
                onValueChange={(value) => setDestination(value ?? "")}
              >
                <SelectTrigger size="sm" aria-label={gt`Project`}>
                  <SelectValue>{target?.title ?? gt`Skip`}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="">{gt`Skip`}</SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              disabled={!tasks.length || busy}
              onClick={() => void start()}
            >{gt`Import`}</Button>
            <span role="status" className="min-w-0 truncate text-xs text-muted-foreground">
              {status}
            </span>
          </div>
        </>
      )}
    </>
  );
}
