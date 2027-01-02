/**
 * Pure ownership and reclamation rules for ServerBrowser tabs.
 * Kept separate from ServerBrowser.ts so lifecycle policy can be tested directly
 * without booting Playwright or CDP fixtures.
 */

export const AGENT_TAB_LIMIT = 8;
export const SERVER_TAB_LIMIT = 32;
const AGENT_TAB_IDLE_MS = 15 * 60_000;
const DESKTOP_TAB_IDLE_MS = 10 * 60_000;
const USER_HEADLESS_TAB_IDLE_MS = 30 * 60_000;
/** Completed downloads protect a tab from reclamation briefly, not forever. */
const DOWNLOAD_RECLAIM_GRACE_MS = 10 * 60_000;

export interface BrowserCallerIdentity {
  readonly environmentId: string;
  readonly thread: {
    readonly threadId: string;
  };
}

/**
 * Tabs are owned at the (environment, thread) level so later turns in the same thread —
 * including main threads and delegated child threads resumed via t3_thread_send — can
 * operate and reuse previously opened tabs across provider restarts, model switches, and
 * MCP credential rotations, while distinct threads stay isolated.
 */
export const browserAgentOwnerKey = (scope: BrowserCallerIdentity): string =>
  `${scope.environmentId}\u0000${scope.thread.threadId}`;

export interface ReclaimableTabCandidate {
  readonly agentId: string | null;
  readonly isDesktop: boolean;
  readonly closing: boolean;
  readonly busy: boolean;
  readonly pending: boolean;
  readonly loading: boolean;
  readonly hasDialog: boolean;
  readonly hasFileChooser: boolean;
  readonly recording: boolean;
  readonly capturing: boolean;
  readonly savingDownloads: number;
  readonly downloads: ReadonlyArray<{ readonly completedAtMs: number }>;
  readonly keepAlive: boolean;
  readonly hasHumanController: boolean;
  readonly reclaiming: boolean;
  readonly visible: boolean;
}

const hasRecentDownload = (
  downloads: ReadonlyArray<{ readonly completedAtMs: number }>,
  nowMs: number,
  graceMs = DOWNLOAD_RECLAIM_GRACE_MS,
): boolean =>
  downloads.some(
    (download) =>
      Number.isFinite(download.completedAtMs) && nowMs - download.completedAtMs < graceMs,
  );

export const canReclaimTab = (
  tab: ReclaimableTabCandidate,
  nowMs: number,
  options: { readonly includeUnclaimedHeadless?: boolean } = {},
): boolean => {
  const reclaimableOwner =
    tab.agentId !== null || (options.includeUnclaimedHeadless === true && !tab.isDesktop);
  return (
    reclaimableOwner &&
    !tab.closing &&
    !tab.busy &&
    !tab.pending &&
    !tab.loading &&
    !tab.hasDialog &&
    !tab.hasFileChooser &&
    !tab.recording &&
    !tab.capturing &&
    tab.savingDownloads === 0 &&
    !hasRecentDownload(tab.downloads, nowMs) &&
    !tab.keepAlive &&
    !tab.hasHumanController &&
    !tab.reclaiming &&
    !tab.visible
  );
};

export const idleTabTtlMs = (tab: {
  readonly agentId: string | null;
  readonly isDesktop: boolean;
}): number => {
  if (tab.agentId === null) return USER_HEADLESS_TAB_IDLE_MS;
  return tab.isDesktop ? DESKTOP_TAB_IDLE_MS : AGENT_TAB_IDLE_MS;
};
