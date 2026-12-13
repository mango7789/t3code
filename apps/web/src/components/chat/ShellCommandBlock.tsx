import {
  commandHighlightLanguage,
  commandPresentation,
} from "@t3tools/client-runtime/work-log/command-label";
import { Suspense, use } from "react";

import { useRenderedAppearance } from "../../hooks/useTheme";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { HighlightedTokens } from "./HighlightedTokens";

const WORD_CLASS_NAME = "[overflow-wrap:anywhere]";

let embeddedScriptsModule:
  | Promise<typeof import("@t3tools/client-runtime/work-log/embedded-scripts")>
  | undefined;
function loadEmbeddedScripts() {
  embeddedScriptsModule ??= import("@t3tools/client-runtime/work-log/embedded-scripts");
  return embeddedScriptsModule;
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
  const embedded = language === "shellscript" ? embeddedScripts(code) : [];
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
