import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ProjectEntry } from "@t3tools/contracts";
import { useAtomMount, useAtomSubscribe } from "@effect/atom-react";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { useMessages, msg } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { environmentCatalog } from "~/connection/catalog";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";

// Query wrappers unmount between panels. Weak keys keep this snapshot tied to
// the environment's query lifetime without starting a second request on a miss.
const recentListings = new WeakMap<
  object,
  { at: number; generation: number; entries: readonly ProjectEntry[] }
>();

function recentListing(atom: object, generation: number) {
  const cached = recentListings.get(atom);
  return cached && generation === cached.generation && Date.now() - cached.at < 30_000
    ? cached.entries
    : undefined;
}

// Restore reachable, previously expanded folders in one tree update. As with a
// refresh, validate the selected file's ancestors and visible rows on demand.
function initialListings(
  environmentId: EnvironmentId,
  cwd: string,
  generation: number,
  expanded: ReadonlySet<string> | undefined,
) {
  const listings = new Map<string, readonly ProjectEntry[]>();
  const visit = (directoryPath: string) => {
    const atom = projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath } });
    const entries = recentListing(atom, generation);
    if (!entries) return;
    listings.set(directoryPath, entries);
    if (!expanded?.size) return;
    for (const entry of entries) {
      if (entry.kind === "directory" && expanded.has(entry.path + "/")) visit(entry.path);
    }
  };
  visit("");
  return listings;
}

function directChildren(entries: readonly ProjectEntry[], directoryPath: string) {
  return entries.filter(
    (entry) => entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))) === directoryPath,
  );
}

function flattenDirectories(directories: ReadonlyMap<string, readonly ProjectEntry[]>) {
  const entries: ProjectEntry[] = [];
  const visit = (path: string) => {
    for (const entry of directories.get(path) ?? []) {
      entries.push(entry);
      if (entry.kind === "directory") visit(entry.path);
    }
  };
  visit("");
  return entries;
}

function firstReachableError(
  errors: ReadonlyMap<string, string>,
  entries: readonly ProjectEntry[],
) {
  if (errors.size === 0) return null;
  const reachable = new Set([""]);
  for (const entry of entries) {
    if (entry.kind === "directory") reachable.add(entry.path);
  }
  for (const [path, error] of errors) {
    if (reachable.has(path)) return error;
  }
  return null;
}

export function useDirectoryEntries(
  environmentId: EnvironmentId,
  cwd: string,
  expanded?: ReadonlySet<string>,
) {
  const m = useMessages();
  const sessionGeneration = environmentCatalog.sessionGenerationAtom(environmentId);
  const [directories, setDirectories] = useState(() =>
    initialListings(environmentId, cwd, appAtomRegistry.get(sessionGeneration), expanded),
  );
  const [errors, setErrors] = useState(new Map<string, string>());
  const [isPending, setIsPending] = useState(true);
  const [loadingDirectories, setLoadingDirectories] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // Source of truth for `directories`, so a listing can purge folders it no longer holds.
  const listings = useRef(directories);
  const requests = useRef(new Map<string, Promise<void>>());
  const detachedRequests = useRef(new Map<string, Promise<void>>());
  const followUpRefreshes = useRef(new Map<string, Promise<void>>());
  const loaded = useRef(new Set<string>());
  const requested = useRef(new Set(directories.keys()));
  // A restored listing, like a refreshed one, is stale until it appears on screen.
  const stale = useRef(new Set(directories.keys()));
  const active = useRef(true);
  const running = useRef(0);
  const waiting = useRef<Array<() => void>>([]);

  const startRequest = (directoryPath: string, refresh: boolean): Promise<void> => {
    loaded.current.add(directoryPath);
    requested.current.add(directoryPath);
    stale.current.delete(directoryPath);
    const atom = projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath } });
    const detached = detachedRequests.current.get(directoryPath);
    const generation = appAtomRegistry.get(sessionGeneration);
    const restored = refresh || detached ? undefined : recentListing(atom, generation);
    // Revalidate restored rows in the background. Only a cold folder needs a spinner.
    const showLoading = directoryPath !== "" && !refresh && !restored;
    if (requests.current.size === 0) setIsPending(true);
    if (restored && restored !== listings.current.get(directoryPath)) {
      listings.current = new Map(listings.current).set(directoryPath, restored);
      setDirectories(listings.current);
    } else if (showLoading) {
      setLoadingDirectories((previous) => new Set(previous).add(directoryPath));
    }
    const request = (async () => {
      // A shared query still waiting would join the removed folder's read.
      if (detached) await detached;
      if (running.current >= 4) await new Promise<void>((resolve) => waiting.current.push(resolve));
      else running.current++;
      const result = active.current
        ? await executeAtomQuery(appAtomRegistry, atom, {
            refresh: true,
            reportFailure: false,
            reportDefect: false,
          })
        : undefined;
      const next = waiting.current.shift();
      if (next) next();
      else running.current--;
      return result;
    })()
      .then((result) => {
        // A request is dropped from `requests` when its folder disappears, so its read is stale.
        if (!active.current || !result || requests.current.get(directoryPath) !== request) return;
        if (result._tag === "Success") {
          const children = directChildren(result.value.entries, directoryPath);
          if (children.length <= 2000)
            recentListings.set(atom, { at: Date.now(), generation, entries: children });
          else recentListings.delete(atom);
          const listed = listings.current.get(directoryPath);
          const childDirectories = new Set(
            children.filter((entry) => entry.kind === "directory").map((entry) => entry.path),
          );
          const prefix = directoryPath === "" ? "" : `${directoryPath}/`;
          const removed = [...requested.current].filter((path) => {
            if (path === directoryPath || !path.startsWith(prefix)) return false;
            const slash = path.indexOf("/", prefix.length);
            return !childDirectories.has(slash === -1 ? path : path.slice(0, slash));
          });
          for (const path of removed) {
            recentListings.delete(
              projectEnvironment.listEntries({
                environmentId,
                input: { cwd, directoryPath: path },
              }),
            );
            loaded.current.delete(path);
            requested.current.delete(path);
            stale.current.delete(path);
            const detachedRequest = requests.current.get(path);
            if (detachedRequest) detachedRequests.current.set(path, detachedRequest);
            requests.current.delete(path);
            followUpRefreshes.current.delete(path);
          }
          // A refresh that finds a folder as it was publishes nothing, so the tree is not rebuilt.
          const unchanged =
            removed.length === 0 &&
            listed?.length === children.length &&
            children.every((entry, index) => {
              const known = listed[index]!;
              return (
                entry.path === known.path &&
                entry.kind === known.kind &&
                entry.ignored === known.ignored
              );
            });
          if (!unchanged) {
            const next = new Map(listings.current).set(directoryPath, children);
            for (const path of removed) next.delete(path);
            listings.current = next;
            setDirectories(next);
          }
          if (removed.length > 0)
            setLoadingDirectories((previous) => {
              const remaining = new Set(previous);
              for (const path of removed) remaining.delete(path);
              return remaining;
            });
          setErrors((previous) => {
            const cleared = [directoryPath, ...removed].filter((path) => previous.has(path));
            if (cleared.length === 0) return previous;
            const remaining = new Map(previous);
            for (const path of cleared) remaining.delete(path);
            return remaining;
          });
        } else {
          recentListings.delete(atom);
          if (listings.current.has(directoryPath) && !refresh) {
            listings.current = new Map(listings.current);
            listings.current.delete(directoryPath);
            setDirectories(listings.current);
          }
          loaded.current.delete(directoryPath);
          const cause = Cause.squash(result.cause);
          setErrors((previous) =>
            new Map(previous).set(
              directoryPath,
              thrownErrorMessage(cause, m) ?? m(msg("Unable to load folder.")),
            ),
          );
        }
      })
      .finally(() => {
        if (detachedRequests.current.get(directoryPath) === request)
          detachedRequests.current.delete(directoryPath);
        const current = requests.current.get(directoryPath) === request;
        if (current) requests.current.delete(directoryPath);
        if (!active.current) return;
        if (current && requests.current.size === 0) setIsPending(false);
        if (showLoading && current)
          setLoadingDirectories((previous) => {
            const next = new Set(previous);
            next.delete(directoryPath);
            return next;
          });
      });
    requests.current.set(directoryPath, request);
    return request;
  };

  const load = function loadDirectory(directoryPath: string, refresh = false): Promise<void> {
    const existing = requests.current.get(directoryPath);
    if (existing) {
      if (!refresh) return existing;
      let followUp = followUpRefreshes.current.get(directoryPath);
      if (!followUp) {
        followUp = existing.then(() => {
          if (followUpRefreshes.current.get(directoryPath) !== followUp) return;
          followUpRefreshes.current.delete(directoryPath);
          if (active.current && requested.current.has(directoryPath))
            return loadDirectory(directoryPath, true);
        });
        followUpRefreshes.current.set(directoryPath, followUp);
      }
      return followUp;
    }
    if (!refresh && loaded.current.has(directoryPath)) return Promise.resolve();
    return startRequest(directoryPath, refresh);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the root directory read on mount and marks the hook inactive so late reads are ignored
  useEffect(() => {
    active.current = true;
    if (!requests.current.has("") && !loaded.current.has("")) void startRequest("", false);
    return () => {
      active.current = false;
    };
  }, [startRequest]);

  // A folder read fails at once while its environment is unreachable; read it again once a new
  // session is up rather than leaving the error until someone retries by hand.
  // A listener alone does not compute the atom, so nothing would follow the connection.
  useAtomMount(sessionGeneration);
  useAtomSubscribe(sessionGeneration, () => {
    for (const path of errors.keys()) void load(path);
  });

  const entries = flattenDirectories(directories);
  const error = firstReachableError(errors, entries);

  const expand = (directoryPath: string) => {
    if (!stale.current.has(directoryPath)) void load(directoryPath);
  };

  // Reads the root and every failed folder with its ancestors, so Retry reaches collapsed folders.
  // Every other listed folder waits for `revalidate`, so a refresh costs what is on screen.
  const refresh = () => {
    if (!active.current) return;
    for (const path of requested.current) if (path !== "") stale.current.add(path);
    void load("", true);
    for (const path of errors.keys()) revalidate(path);
  };

  /** Reads again the stale listings that put a row on screen: `directoryPath` and its ancestors. */
  const revalidate = (directoryPath: string) => {
    if (!active.current) return;
    for (
      let end = directoryPath.length;
      end > 0 && stale.current.size > 0;
      end = directoryPath.lastIndexOf("/", end - 1)
    ) {
      const path = directoryPath.slice(0, end);
      if (stale.current.delete(path)) void load(path, loaded.current.has(path));
    }
  };

  return {
    entries,
    load,
    expand,
    refresh,
    revalidate,
    isPending,
    loadingDirectories,
    ready: directories.has(""),
    error,
  };
}
