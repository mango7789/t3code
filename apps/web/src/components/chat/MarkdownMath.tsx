import katex from "katex";
import "katex/dist/katex.min.css";
import type { ReactNode } from "react";

export default function MarkdownMath({
  tex,
  display,
  children,
}: {
  tex: string;
  display: boolean;
  children: ReactNode;
}) {
  let html: string;
  try {
    html = katex.renderToString(tex, {
      displayMode: display,
      trust: false,
      maxSize: 20,
      throwOnError: true,
    });
  } catch {
    return children;
  }
  return <span data-thread-find-ignore dangerouslySetInnerHTML={{ __html: html }} />;
}
