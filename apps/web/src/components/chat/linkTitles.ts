import { create } from "zustand";
import { recentBrowserHistory, useBrowserHistoryStore } from "~/browserHistoryStore";

const useTitleCache = create<ReadonlyMap<string, string>>(() => new Map());
const pending = new Set<string>();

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

// Only explicit pastes may start network activity. Draft rendering and timeline replay are local.
export function prefetchLinkTitle(url: URL) {
  const read = window.desktopBridge?.readLinkTitle;
  const href = url.href;
  if (
    !read ||
    href.length > 4096 ||
    pending.size >= 4 ||
    pending.has(href) ||
    useTitleCache.getState().has(href) ||
    historyTitle(useBrowserHistoryStore.getState().byProjectKey, href)
  )
    return;
  pending.add(href);
  void read(href)
    .then((value) => {
      const title = usableTitle(value);
      if (!title) return;
      const next = new Map(useTitleCache.getState());
      if (next.size >= 256) next.delete(next.keys().next().value!);
      next.set(href, title);
      useTitleCache.setState(next, true);
    })
    .catch(() => undefined)
    .finally(() => pending.delete(href));
}

function shortLabel(url: URL) {
  const host = url.host.replace(/^www\./u, "");
  const path = url.pathname.split("/").filter(Boolean);
  if (host === "github.com" && path.length >= 2) return path.slice(0, 2).join("/");
  return host;
}

export function useLinkTitle(url: URL) {
  const visited = useBrowserHistoryStore((state) => historyTitle(state.byProjectKey, url.href));
  const title = useTitleCache((state) => state.get(url.href));
  return visited ?? title ?? shortLabel(url);
}
