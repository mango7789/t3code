import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { sshCommandHost } from "@t3tools/client-runtime/work-log/command-label";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { useIsClientHostEnvironment } from "./clientHostEnvironment";

const key = "t3code:sidebar-ssh-hosts:v1";
const Hosts = Schema.Record(
  Schema.String,
  Schema.Struct({ host: Schema.String, position: Schema.Number }),
);
const useHosts = create<typeof Hosts.Type>(() => readLocalStorageValue(key, {}, Hosts));

export function rememberThreadHost(ref: ScopedThreadRef, host: string, position?: number) {
  const id = scopedThreadKey(ref);
  const hosts = useHosts.getState();
  const previous = hosts[id];
  if (previous && (position === undefined ? previous.host === host : position <= previous.position))
    return;
  const next = Object.fromEntries([
    ...Object.entries(hosts)
      .filter(([k]) => k !== id)
      .slice(-255),
    [id, { host, position: position ?? previous?.position ?? -1 }],
  ]);
  useHosts.setState(next, true);
  writeLocalStorageValue(key, next, {}, Hosts);
}

const commandHosts = new WeakMap<OrchestrationV2ProjectedTurnItem["item"], string | null>();

export function rememberLatestSshCommand(
  ref: ScopedThreadRef,
  items: readonly OrchestrationV2ProjectedTurnItem[],
) {
  const previous = useHosts.getState()[scopedThreadKey(ref)];
  // Only inspect the already loaded tail. Opening the sidebar must never fetch thread histories.
  for (let i = items.length - 1; i >= Math.max(0, items.length - 128); i--) {
    const { item, visibility, position } = items[i]!;
    if (previous && position <= previous.position) break;
    if (
      visibility !== "local" ||
      item.type !== "command_execution" ||
      item.status !== "completed" ||
      (item.exitCode ?? 0) !== 0
    )
      continue;
    let host = commandHosts.get(item);
    if (host === undefined) {
      host = sshCommandHost(item.input);
      commandHosts.set(item, host);
    }
    if (host) {
      rememberThreadHost(ref, host, position);
      break;
    }
  }
}

export function useSidebarEnvironmentLabel(ref: ScopedThreadRef, label: string | null) {
  const local = useIsClientHostEnvironment(ref.environmentId);
  const id = scopedThreadKey(ref);
  const host = useHosts((hosts) => hosts[id]?.host);
  return local ? (host ?? label) : label;
}
