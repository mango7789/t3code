import { isPublicFaviconHost } from "@t3tools/shared/hostClassification";
import { faviconKey } from "~/browserFaviconLogic";
import { chatFavicon, useBrowserFaviconStore } from "~/browserFaviconStore";
import { LRUCache } from "~/lib/lruCache";
import { create } from "zustand";
import { recentBrowserHistory, useBrowserHistoryStore } from "~/browserHistoryStore";

const useTitleCache = create<ReadonlyMap<string, string>>(() => new Map());
const pending = new Set<string>();
const retryPasted = new Set<string>();

function usableTitle(value: string | undefined | null) {
  const label = value
    ?.replace(/[\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (
    !label ||
    /^https?:\/\//iu.test(label) ||
    /^(?:sign in|log in|login|登录|登入|请登录|just a moment|access denied|loading)(?:\s|[.…\-|_]|$)/iu.test(
      label,
    )
  )
    return;
  return label.slice(0, 180);
}

type Visits = ReturnType<typeof useBrowserHistoryStore.getState>["byProjectKey"];
const byHistory = new WeakMap<Visits, Map<string, string>>();
function historyTitle(visits: Visits, href: string) {
  let index = byHistory.get(visits);
  if (!index) {
    index = new Map();
    for (const entry of recentBrowserHistory(visits)) {
      const title = usableTitle(entry.title);
      if (title) index.set(entry.url, title);
    }
    byHistory.set(visits, index);
  }
  return index.get(href);
}

const failures = new LRUCache<number>(256, 256 * 4096);
type Job = () => Promise<void>;
const queue: Job[] = [];
const pastes: Job[] = [];
let visiting = false;
let active = 0;

function drain() {
  while (active < 4) {
    const paste = !visiting && pastes.length > 0;
    const run = (paste ? pastes : queue).shift();
    if (!run) return;
    if (paste) visiting = true;
    active++;
    void run().finally(() => {
      if (paste) visiting = false;
      active--;
      drain();
    });
  }
}

function reserve(key: string, pasted = false) {
  if (pending.has(key) || (!pasted && (failures.peek(key) ?? 0) > Date.now())) return false;
  pending.add(key);
  return true;
}

function finish(key: string, success: boolean) {
  pending.delete(key);
  if (!success) failures.set(key, Date.now() + 60_000, key.length * 2);
}

export function prefetchLink(
  origin: string,
  href: string | undefined,
  needsIcon: boolean,
  pasted = false,
) {
  const read = window.desktopBridge?.readLinkMetadata;
  if (!read) return;
  const url = new URL(origin);
  if (url.port || !isPublicFaviconHost(url.hostname)) return;
  if (href && pasted && pending.has(href)) retryPasted.add(href);
  const title =
    !!href &&
    href.length <= 4096 &&
    !useTitleCache.getState().has(href) &&
    !historyTitle(useBrowserHistoryStore.getState().byProjectKey, href) &&
    reserve(href, pasted);
  const icon =
    needsIcon &&
    !chatFavicon(useBrowserFaviconStore.getState().byKey, origin) &&
    reserve(url.hostname);
  if (!title && !icon) return;
  const jobs = pasted && title ? pastes : queue;
  jobs.push(async () => {
    const started = Date.now();
    const result = await read({
      url: title ? href : origin,
      title,
      icon,
      pasted: pasted && title,
    }).catch(() => null);
    if (title) {
      const value = usableTitle(result?.title);
      finish(href, !!value);
      if (retryPasted.delete(href) && !pasted && !value) prefetchLink(origin, href, false, true);
      if (value) {
        const next = new Map(useTitleCache.getState());
        if (next.size >= 256) next.delete(next.keys().next().value!);
        next.set(href, value);
        useTitleCache.setState(next, true);
      }
    }
    if (icon) {
      const key = faviconKey("chat", origin, null);
      finish(url.hostname, !!result?.icon);
      if (key && result?.icon)
        useBrowserFaviconStore.getState().recordFavicon(key, result.icon, started);
    }
  });
  drain();
}

function shortLabel(url: URL) {
  const host = url.host.replace(/^www\./u, "");
  const path = url.pathname.split("/").filter(Boolean);
  if (host === "github.com" && path.length >= 2) return path.slice(0, 2).join("/");
  return host;
}

export function useLinkTitle(url: URL, fallback?: string) {
  const visited = useBrowserHistoryStore((state) => historyTitle(state.byProjectKey, url.href));
  const title = useTitleCache((state) => state.get(url.href));
  return visited ?? title ?? fallback ?? shortLabel(url);
}
