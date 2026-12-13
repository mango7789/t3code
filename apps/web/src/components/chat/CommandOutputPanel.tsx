import type { CommandOutputView } from "@t3tools/client-runtime/state/command-output";
import type { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { TERMINAL_PALETTES, terminalOutputSpans } from "@t3tools/shared/terminalOutput";
import { T, Var } from "gt-react";
import { useLayoutEffect, useRef } from "react";

import { useTheme } from "../../hooks/useTheme";
import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import type { TurnItemSource } from "./timelineRowContext";

const FOLLOW_SLACK_PX = 8;

// Limit highlighting to unified diff hunks. Shell traces and ordinary +/- log lines
// outside the declared ranges keep their original formatting.
export function renderDiffOutput(text: string) {
  if (!text.includes("@@ -") || text.length > 524288) return null;
  const parts = [];
  let before = 0;
  let after = 0;
  let start = 0;
  let style = "";
  const plain = text.replace(/\u001b\[[\d;:]*m/gu, "");
  for (const match of plain.matchAll(/[^\n]*\n|[^\n]+$/gu)) {
    const line = match[0];
    const header = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/u.exec(line);
    let next = "";
    if (header) {
      before = Number(header[1] ?? 1);
      after = Number(header[2] ?? 1);
      next = "text-primary";
    } else if (line.startsWith("-") && before > 0) {
      before--;
      next = "bg-diff-deletion/10 text-diff-deletion-foreground";
    } else if (line.startsWith("+") && after > 0) {
      after--;
      next = "bg-diff-addition/10 text-diff-addition-foreground";
    } else if (line.startsWith(" ") && before > 0 && after > 0) {
      before--;
      after--;
    } else if (!line.startsWith("\\ ")) {
      before = after = 0;
      if (/^(?:diff --git |--- |\+\+\+ )/u.test(line)) next = "text-foreground";
    }
    if (next === style) continue;
    if (match.index > start) {
      parts.push(
        style ? (
          <span key={start} className={style}>
            {plain.slice(start, match.index)}
          </span>
        ) : (
          plain.slice(start, match.index)
        ),
      );
    }
    start = match.index;
    style = next;
  }
  if (!style && !parts.length) return null;
  parts.push(
    style ? (
      <span key={start} className={style}>
        {plain.slice(start)}
      </span>
    ) : (
      plain.slice(start)
    ),
  );
  return parts;
}

export function useCommandOutputStreaming(environmentId: EnvironmentId): boolean {
  return (
    useServerConfigs().get(environmentId)?.environment.capabilities.commandOutputStreaming === true
  );
}

/**
 * Output of one expanded command row: streams while the command runs, then
 * shows its final output. Mount it only when `useCommandOutputStreaming` holds
 * or a `source` serves the output.
 * It subscribes only while mounted, so collapsed rows and other threads receive nothing.
 */
export function CommandOutputPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly source?: TurnItemSource["commandOutput"] | undefined;
}) {
  const input = { threadId: props.threadId, itemId: props.itemId };
  const { data, error } = useEnvironmentQuery<CommandOutputView, unknown>(
    props.source
      ? props.source(input)
      : orchestrationEnvironment.v2.commandOutput({ environmentId: props.environmentId, input }),
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const text = data?.output.text ?? "";
  const { resolvedTheme } = useTheme();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pins the output scroller's scrollTop to the bottom after each commit while the user follows
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element && followRef.current) element.scrollTop = element.scrollHeight;
  });

  if (text.length === 0) {
    if (error) {
      return (
        <div className="text-destructive">
          <T>
            Couldn&apos;t load output: <Var>{error}</Var>
          </T>
        </div>
      );
    }
    if (data === null) {
      return (
        <div className="text-muted-foreground italic">
          <T>Loading output…</T>
        </div>
      );
    }
    return data.running ? null : (
      <div className="text-muted-foreground italic">
        <T>No output.</T>
      </div>
    );
  }
  // Parse after all hooks to preserve the text/theme compiler cache.
  const diff = renderDiffOutput(text);
  const spans = diff ? [] : terminalOutputSpans(text, TERMINAL_PALETTES[resolvedTheme]);
  return (
    <div
      ref={scrollRef}
      onScroll={(event) => {
        const element = event.currentTarget;
        followRef.current =
          element.scrollHeight - element.scrollTop - element.clientHeight <= FOLLOW_SLACK_PX;
      }}
      className="max-h-80 overflow-auto text-muted-foreground"
    >
      {data?.output.truncated ? (
        <div className="italic">
          <T>Earlier output not shown</T>
        </div>
      ) : null}
      {diff ??
        spans.map((span, index) =>
          span.style === null ? (
            span.text
          ) : (
            // Spans never reorder and are rebuilt on each update.
            // oxlint-disable-next-line react/no-array-index-key
            <span key={index} style={span.style}>
              {span.text}
            </span>
          ),
        )}
    </div>
  );
}
