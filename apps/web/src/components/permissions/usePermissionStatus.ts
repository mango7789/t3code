import { getMessages, msg } from "gt-react";
import { useState, useSyncExternalStore } from "react";
import { shallow } from "zustand/vanilla/shallow";

import { useStableCallback } from "~/hooks/useStableCallback";
import { pollWhileVisible } from "~/lib/documentActivity";

const POLL_INTERVAL_MS = 1500;
const CHECK_FAILED_MESSAGE = msg("Could not check permissions. We'll try again automatically.");

interface PermissionSnapshot<Id extends string> {
  readonly status: Record<Id, boolean>;
  readonly error: string | null;
}

/**
 * Holds the last permission check result and polls while subscribed: on
 * subscribe, every interval, and when the window regains focus or visibility.
 * Checks are skipped while the tab is hidden and never overlap.
 */
export function createPermissionPoller<Id extends string>(
  check: () => Promise<Record<Id, boolean>>,
  initialStatus: Record<Id, boolean>,
) {
  let snapshot: PermissionSnapshot<Id> = { status: initialStatus, error: null };
  return {
    getSnapshot: () => snapshot,
    subscribe(onChange: () => void): () => void {
      let disposed = false;
      let checking = false;
      const publish = (next: PermissionSnapshot<Id>) => {
        if (disposed || (snapshot.error === next.error && shallow(snapshot.status, next.status)))
          return;
        snapshot = next;
        onChange();
      };
      const refresh = async () => {
        if (disposed || checking) return;
        checking = true;
        try {
          publish({ status: await check(), error: null });
        } catch {
          publish({ status: snapshot.status, error: (await getMessages())(CHECK_FAILED_MESSAGE) });
        } finally {
          checking = false;
        }
      };
      const stop = pollWhileVisible(() => void refresh(), POLL_INTERVAL_MS, {
        immediate: true,
        refreshOnReturn: true,
      });
      return () => {
        disposed = true;
        stop();
      };
    },
  };
}

const noopSubscribe = () => () => {};

/**
 * Each check calls the latest `check`, since callers close over props. `initialStatus` is
 * read once, when the component mounts, and the subscription only restarts when `enabled` flips.
 */
export function usePermissionStatus<Id extends string>(
  check: () => Promise<Record<Id, boolean>>,
  initialStatus: Record<Id, boolean>,
  enabled = true,
) {
  const checkLatest = useStableCallback(check);
  const [poller] = useState(() => createPermissionPoller(checkLatest, initialStatus));
  const { status, error } = useSyncExternalStore(
    enabled ? poller.subscribe : noopSubscribe,
    poller.getSnapshot,
  );
  return {
    status,
    error,
    isReady: (required: readonly Id[]) => error === null && required.every((id) => status[id]),
  };
}
