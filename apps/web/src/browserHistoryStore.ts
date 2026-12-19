import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentId,
  INCOGNITO_BROWSER_PROFILE_ID,
  type PreviewSessionSnapshot,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { create } from "zustand";

import { isWildcardHost } from "@t3tools/shared/hostClassification";
import { normalizePreviewUrl } from "@t3tools/shared/preview";
import {
  subscribePreviewSessionChanges,
  readThreadPreviewState,
  type ThreadPreviewState,
} from "~/previewStateStore";
import { readProject, readProjects, readThreadShell } from "~/state/entities";
import { readPrimaryEnvironmentId } from "~/state/environments";
import { readPreparedConnection } from "~/state/session";

import { isLocalLoopbackHost, normalizeHostname } from "./browser/browserTargetResolver";
import { useComposerDraftStore } from "./composerDraftStore";
import {
  ensureClientSettingsHydrated,
  getClientSettings,
  isClientSettingsHydrated,
} from "./hooks/useSettings";
import {
  deriveLogicalProjectKeyFromSettings,
  derivePhysicalProjectKey,
  selectProjectGroupingSettings,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { buildPhysicalToLogicalProjectKeyMap } from "./sidebarProjectGrouping";
import type { Project } from "./types";

export type BrowserHistoryEntry = { url: string; lastVisitedAt: number; title?: string };

export const BROWSER_HISTORY_MAX_ENTRIES_PER_PROJECT = 50;
export const BROWSER_HISTORY_MAX_PROJECTS = 20;
const BROWSER_HISTORY_MAX_URL_LENGTH = 2048;
const BROWSER_HISTORY_MAX_TITLE_LENGTH = 512;
const MAX_VALID_DATE_MS = 8_640_000_000_000_000;

export function isValidHistoryTimestamp(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_VALID_DATE_MS
  );
}

export function normalizeHistoryUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(normalizePreviewUrl(raw));
  } catch {
    return null;
  }
  parsed.username = parsed.password = "";
  return parsed.href.length > BROWSER_HISTORY_MAX_URL_LENGTH ? null : parsed.href;
}

function titleLookupKey(normalized: string, environmentHostname?: string | null): string {
  const parsed = new URL(visitLookupKey(normalized, environmentHostname));
  if (parsed.pathname !== "/" && parsed.pathname.endsWith("/"))
    parsed.pathname = parsed.pathname.slice(0, -1);
  return parsed.href;
}

function visitLookupKey(normalized: string, environmentHostname?: string | null): string {
  const parsed = new URL(normalized);
  const host = normalizeHostname(parsed.hostname);
  const environmentHost = environmentHostname && normalizeHostname(environmentHostname);
  if (isLocalLoopbackHost(host) || isWildcardHost(host) || host === environmentHost)
    parsed.hostname = "localhost";
  return parsed.href;
}

function isStableLocalUrl(normalized: string): boolean {
  const host = normalizeHostname(new URL(normalized).hostname);
  return isLocalLoopbackHost(host) || isWildcardHost(host);
}

export function upsertHistoryEntry(
  entries: ReadonlyArray<BrowserHistoryEntry>,
  url: string,
  at: number,
  options?: { insertOrdered?: boolean; environmentHostname?: string | null },
): BrowserHistoryEntry[] {
  const key = visitLookupKey(url, options?.environmentHostname);
  let existing: BrowserHistoryEntry | undefined;
  const rest: BrowserHistoryEntry[] = [];
  for (const candidate of entries) {
    if (visitLookupKey(candidate.url, options?.environmentHostname) === key) existing ??= candidate;
    else rest.push(candidate);
  }
  const visitedAt =
    options?.insertOrdered && existing && existing.lastVisitedAt > at ? existing.lastVisitedAt : at;
  const storedUrl =
    existing && (isStableLocalUrl(existing.url) || !isStableLocalUrl(url)) ? existing.url : url;
  const entry: BrowserHistoryEntry = existing
    ? { ...existing, url: storedUrl, lastVisitedAt: visitedAt }
    : { url, lastVisitedAt: visitedAt };
  if (!options?.insertOrdered)
    return [entry, ...rest].slice(0, BROWSER_HISTORY_MAX_ENTRIES_PER_PROJECT);
  const index = rest.findIndex((candidate) => candidate.lastVisitedAt < entry.lastVisitedAt);
  const next = index === -1 ? [...rest, entry] : rest.toSpliced(index, 0, entry);
  return next.slice(0, BROWSER_HISTORY_MAX_ENTRIES_PER_PROJECT);
}

function evictExcessProjects(
  byProjectKey: Record<string, BrowserHistoryEntry[]>,
): Record<string, BrowserHistoryEntry[]> {
  const keys = Object.keys(byProjectKey);
  if (keys.length <= BROWSER_HISTORY_MAX_PROJECTS) return byProjectKey;
  const kept = keys
    .toSorted(
      (a, b) =>
        (byProjectKey[b]?.[0]?.lastVisitedAt ?? 0) - (byProjectKey[a]?.[0]?.lastVisitedAt ?? 0),
    )
    .slice(0, BROWSER_HISTORY_MAX_PROJECTS);
  return Object.fromEntries(kept.map((key) => [key, byProjectKey[key] ?? []]));
}

export function migratePersistedBrowserHistoryState(persistedState: unknown): {
  byProjectKey: Record<string, BrowserHistoryEntry[]>;
} {
  if (!persistedState || typeof persistedState !== "object") return { byProjectKey: {} };
  const raw = (persistedState as { byProjectKey?: unknown }).byProjectKey;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { byProjectKey: {} };
  const byProjectKey: Record<string, BrowserHistoryEntry[]> = {};
  for (const [projectKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const seenUrls = new Set<string>();
    const entries = value
      .flatMap<BrowserHistoryEntry>((candidate) => {
        if (!candidate || typeof candidate !== "object") return [];
        const { url, lastVisitedAt, title } = candidate as Record<string, unknown>;
        if (typeof url !== "string") return [];
        const normalizedUrl = normalizeHistoryUrl(url);
        if (!normalizedUrl) return [];
        if (!isValidHistoryTimestamp(lastVisitedAt)) return [];
        return [
          {
            url: normalizedUrl,
            lastVisitedAt,
            ...(typeof title === "string" && title.length > 0
              ? { title: title.slice(0, BROWSER_HISTORY_MAX_TITLE_LENGTH) }
              : {}),
          },
        ];
      })
      .toSorted((a, b) => b.lastVisitedAt - a.lastVisitedAt)
      .filter((entry) => {
        const key = visitLookupKey(entry.url);
        if (seenUrls.has(key)) return false;
        seenUrls.add(key);
        return true;
      })
      .slice(0, BROWSER_HISTORY_MAX_ENTRIES_PER_PROJECT);
    if (entries.length > 0) byProjectKey[projectKey] = entries;
  }
  return { byProjectKey: evictExcessProjects(byProjectKey) };
}

const BROWSER_HISTORY_STORAGE_KEY = "t3code:browser-history:v1";

const MAX_PERSISTED_THREAD_MAPPINGS = 100;
const PENDING_MAX_PER_THREAD = 10;
const PENDING_MAX_THREADS = 20;

type PendingVisit = { url: string; at: number; environmentHostname: string | null };

interface BrowserHistoryStoreState {
  byProjectKey: Record<string, BrowserHistoryEntry[]>;
  projectKeyByThreadKey: Record<string, string>;
  pendingVisitsByThreadKey: Record<string, PendingVisit[]>;
  recordVisit: (
    projectKey: string,
    url: string,
    at: number,
    options?: { insertOrdered?: boolean; environmentHostname?: string | null },
  ) => void;
  setTitleForUrl: (
    projectKey: string,
    url: string,
    title: string,
    options?: { environmentHostname?: string | null; onlyIfUntitled?: boolean },
  ) => void;
  removeUrl: (url: string) => void;
  registerThreadProject: (ref: ScopedThreadRef, projectKey: string) => void;
}

function addPendingByThread<T>(
  pendingByThreadKey: Record<string, T[]>,
  threadKey: string,
  item: T,
): Record<string, T[]> {
  const existing = pendingByThreadKey[threadKey] ?? [];
  const next = { ...pendingByThreadKey };
  next[threadKey] = [...existing, item].slice(-PENDING_MAX_PER_THREAD);
  const keys = Object.keys(next);
  if (keys.length > PENDING_MAX_THREADS) {
    const oldestKey = keys[0];
    if (oldestKey !== undefined && oldestKey !== threadKey) delete next[oldestKey];
  }
  return next;
}

type PersistedBrowserHistory = Pick<
  BrowserHistoryStoreState,
  "byProjectKey" | "projectKeyByThreadKey"
>;

type UpdateHistory = (state: PersistedBrowserHistory) => PersistedBrowserHistory;

function applyHistoryUpdate(previous: PersistedBrowserHistory, update: UpdateHistory) {
  const next = update(previous);
  if (next === previous) return previous;
  return {
    ...next,
    projectKeyByThreadKey: Object.fromEntries(
      Object.entries(next.projectKeyByThreadKey)
        // Keep new registrations for empty projects, but drop projects that lost their history.
        .filter(
          ([, projectKey]) =>
            !Object.hasOwn(previous.byProjectKey, projectKey) ||
            Object.hasOwn(next.byProjectKey, projectKey),
        )
        .slice(-MAX_PERSISTED_THREAD_MAPPINGS),
    ),
  };
}

const HISTORY_OBJECT_STORE = "history";
const EMPTY_PERSISTED_HISTORY: PersistedBrowserHistory = {
  byProjectKey: {},
  projectKeyByThreadKey: {},
};
let historyDatabase: Promise<IDBDatabase> | undefined;
let historyChannel: BroadcastChannel | undefined;

function readLegacyHistory<Missing = PersistedBrowserHistory>(
  missing: Missing = EMPTY_PERSISTED_HISTORY as Missing,
): PersistedBrowserHistory | Missing {
  try {
    const value = window.localStorage.getItem(BROWSER_HISTORY_STORAGE_KEY);
    if (value === null) return missing;
    const parsed: { state?: unknown } | null = JSON.parse(value);
    return {
      ...migratePersistedBrowserHistoryState(parsed?.state),
      projectKeyByThreadKey: migratePersistedThreadProjectKeys(parsed?.state),
    };
  } catch {
    return EMPTY_PERSISTED_HISTORY;
  }
}

function retireLegacyHistory(): void {
  try {
    window.localStorage.removeItem(BROWSER_HISTORY_STORAGE_KEY);
  } catch {
    // The browser can deny access to localStorage independently of IndexedDB.
  }
}

// localStorage can gain visits after migration: from the fallback below, or a tab on an older build.
function mergeLegacyHistory(
  saved: PersistedBrowserHistory,
  legacy: PersistedBrowserHistory,
): PersistedBrowserHistory {
  const byProjectKey = { ...saved.byProjectKey };
  for (const [projectKey, entries] of Object.entries(legacy.byProjectKey))
    byProjectKey[projectKey] = [...(byProjectKey[projectKey] ?? []), ...entries];
  return {
    ...migratePersistedBrowserHistoryState({ byProjectKey }),
    projectKeyByThreadKey: { ...legacy.projectKeyByThreadKey, ...saved.projectKeyByThreadKey },
  };
}

// Without IndexedDB, merge into the freshest localStorage snapshot so a reload keeps new visits.
function transactLegacyHistory(update: UpdateHistory, current: PersistedBrowserHistory) {
  const previous = readLegacyHistory(current);
  const history = update(previous);
  if (history === previous) return previous;
  try {
    window.localStorage.setItem(
      BROWSER_HISTORY_STORAGE_KEY,
      JSON.stringify({ state: history, version: 1 }),
    );
  } catch {
    // History stays in memory when the browser denies both storage APIs.
  }
  return history;
}

function invalidateHistoryDatabase(opening: Promise<IDBDatabase>): void {
  if (historyDatabase === opening) historyDatabase = undefined;
}

function openHistoryDatabase() {
  if (historyDatabase) return historyDatabase;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(BROWSER_HISTORY_STORAGE_KEY, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(HISTORY_OBJECT_STORE);
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => invalidateHistoryDatabase(opening);
      db.onversionchange = () => {
        invalidateHistoryDatabase(opening);
        db.close();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  historyDatabase = opening;
  void opening.catch(() => invalidateHistoryDatabase(opening));
  return opening;
}

async function transactIndexedHistory(update?: UpdateHistory, retry = true) {
  const opening = openHistoryDatabase();
  const db = await opening;
  let transaction: IDBTransaction;
  try {
    transaction = db.transaction(HISTORY_OBJECT_STORE, update ? "readwrite" : "readonly");
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidStateError") {
      invalidateHistoryDatabase(opening);
      if (retry) return transactIndexedHistory(update, false);
    }
    throw error;
  }

  return new Promise<{ history: PersistedBrowserHistory; changed: boolean }>((resolve, reject) => {
    const store = transaction.objectStore(HISTORY_OBJECT_STORE);
    const request = store.get(BROWSER_HISTORY_STORAGE_KEY);
    let history: PersistedBrowserHistory;
    let changed = false;
    request.onsuccess = () => {
      const saved = request.result as PersistedBrowserHistory | undefined;
      const legacy = update ? readLegacyHistory(null) : null;
      const previous =
        saved && legacy
          ? mergeLegacyHistory(saved, legacy)
          : (saved ?? legacy ?? EMPTY_PERSISTED_HISTORY);
      history = update?.(previous) ?? previous;
      changed = history !== saved;
      if (update && changed) store.put(history, BROWSER_HISTORY_STORAGE_KEY);
    };
    transaction.oncomplete = () => {
      // Keep the migration source until the IndexedDB snapshot has committed.
      if (update) retireLegacyHistory();
      resolve({ history, changed });
    };
    transaction.onabort = () => reject(transaction.error);
  });
}

export const useBrowserHistoryStore = create<BrowserHistoryStoreState>()((set, get) => {
  const publish = ({ byProjectKey }: PersistedBrowserHistory) => {
    if (byProjectKey !== get().byProjectKey) set({ byProjectKey });
  };
  // Registration, visits and settled titles from one event share one atomic snapshot.
  const pending: UpdateHistory[] = [];
  const flush = () => {
    const batch = pending.splice(0);
    const update: UpdateHistory = (history) => batch.reduce(applyHistoryUpdate, history);
    void transactIndexedHistory(update).then(
      ({ history, changed }) => {
        publish(history);
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is scoped to the origin
        if (changed) historyChannel?.postMessage(null);
      },
      () => {
        const { byProjectKey, projectKeyByThreadKey } = get();
        publish(transactLegacyHistory(update, { byProjectKey, projectKeyByThreadKey }));
      },
    );
  };

  const updateHistory = (update: UpdateHistory) => {
    if (typeof window === "undefined") {
      publish(update(get()));
      return;
    }
    pending.push(update);
    if (pending.length === 1) queueMicrotask(flush);
  };

  return mergeBrowserHistoryState(undefined, {
    byProjectKey: {},
    projectKeyByThreadKey: {},
    pendingVisitsByThreadKey: {},
    recordVisit: (projectKey, url, at, options) => {
      const normalized = normalizeHistoryUrl(url);
      if (!normalized) return;
      updateHistory((state) => {
        const entries = state.byProjectKey[projectKey] ?? [];
        return {
          ...state,
          byProjectKey: evictExcessProjects({
            ...state.byProjectKey,
            [projectKey]: upsertHistoryEntry(entries, normalized, at, {
              ...options,
              insertOrdered: options?.insertOrdered || (entries[0]?.lastVisitedAt ?? at) > at,
            }),
          }),
        };
      });
    },
    setTitleForUrl: (projectKey, url, title, options) => {
      const normalized = normalizeHistoryUrl(url);
      const trimmed = title.trim().slice(0, BROWSER_HISTORY_MAX_TITLE_LENGTH);
      if (!normalized || trimmed.length === 0) return;
      updateHistory((state) => {
        const entries = state.byProjectKey[projectKey];
        if (!entries) return state;
        const host = options?.environmentHostname;
        let index = entries.findIndex((entry) => entry.url === normalized);
        for (const key of [visitLookupKey, titleLookupKey]) {
          if (index !== -1) break;
          const target = key(normalized, host);
          index = entries.findIndex((entry) => key(entry.url, host) === target);
        }
        const entry = entries[index];
        if (!entry || entry.title === trimmed || (entry.title && options?.onlyIfUntitled))
          return state;
        return {
          ...state,
          byProjectKey: {
            ...state.byProjectKey,
            [projectKey]: entries.with(index, { ...entry, title: trimmed }),
          },
        };
      });
    },
    removeUrl: (url) => {
      const normalized = normalizeHistoryUrl(url);
      if (!normalized) return;
      updateHistory((state) => {
        const byProjectKey = { ...state.byProjectKey };
        let changed = false;
        for (const [key, entries] of Object.entries(state.byProjectKey)) {
          const next = entries.filter((entry) => entry.url !== normalized);
          if (next.length === entries.length) continue;
          changed = true;
          if (next.length === 0) delete byProjectKey[key];
          else byProjectKey[key] = next;
        }
        return changed ? { ...state, byProjectKey } : state;
      });
    },
    registerThreadProject: (ref, projectKey) => {
      const threadKey = scopedThreadKey(ref);
      const state = get();
      const pendingVisits = state.pendingVisitsByThreadKey[threadKey];
      if (state.projectKeyByThreadKey[threadKey] === projectKey && !pendingVisits) return;
      const nextPendingVisits = { ...state.pendingVisitsByThreadKey };
      delete nextPendingVisits[threadKey];
      set({
        projectKeyByThreadKey: { ...state.projectKeyByThreadKey, [threadKey]: projectKey },
        pendingVisitsByThreadKey: nextPendingVisits,
      });
      updateHistory((shared) =>
        shared.projectKeyByThreadKey[threadKey] === projectKey
          ? shared
          : {
              ...shared,
              projectKeyByThreadKey: { ...shared.projectKeyByThreadKey, [threadKey]: projectKey },
            },
      );
      for (const visit of pendingVisits ?? [])
        get().recordVisit(projectKey, visit.url, visit.at, {
          insertOrdered: true,
          environmentHostname: visit.environmentHostname,
        });
      if (pendingVisits)
        recordPreviewTitles(ref, readThreadPreviewState(ref), {
          urls: pendingVisits.map((visit) => visit.url),
        });
    },
  });
});

if (typeof window !== "undefined") {
  try {
    historyChannel = new BroadcastChannel(BROWSER_HISTORY_STORAGE_KEY);
  } catch {
    // History still persists when the browser cannot send change notifications.
  }
  if (historyChannel) {
    historyChannel.onmessage = () => {
      void transactIndexedHistory().then(
        ({ history }) => useBrowserHistoryStore.setState({ byProjectKey: history.byProjectKey }),
        () => undefined,
      );
    };
  }
  const hydrate = (history: PersistedBrowserHistory) => {
    useBrowserHistoryStore.setState((state) => ({
      byProjectKey: history.byProjectKey,
      projectKeyByThreadKey: {
        ...migratePersistedThreadProjectKeys(history, history.byProjectKey),
        ...state.projectKeyByThreadKey,
      },
    }));
  };
  void transactIndexedHistory((history) => history).then(
    ({ history }) => hydrate(history),
    () => hydrate(readLegacyHistory()),
  );
  import.meta.hot?.dispose(() => {
    historyChannel?.close();
    historyChannel = undefined;
    void historyDatabase?.then(
      (db) => db.close(),
      () => undefined,
    );
  });
}

export function mergeBrowserHistoryState(
  persistedState: unknown,
  currentState: BrowserHistoryStoreState,
): BrowserHistoryStoreState {
  const migrated = migratePersistedBrowserHistoryState(persistedState);
  return {
    ...currentState,
    ...migrated,
    projectKeyByThreadKey: migratePersistedThreadProjectKeys(persistedState, migrated.byProjectKey),
    pendingVisitsByThreadKey: {},
  };
}

function migratePersistedThreadProjectKeys(
  persistedState: unknown,
  byProjectKey?: Record<string, BrowserHistoryEntry[]>,
): Record<string, string> {
  if (!persistedState || typeof persistedState !== "object") return {};
  const raw = (persistedState as { projectKeyByThreadKey?: unknown }).projectKeyByThreadKey;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === "string" && (!byProjectKey || Object.hasOwn(byProjectKey, entry[1])),
  );
  return Object.fromEntries(entries.slice(-MAX_PERSISTED_THREAD_MAPPINGS));
}

/**
 * History follows the sidebar's project rows, so a duplicate row shares the
 * history of the group it is listed under rather than keying by its own path.
 */
function deriveHistoryProjectKey(
  project: Project,
  projects: ReadonlyArray<Project>,
  settings: ProjectGroupingSettings,
  primaryEnvironmentId: EnvironmentId | null,
): string {
  return (
    buildPhysicalToLogicalProjectKeyMap({ projects, settings, primaryEnvironmentId }).get(
      derivePhysicalProjectKey(project),
    ) ?? deriveLogicalProjectKeyFromSettings(project, settings)
  );
}

/** Server threads name their project in the shell; drafts in the composer draft store. */
function readThreadProjectRef(ref: ScopedThreadRef): ScopedProjectRef | null {
  const projectId = readThreadShell(ref)?.projectId;
  if (projectId) return scopeProjectRef(ref.environmentId, projectId);
  const draft = useComposerDraftStore.getState().getDraftSessionByRef(ref);
  return draft ? scopeProjectRef(draft.environmentId, draft.projectId) : null;
}

/**
 * Registers the thread under its current project so queued visits and titles
 * land. Until the project loads, or client settings hydrate (the grouping is
 * unknown before then), the last registration stands and writes stay queued.
 */
function resolveThreadProjectKey(ref: ScopedThreadRef): string | undefined {
  const state = useBrowserHistoryStore.getState();
  const registered = state.projectKeyByThreadKey[scopedThreadKey(ref)];
  if (!isClientSettingsHydrated()) {
    void ensureClientSettingsHydrated().then(
      () => resolveThreadProjectKey(ref),
      () => undefined,
    );
    return registered;
  }
  const projectRef = readThreadProjectRef(ref);
  const project = projectRef ? readProject(projectRef) : null;
  if (!project) return registered;
  const projectKey = deriveHistoryProjectKey(
    project,
    readProjects(),
    selectProjectGroupingSettings(getClientSettings()),
    readPrimaryEnvironmentId(),
  );
  state.registerThreadProject(ref, projectKey);
  return projectKey;
}

export function recordVisitForThread(ref: ScopedThreadRef, url: string, at?: number): void {
  const threadKey = scopedThreadKey(ref);
  const projectKey = resolveThreadProjectKey(ref);
  const state = useBrowserHistoryStore.getState();
  const visitAt = at ?? Date.now();
  const connection = readPreparedConnection(ref.environmentId);
  const environmentHostname = connection ? new URL(connection.httpBaseUrl).hostname : null;
  if (!projectKey) {
    useBrowserHistoryStore.setState({
      pendingVisitsByThreadKey: addPendingByThread(state.pendingVisitsByThreadKey, threadKey, {
        url,
        at: visitAt,
        environmentHostname,
      }),
    });
    return;
  }
  state.recordVisit(projectKey, url, visitAt, { environmentHostname });
  // A page can settle before the address bar records its visit.
  recordPreviewTitles(ref, readThreadPreviewState(ref), { urls: [url] });
}

/**
 * History is shared across a project's threads and settled sessions are retained,
 * so replaying an old settle would clobber another thread's newer title. Visits
 * only fill untitled entries; settles apply only pages that loaded or retitled.
 */
function recordPreviewTitles(
  ref: ScopedThreadRef,
  preview: ThreadPreviewState,
  only:
    | { readonly urls: ReadonlyArray<string> }
    | { readonly changedSince: ThreadPreviewState["sessions"] },
): void {
  const state = useBrowserHistoryStore.getState();
  const projectKey = state.projectKeyByThreadKey[scopedThreadKey(ref)];
  if (!projectKey) return;
  const connection = readPreparedConnection(ref.environmentId);
  const environmentHostname = connection ? new URL(connection.httpBaseUrl).hostname : null;
  const titleKey = (url: string) => {
    const normalized = normalizeHistoryUrl(url);
    return normalized ? titleLookupKey(normalized, environmentHostname) : null;
  };
  const visitKeys = "urls" in only ? new Set(only.urls.map(titleKey)) : null;
  // Resizes and list reconciles replace a session without loading a new page.
  const settledAgain = (session: PreviewSessionSnapshot, previous?: PreviewSessionSnapshot) =>
    previous?.navStatus._tag === "Success" &&
    session.navStatus._tag === "Success" &&
    previous.navStatus.url === session.navStatus.url &&
    previous.navStatus.title === session.navStatus.title;
  const include = (session: PreviewSessionSnapshot, url: string) =>
    "changedSince" in only
      ? !settledAgain(session, only.changedSince[session.tabId])
      : (visitKeys?.has(titleKey(url)) ?? false);
  // A fill uses the newest eligible title first because it only sets an untitled entry.
  const sessions = Object.values(preview.sessions)
    .filter((session) => {
      const status = session.navStatus;
      return (
        session.profileId !== INCOGNITO_BROWSER_PROFILE_ID &&
        status._tag === "Success" &&
        status.title &&
        include(session, status.url)
      );
    })
    .sort((a, b) =>
      "urls" in only
        ? b.updatedAt.localeCompare(a.updatedAt)
        : a.updatedAt.localeCompare(b.updatedAt),
    );
  for (const session of sessions) {
    const status = session.navStatus;
    if (status._tag !== "Success") continue;
    state.setTitleForUrl(projectKey, status.url, status.title, {
      environmentHostname,
      onlyIfUntitled: "urls" in only,
    });
  }
}

/** Records settled page titles for every thread with previews, for the life of the page. */
export function startPreviewTitleRecording(): () => void {
  return subscribePreviewSessionChanges((ref, next, previous) => {
    if (next.sessions !== previous.sessions) {
      recordPreviewTitles(ref, next, { changedSince: previous.sessions });
    }
  });
}

// Keep the project buckets for writes and local-server aliases. Reads span all projects.
export function recentBrowserHistory(byProjectKey: BrowserHistoryStoreState["byProjectKey"]) {
  const entries = new Map<string, BrowserHistoryEntry>();
  for (const visits of Object.values(byProjectKey)) {
    for (const visit of visits) {
      const previous = entries.get(visit.url);
      const latest = previous && previous.lastVisitedAt >= visit.lastVisitedAt ? previous : visit;
      const title = latest.title ?? previous?.title ?? visit.title;
      entries.set(visit.url, title && !latest.title ? { ...latest, title } : latest);
    }
  }
  return Array.from(entries.values()).sort((a, b) => b.lastVisitedAt - a.lastVisitedAt);
}

const historyBySnapshot = new WeakMap<
  BrowserHistoryStoreState["byProjectKey"],
  BrowserHistoryEntry[]
>();
const NO_HISTORY: readonly BrowserHistoryEntry[] = [];

export function useRecentBrowserHistory(enabled: boolean) {
  const byProjectKey = useBrowserHistoryStore((state) => (enabled ? state.byProjectKey : null));
  if (!byProjectKey) return NO_HISTORY;
  const cached = historyBySnapshot.get(byProjectKey);
  if (cached) return cached;
  const recent = recentBrowserHistory(byProjectKey);
  historyBySnapshot.set(byProjectKey, recent);
  return recent;
}

export function resetBrowserHistoryForTests(): void {
  useBrowserHistoryStore.setState({
    byProjectKey: {},
    projectKeyByThreadKey: {},
    pendingVisitsByThreadKey: {},
  });
}
