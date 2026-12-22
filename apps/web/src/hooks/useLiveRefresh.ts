import { useEffect, useEffectEvent, useId } from "react";

import { LRUCache } from "../lib/lruCache";

export const LIVE_REFRESH_MIN_INTERVAL_MS = 10_000;

const LIVE_REFRESH_INTERVAL_MS = 5 * 60_000;

const LIVE_REFRESH_IDLE_AFTER_MS = 6 * 60_000;

// Mounted views keep their clock even if a long session evicts their cache entry.
const clocks = new LRUCache<{ lastRead: number | null }>(256, 256 * 1024);

function clockFor(viewId: string) {
  const existing = clocks.get(viewId);
  if (existing) return existing;
  const clock = { lastRead: null };
  clocks.set(viewId, clock, viewId.length * 2 + 8);
  return clock;
}

let lastInteractedAt = 0;
const interactionWatchers = new Set<() => void>();
const INTERACTION_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel"] as const;
const noteInteraction = () => {
  const now = Date.now();
  const wasIdle = now - lastInteractedAt >= LIVE_REFRESH_IDLE_AFTER_MS;
  lastInteractedAt = now;
  if (wasIdle) for (const resume of interactionWatchers) resume();
};

function watchInteraction(resume: () => void): () => void {
  if (interactionWatchers.size === 0) {
    lastInteractedAt = Date.now();
    for (const event of INTERACTION_EVENTS) {
      document.addEventListener(event, noteInteraction, { passive: true });
    }
  }
  interactionWatchers.add(resume);
  return () => {
    interactionWatchers.delete(resume);
    if (interactionWatchers.size > 0) return;
    for (const event of INTERACTION_EVENTS) {
      document.removeEventListener(event, noteInteraction);
    }
  };
}

export function useLiveRefresh(
  /** Returns `false` when it skipped the read, so the skip starts no cooldown. */
  refresh: (() => boolean | void) | null,
  options: {
    readonly enabled?: boolean;
    readonly key?: string;
    /** `null` turns off the periodic refresh, for a read too costly to repeat unasked. */
    readonly intervalMs?: number | null;
    /**
     * Refresh every time the view is enabled unless it read within the floor, skipping the
     * first-read rule: for a view that stays mounted while hidden, so its mount-time read can be
     * long stale when shown.
     */
    readonly refreshOnShow?: boolean;
  } = {},
): void {
  const {
    enabled = true,
    key,
    intervalMs = LIVE_REFRESH_INTERVAL_MS,
    refreshOnShow = false,
  } = options;
  const runRefresh = useEffectEvent(() => refresh !== null && refresh() !== false);
  const fallbackViewId = useId();
  const viewId = key ?? fallbackViewId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh interval tied to page visibility and user interaction listeners
  useEffect(() => {
    if (!enabled) return;
    const clock = clockFor(viewId);
    const visible = () =>
      document.visibilityState === "visible" &&
      !document.documentElement.hasAttribute("data-display-inactive");
    const idle = (now: number) => now - lastInteractedAt >= LIVE_REFRESH_IDLE_AFTER_MS;
    const readIfDue = (now: number) => {
      if (clock.lastRead !== null && now - clock.lastRead < LIVE_REFRESH_MIN_INTERVAL_MS) return;
      if (runRefresh()) clock.lastRead = now;
    };
    const onArrival = () => {
      const now = Date.now();
      if (idle(now)) return;
      // Ordinary views already start a read on first mount. A skipped refreshOnShow does not.
      if (clock.lastRead === null && !refreshOnShow) clock.lastRead = now;
      else if (visible()) readIfDue(now);
    };

    let timer: ReturnType<typeof setInterval> | undefined;
    const onInterval = () => {
      const now = Date.now();
      if (idle(now) || !visible()) {
        clearInterval(timer);
        return;
      }
      if (clock.lastRead !== null) readIfDue(now);
    };
    const syncTimer = () => {
      clearInterval(timer);
      if (intervalMs !== null && visible() && !idle(Date.now())) {
        timer = setInterval(onInterval, intervalMs);
      }
    };
    const resume = () => {
      onArrival();
      syncTimer();
    };

    const stopWatchingInteraction = watchInteraction(resume);
    if (refreshOnShow && visible()) readIfDue(Date.now());
    else onArrival();
    syncTimer();
    window.addEventListener("focus", onArrival);
    window.addEventListener("t3-display-change", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onArrival);
      window.removeEventListener("t3-display-change", resume);
      document.removeEventListener("visibilitychange", resume);
      stopWatchingInteraction();
    };
  }, [enabled, viewId, intervalMs, refreshOnShow]);
}
