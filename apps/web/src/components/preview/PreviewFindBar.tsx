import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { FindBar } from "../FindBar";
import { previewBridge } from "./previewBridge";

interface PreviewFindBarProps {
  readonly tabId: string;
  readonly focusRequestId: number;
  readonly onClose: () => void;
}

export function PreviewFindBar({ tabId, focusRequestId, onClose }: PreviewFindBarProps) {
  const gt = useGT();
  const [{ query, active, matches }, setFind] = useState({ query: "", active: -1, matches: -1 });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to Chromium find results for this tab and stops the search on unmount
  useEffect(() => {
    if (!previewBridge) return;
    const unsubscribe = previewBridge.onFindResult((event) => {
      if (event.tabId !== tabId) return;
      // Chromium can send the ordinal and count separately, using -1 for an unchanged field.
      setFind((previous) => {
        if (!previous.query) return previous;
        const active = event.activeMatchOrdinal >= 0 ? event.activeMatchOrdinal : previous.active;
        const matches = event.matches >= 0 ? event.matches : previous.matches;
        return active === previous.active && matches === previous.matches
          ? previous
          : { query: previous.query, active, matches };
      });
    });
    return () => {
      unsubscribe();
      void previewBridge?.stopFindInPage(tabId).catch(() => undefined);
    };
  }, [tabId]);

  const search = (text: string, options: { forward: boolean; newSession: boolean }) => {
    if (!previewBridge) return;
    void previewBridge.findInPage(tabId, text, options).catch(() => undefined);
  };

  const handleQueryChange = (next: string) => {
    setFind({ query: next, active: -1, matches: -1 });
    if (next.length === 0) {
      void previewBridge?.stopFindInPage(tabId).catch(() => undefined);
      return;
    }
    search(next, { forward: true, newSession: true });
  };

  const step = (forward: boolean) => {
    if (query.length === 0) return;
    search(query, { forward, newSession: false });
  };

  const canStep = matches > 0 && active >= 0;
  return (
    <FindBar
      label={gt`Find in page`}
      query={query}
      countLabel={matches === 0 ? "0/0" : canStep ? `${active}/${matches}` : ""}
      noResults={matches === 0}
      navigationDisabled={!canStep}
      focusRequestId={focusRequestId}
      onQueryChange={handleQueryChange}
      onStep={step}
      onClose={onClose}
    />
  );
}
