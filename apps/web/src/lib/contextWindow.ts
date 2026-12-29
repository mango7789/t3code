import type { OrchestrationV2ProviderTurn, ProviderThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const formats = new Map<string, Intl.NumberFormat>();

function formatFraction(value: number, locale: string | undefined): string {
  const key = locale ?? "";
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, useGrouping: false });
    formats.set(key, format);
  }
  return format.format(value);
}

// Callers pass `useFormattingLocale()` so the React Compiler re-formats on a language switch.
export function formatContextWindowTokens(
  value: number | null,
  locale: string | undefined,
  unit: "auto" | "k" = "auto",
): string {
  if (value === null || !Number.isFinite(value)) {
    return "0";
  }
  if (value < 1_000) {
    return `${Math.round(value)}`;
  }
  if (unit === "k" || value < 10_000) {
    return `${formatFraction(Math.round(value / 100) / 10, locale)}k`;
  }
  if (value < 999_500) {
    return `${Math.round(value / 1_000)}k`;
  }
  return `${formatFraction(Math.round(value / 100_000) / 10, locale)}m`;
}

export function turnRate(turn: OrchestrationV2ProviderTurn | undefined) {
  const usage = turn?.turnTokenUsage;
  if (
    !turn?.completedAt ||
    !turn.startedAt ||
    turn.status !== "completed" ||
    usage?.usageStatus !== "complete" ||
    usage.localCommand ||
    usage.outputTokens <= 0
  )
    return null;
  const time = DateTime.toEpochMillis(turn.completedAt);
  const duration = (time - DateTime.toEpochMillis(turn.startedAt)) / 1000;
  return duration > 0
    ? {
        id: turn.id,
        time,
        duration,
        output: usage.outputTokens,
        speed: usage.outputTokens / duration,
      }
    : null;
}

export function latestMeasuredTurn(
  turns: readonly OrchestrationV2ProviderTurn[],
  providerThreadId: ProviderThreadId,
) {
  return turns.findLast(
    (turn) => turn.providerThreadId === providerThreadId && turnRate(turn) !== null,
  );
}
