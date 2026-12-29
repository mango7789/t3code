import { useEffectEvent, useLayoutEffect, useRef } from "react";

/** Bind a pick to the focused query. A specific row must still exist when the results arrive. */
export function usePendingSearchPick(
  query: string,
  waiting: boolean | "filtering",
  pick: (key: string | null) => void | "wait",
  flush?: () => void,
) {
  const pending = useRef<{
    input: HTMLInputElement;
    query: string;
    key: string | null;
    filtering: boolean;
  } | null>(null);
  const cancel = () => {
    pending.current = null;
  };
  const defer = (input: Element | null, key: string | null = null) => {
    if (!(input instanceof HTMLInputElement) || input.value !== query) return;
    pending.current = { input, query, key, filtering: waiting === "filtering" };
    if (waiting !== "filtering") flush?.();
  };
  const submit = useEffectEvent((input: HTMLInputElement, key: string | null) => {
    if (pick(key) === "wait") defer(input, key);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Resolve the user's pick against the committed results before another input can change the highlight.
  useLayoutEffect(() => {
    const request = pending.current;
    // Once the local filter catches up, let the caller pick a title immediately
    // or defer again for a message. Never flush the search for the previous text.
    if (!request || waiting === "filtering" || (waiting && !request.filtering)) return;
    pending.current = null;
    const { input, key } = request;
    if (
      request.query === query &&
      input.value === query &&
      input.ownerDocument.activeElement === input
    ) {
      submit(input, key);
    }
  }, [query, waiting]);
  return { cancel, defer };
}
