import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";
import { useState } from "react";
import { observeResize } from "~/lib/observeResize";

export function useHtmlRenderHeight(
  reference: HtmlRenderReference,
  contentHeight: number | undefined,
  zoom = 1,
) {
  const [estimate, setEstimate] = useState(() =>
    htmlRenderFrameHeight(reference, HTML_RENDER_COLUMN_WIDTH),
  );
  if (contentHeight !== undefined || (reference.heights?.length ?? 0) < 2) {
    return {
      height: htmlRenderFrameHeight(reference, HTML_RENDER_COLUMN_WIDTH, contentHeight),
      widthProbe: null,
    };
  }
  const measure = (box: HTMLDivElement) => {
    let height = htmlRenderFrameHeight(reference, box.clientWidth / zoom);
    setEstimate(height);
    return observeResize(box, ([entry]) => {
      if (!entry) return;
      const next = htmlRenderFrameHeight(reference, Math.round(entry.contentRect.width) / zoom);
      if (height === next) return;
      height = next;
      setEstimate(next);
    });
  };
  // Observing the frame itself feeds its new height back into the same resize delivery.
  return { height: estimate, widthProbe: <div aria-hidden="true" className="h-0" ref={measure} /> };
}
