import type { LegendListRef } from "@legendapp/list/react";
import { type RefObject, useState } from "react";
import { useStableCallback } from "./useStableCallback";

/** Refresh scroll-derived UI when layout changes without a scroll event. */
export function useLegendListRef(listRef: RefObject<LegendListRef | null>, onChange: () => void) {
  const notify = useStableCallback(onChange);
  return (list: LegendListRef | null) => {
    listRef.current = list;
    if (!list) return;
    const state = list.getState();
    const stops = [
      state.listen("totalSize", notify),
      state.listen("headerSize", notify),
      state.listen("footerSize", notify),
      state.listen("isAtStart", notify),
      state.listen("isAtEnd", notify),
    ];
    notify();
    return () => {
      for (const stop of stops) stop();
      listRef.current = null;
    };
  };
}

export function useLegendListScrollFade(listRef: RefObject<LegendListRef | null>) {
  const [scrollFade, setScrollFade] = useState({ top: false, bottom: false });
  const updateScrollFade = () => {
    const metrics = listRef.current?.getState();
    if (!metrics) return;
    const top = !metrics.isAtStart;
    const bottom = !metrics.isAtEnd;
    setScrollFade((current) =>
      current.top === top && current.bottom === bottom ? current : { top, bottom },
    );
  };
  const scrollRef = useLegendListRef(listRef, updateScrollFade);
  return { scrollFade, updateScrollFade, scrollRef };
}
