import {
  commandHighlightLanguage,
  commandPresentation,
} from "@t3tools/client-runtime/work-log/command-label";
import type { EmbeddedScript } from "@t3tools/client-runtime/work-log/embedded-scripts";
import { Suspense, use } from "react";

import { useRenderedAppearance } from "../../hooks/useTheme";
import { LRUCache } from "../../lib/lruCache";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { HighlightedTokens } from "./HighlightedTokens";

const WORD_CLASS_NAME = "[overflow-wrap:anywhere]";
const NO_EMBEDDED_SCRIPTS: ReadonlyArray<EmbeddedScript> = [];
const embeddedScriptsCache = new LRUCache<ReadonlyArray<EmbeddedScript>>(512, 2_000_000);

let embeddedScriptsModule:
  | Promise<typeof import("@t3tools/client-runtime/work-log/embedded-scripts")>
  | undefined;
function loadEmbeddedScripts() {
  embeddedScriptsModule ??= import("@t3tools/client-runtime/work-log/embedded-scripts");
  return embeddedScriptsModule;
}

function cachedEmbeddedScripts(
  code: string,
  parse: (source: string) => ReadonlyArray<EmbeddedScript>,
): ReadonlyArray<EmbeddedScript> {
  const cached = embeddedScriptsCache.get(code);
  if (cached !== null) return cached;
  const parsed = parse(code);
  const result = parsed.length === 0 ? NO_EMBEDDED_SCRIPTS : parsed;
  let size = Math.max(128, code.length * 2);
  for (const script of result) size += script.text.length * 10 + 64;
  embeddedScriptsCache.set(code, result, size);
  return result;
}

// Match highlighted layout to prevent reflow when the grammar arrives.
function PlainWords({ code }: { code: string }) {
  return code.split(/(\s+)/u).map((part, index) =>
    index % 2 === 1 || part === "" ? (
      part
    ) : (
      // oxlint-disable-next-line react/no-array-index-key -- positions are stable for one string
      <span key={index} className={WORD_CLASS_NAME}>
        {part}
      </span>
    ),
  );
}

function HighlightedCommand({ code, theme }: { code: string; theme: "light" | "dark" }) {
  const { embeddedScripts } = use(loadEmbeddedScripts());
  const language = commandHighlightLanguage(code);
  const embedded =
    language === "shellscript" ? cachedEmbeddedScripts(code, embeddedScripts) : NO_EMBEDDED_SCRIPTS;
  return (
    <HighlightedTokens
      code={code}
      language={language}
      embedded={embedded}
      theme={theme}
      wordClassName={WORD_CLASS_NAME}
    />
  );
}

export function ShellCommandBlock({
  command,
  compact = false,
}: {
  command: string;
  compact?: boolean;
}) {
  const resolvedTheme = useRenderedAppearance();
  const { host, code } = commandPresentation(command);
  if (!code) return null;
  const visible = compact ? code.slice(0, 384) : code;
  const plain = compact ? visible : <PlainWords code={visible} />;
  return (
    <span className="text-foreground/85">
      {host ? (
        <span className="mr-2 rounded bg-primary/10 px-1 py-px font-medium text-primary">
          {host}
        </span>
      ) : null}
      {visible.length > 16384 ? (
        visible
      ) : (
        <RenderErrorBoundary fallback={plain} resetKeys={[code]}>
          <Suspense fallback={plain}>
            <HighlightedCommand code={visible} theme={resolvedTheme} />
          </Suspense>
        </RenderErrorBoundary>
      )}
      {code.slice(visible.length)}
    </span>
  );
}
