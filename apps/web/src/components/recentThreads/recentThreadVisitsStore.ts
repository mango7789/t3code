/** This window's thread visits, most recent first. Lives in memory only. */
let visits: readonly string[] = [];

export function readThreadVisits(): readonly string[] {
  return visits;
}

export function recordThreadVisit(threadKey: string): void {
  visits = [threadKey, ...visits.filter((key) => key !== threadKey)];
}

let switcherOpen = false;
const switcherOpenListeners = new Set<() => void>();

export function isRecentThreadSwitcherOpen(): boolean {
  return switcherOpen;
}

export function setRecentThreadSwitcherOpen(open: boolean): void {
  if (open === switcherOpen) return;
  switcherOpen = open;
  for (const listener of switcherOpenListeners) listener();
}

export function subscribeToRecentThreadSwitcherOpen(listener: () => void): () => void {
  switcherOpenListeners.add(listener);
  return () => switcherOpenListeners.delete(listener);
}

// Only a collapsed main header handles the shortcut. Background tabs can keep their headers mounted.
const pickers = new Map<string, () => void>();

export function registerThreadPicker(key: string, open: () => void) {
  pickers.set(key, open);
  return () => {
    if (pickers.get(key) === open) pickers.delete(key);
  };
}

export function openThreadPicker(key: string) {
  const open = pickers.get(key);
  if (!open) return false;
  open();
  return true;
}
