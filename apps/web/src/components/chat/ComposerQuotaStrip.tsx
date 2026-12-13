import type { ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import { remainingPercent, sortUsageWindows, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { Link } from "@tanstack/react-router";
import { memo, useMemo } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { providerClients } from "../settings/providerDriverMeta";

interface QuotaPillItem {
  readonly key: string;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly remainingPct: number;
  readonly displayPct: number;
  readonly resetsAt?: string | undefined;
}

function shortProviderPrefix(provider: ServerProvider): string {
  const driverLabel = providerClients.get(provider.driver)?.label ?? String(provider.driver);
  if (driverLabel.toLowerCase() === "antigravity") return "AGY";
  if (driverLabel.toLowerCase() === "codex") return "Codex";
  if (driverLabel.toLowerCase() === "claude") return "Claude";
  return driverLabel;
}

function shortWindowLabel(provider: ServerProvider, win: ServerProviderUsageWindow): string {
  const raw = win.label.trim();
  const prefix = shortProviderPrefix(provider);
  // If window label already names a model (e.g. Gemini 4 / Claude), keep it concise.
  if (/gemini|claude|gpt|opus|sonnet|neon|carbon|hydrogen/i.test(raw)) {
    return raw
      .replace(/^Gemini\s+/i, "G")
      .replace(/^Claude\s+/i, "C ")
      .replace(/\s*\([^)]*\)/g, "")
      .trim();
  }
  return `${prefix} ${raw}`;
}

function formatResetTooltip(resetsAt: string | undefined): string {
  if (!resetsAt) return "";
  const ms = Date.parse(resetsAt) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const totalMins = Math.ceil(ms / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return ` · ${days}d ${hours}h 后重置`;
  if (hours > 0) return ` · ${hours}h ${mins}m 后重置`;
  return ` · ${mins}m 后重置`;
}

export const ComposerQuotaStrip = memo(function ComposerQuotaStrip({
  providerStatuses,
}: {
  readonly providerStatuses: readonly ServerProvider[];
}) {
  const showUsed = useClientSettings((s) => s.usageLimitsShowUsed);

  const items = useMemo<readonly QuotaPillItem[]>(() => {
    const list: QuotaPillItem[] = [];
    for (const provider of providerStatuses) {
      if (!provider.enabled) continue;
      const limits = provider.usageLimits;
      if (!limits || limits.windows.length === 0) continue;
      const sorted = sortUsageWindows(provider.driver, limits.windows);
      for (const win of sorted) {
        const rem = Math.max(0, Math.min(100, Math.round(remainingPercent(win.usedPercent))));
        const disp = Math.max(0, Math.min(100, Math.round(usageLimitDisplayPercent(win.usedPercent, showUsed))));
        const driverName = providerClients.get(provider.driver)?.label ?? String(provider.driver);
        list.push({
          key: `${provider.instanceId}:${win.id}`,
          shortLabel: shortWindowLabel(provider, win),
          fullLabel: `${driverName} · ${win.label}`,
          remainingPct: rem,
          displayPct: disp,
          resetsAt: win.resetsAt,
        });
      }
    }
    return list;
  }, [providerStatuses, showUsed]);

  if (items.length === 0) return null;

  return (
    <div
      data-composer-quota-strip="true"
      className="flex flex-wrap items-center gap-1.5 px-3 pt-1.5 pb-0.5 text-[11px] leading-none text-muted-foreground select-none"
    >
      {items.map((item) => {
        const barColor =
          item.remainingPct <= 10
            ? "bg-red-500"
            : item.remainingPct <= 25
              ? "bg-amber-500"
              : "bg-emerald-500";
        const textTone =
          item.remainingPct <= 10
            ? "text-red-600 dark:text-red-400"
            : item.remainingPct <= 25
              ? "text-amber-600 dark:text-amber-400"
              : "text-foreground/80";
        const tip = `${item.fullLabel}: ${showUsed ? "已用" : "剩余"} ${item.displayPct}%${formatResetTooltip(item.resetsAt)}`;

        return (
          <Link
            key={item.key}
            to="/usage"
            title={tip}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 transition-colors hover:bg-muted/80"
          >
            <span className={cn("size-1.5 shrink-0 rounded-full", barColor)} />
            <span className="max-w-[110px] truncate text-muted-foreground">{item.shortLabel}</span>
            <span className="h-1 w-8 overflow-hidden rounded-full bg-border/70">
              <span
                className={cn("block h-full rounded-full transition-all", barColor)}
                style={{ width: `${item.remainingPct}%` }}
              />
            </span>
            <span className={cn("tabular-nums font-medium", textTone)}>{item.displayPct}%</span>
          </Link>
        );
      })}
    </div>
  );
});
