import { FaviconBitmap } from "../FaviconBitmap";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { type ReactNode, useState } from "react";

import { useFaviconForThreadUrl } from "~/browserFaviconStore";
import { siteIcon } from "../siteIcon";
import { cn } from "~/lib/utils";

import { BrowserMockup } from "./BrowserMockup";

export function FaviconImage(props: {
  sources: ReadonlyArray<string | null | undefined>;
  fallback: ReactNode;
  className?: string | undefined;
}) {
  const sources = props.sources.filter((source): source is string => Boolean(source));
  return (
    <FaviconImageAttempt
      key={sources.join("\0")}
      sources={sources}
      fallback={props.fallback}
      className={props.className}
    />
  );
}

function FaviconImageAttempt(props: {
  sources: ReadonlyArray<string>;
  fallback: ReactNode;
  className?: string | undefined;
}) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const source = props.sources.find((candidate) => !failed.has(candidate));
  if (!source) return props.fallback;
  return (
    <FaviconBitmap
      src={source}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={props.className}
      onError={() => setFailed((current) => new Set(current).add(source))}
    />
  );
}

export function PreviewFaviconIcon(props: {
  threadRef: ScopedThreadRef;
  url: string;
  className?: string | undefined;
}) {
  const source = useFaviconForThreadUrl(props.threadRef, props.url);
  const className = cn("size-7 shrink-0", props.className);
  const { brand, captured } = siteIcon(URL.parse(props.url)?.hostname ?? "", className, source);
  return (
    <FaviconImage
      sources={[captured]}
      fallback={brand ?? <BrowserMockup className={className} />}
      className={cn("rounded object-contain", className)}
    />
  );
}
