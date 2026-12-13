import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type {
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  remainingPercent,
  sortUsageWindows,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { Link } from "@tanstack/react-router";
import { memo } from "react";
import { useGT } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { providerClients } from "../settings/providerDriverMeta";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

function isWeeklyWindow(win: ServerProviderUsageWindow): boolean {
  return win.kind === "weekly" || /week|7d/i.test(win.label);
}

function windowMatchesSelectedModel(
  win: ServerProviderUsageWindow,
  selectedModel: string | null,
): boolean {
  if (!selectedModel) return true;
  if (win.modelIds && win.modelIds.length > 0) {
    return win.modelIds.includes(selectedModel);
  }
  const m = selectedModel.toLowerCase();
  const l = win.label.toLowerCase();
  if (m.includes("claude")) return l.includes("claude");
  if (m.includes("gemini")) return l.includes("gemini");
  return true;
}

function quotaToneClass(remainingPct: number): string {
  if (remainingPct <= 20) return "text-destructive";
  if (remainingPct <= 50) return "text-warning";
  return "text-success";
}

function contextToneClass(usedPct: number): string {
  if (usedPct >= 70) return "text-destructive";
  if (usedPct >= 50) return "text-warning";
  return "text-muted-foreground/80";
}

function contextTextToneClass(usedPct: number): string {
  if (usedPct >= 70) return "font-medium text-destructive";
  if (usedPct >= 50) return "font-medium text-warning";
  return "text-muted-foreground";
}

function SingleRing({
  percent,
  colorClass,
}: {
  readonly percent: number;
  readonly colorClass: string;
}) {
  const r = 6.2;
  const c = 2 * Math.PI * r;
  const dash = c * (1 - Math.max(0, Math.min(100, percent)) / 100);
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="shrink-0 -rotate-90"
    >
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="text-border/80"
      />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={dash}
        className={colorClass}
      />
    </svg>
  );
}

function ConcentricRing({
  outerPct,
  innerPct,
}: {
  readonly outerPct: number;
  readonly innerPct: number | null;
}) {
  const outerR = 7.4;
  const outerC = 2 * Math.PI * outerR;
  const outerDash = outerC * (1 - Math.max(0, Math.min(100, outerPct)) / 100);

  const innerR = 3.6;
  const innerC = 2 * Math.PI * innerR;
  const innerDash =
    innerPct === null ? innerC : innerC * (1 - Math.max(0, Math.min(100, innerPct)) / 100);

  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      aria-hidden="true"
      className="shrink-0 -rotate-90"
    >
      <circle
        cx="9"
        cy="9"
        r={outerR}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        className="text-border/70"
      />
      <circle
        cx="9"
        cy="9"
        r={outerR}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeDasharray={outerC}
        strokeDashoffset={outerDash}
        className={quotaToneClass(outerPct)}
      />
      {innerPct !== null ? (
        <>
          <circle
            cx="9"
            cy="9"
            r={innerR}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            className="text-border/60"
          />
          <circle
            cx="9"
            cy="9"
            r={innerR}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeDasharray={innerC}
            strokeDashoffset={innerDash}
            className={quotaToneClass(innerPct)}
          />
        </>
      ) : null}
    </svg>
  );
}

export const ComposerQuotaStrip = memo(function ComposerQuotaStrip({
  providerStatuses,
  selectedInstanceId,
  selectedModel,
  usedTokens,
  maxTokens,
}: {
  readonly providerStatuses: readonly ServerProvider[];
  readonly selectedInstanceId: ProviderInstanceId | null;
  readonly selectedModel: string | null;
  readonly usedTokens: ContextWindowSnapshot["usedTokens"] | undefined;
  readonly maxTokens: ContextWindowSnapshot["maxTokens"] | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const showUsed = useClientSettings((s) => s.usageLimitsShowUsed);

  const contextInfo = (() => {
    if (usedTokens === undefined || !maxTokens || maxTokens <= 0) return null;
    const rawPct = (usedTokens / maxTokens) * 100;
    const pct = Math.max(0, Math.min(100, rawPct));
    const usedText = formatContextWindowTokens(usedTokens, locale);
    const maxText = formatContextWindowTokens(maxTokens, locale);
    return {
      pct,
      label: `${pct.toFixed(1)}%`,
      tooltip: gt`Context: ${{ used: usedText }} / ${{ max: maxText }} (${{ pct: pct.toFixed(1) }}%)`,
    };
  })();

  const activeQuota = (() => {
    const provider =
      (selectedInstanceId
        ? providerStatuses.find((p) => p.instanceId === selectedInstanceId)
        : undefined) ?? providerStatuses.find((p) => p.enabled && p.usageLimits?.windows.length);
    if (!provider || !provider.usageLimits || provider.usageLimits.windows.length === 0) {
      return null;
    }
    const sorted = sortUsageWindows(provider.driver, provider.usageLimits.windows);
    const matched = sorted.filter((win) => windowMatchesSelectedModel(win, selectedModel));
    const pool = matched.length > 0 ? matched : sorted;

    const shortWin = pool.find((win) => !isWeeklyWindow(win));
    const weeklyWin = pool.find((win) => isWeeklyWindow(win));
    // Outer ring = weekly quota, inner ring = 5-hour quota.
    const outerWin = weeklyWin ?? shortWin;
    if (!outerWin) return null;
    const innerWin = weeklyWin && shortWin ? shortWin : null;

    const outerPct = Math.max(0, Math.min(100, remainingPercent(outerWin)));
    const outerDisp = Math.max(0, Math.min(100, usageLimitDisplayPercent(outerPct, showUsed)));
    const innerPct = innerWin ? Math.max(0, Math.min(100, remainingPercent(innerWin))) : null;
    const innerDisp =
      innerPct !== null
        ? Math.max(0, Math.min(100, usageLimitDisplayPercent(innerPct, showUsed)))
        : null;

    // Text display order: 5-hour first, weekly second.
    const firstPct = innerPct ?? outerPct;
    const firstDisp = innerDisp ?? outerDisp;
    const secondPct = innerPct !== null ? outerPct : null;
    const secondDisp = innerPct !== null ? outerDisp : null;

    const driverName = providerClients.get(provider.driver)?.label ?? String(provider.driver);
    const firstWin = innerWin ?? outerWin;
    const secondWin = innerWin ? outerWin : null;
    const primaryLine = `${driverName} · ${firstWin.label}: ${firstDisp}%`;
    const secondaryLine =
      secondWin && secondDisp !== null
        ? `${driverName} · ${secondWin.label}: ${secondDisp}%`
        : null;

    return {
      outerPct,
      innerPct,
      firstPct,
      firstDisp,
      secondPct,
      secondDisp,
      primaryLine,
      secondaryLine,
    };
  })();

  if (!contextInfo && !activeQuota) return null;

  return (
    <TooltipProvider delay={80} closeDelay={0}>
      <div
        data-composer-quota-strip="true"
        className="me-1.5 hidden sm:flex shrink-0 items-center gap-4 text-sm leading-none select-none"
      >
        {contextInfo ? (
          <Tooltip>
            <TooltipTrigger
              delay={80}
              render={
                <span className="inline-flex cursor-default items-center gap-1.5 text-muted-foreground" />
              }
            >
              <SingleRing
                percent={contextInfo.pct}
                colorClass={contextToneClass(contextInfo.pct)}
              />
              <span className={cn("tabular-nums", contextTextToneClass(contextInfo.pct))}>
                {contextInfo.label}
              </span>
            </TooltipTrigger>
            <TooltipPopup>{contextInfo.tooltip}</TooltipPopup>
          </Tooltip>
        ) : null}

        {activeQuota ? (
          <Tooltip>
            <TooltipTrigger
              delay={80}
              render={
                <Link
                  to="/usage"
                  className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-muted/70"
                />
              }
            >
              <ConcentricRing outerPct={activeQuota.outerPct} innerPct={activeQuota.innerPct} />
              <span className="tabular-nums font-medium">
                <span className={quotaToneClass(activeQuota.firstPct)}>
                  {activeQuota.firstDisp}%
                </span>
                {activeQuota.secondDisp !== null && activeQuota.secondPct !== null ? (
                  <>
                    <span className="mx-1 text-muted-foreground/50">/</span>
                    <span className={quotaToneClass(activeQuota.secondPct)}>
                      {activeQuota.secondDisp}%
                    </span>
                  </>
                ) : null}
              </span>
            </TooltipTrigger>
            <TooltipPopup>
              <div className="flex flex-col gap-0.5">
                <span>{activeQuota.primaryLine}</span>
                {activeQuota.secondaryLine ? <span>{activeQuota.secondaryLine}</span> : null}
              </div>
            </TooltipPopup>
          </Tooltip>
        ) : null}
      </div>
    </TooltipProvider>
  );
});
