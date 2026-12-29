import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type {
  OrchestrationV2ProviderTurn,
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
import { GaugeIcon, LayersIcon } from "lucide-react";
import { memo } from "react";
import { T, useGT } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens, turnRate } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatQuotaResetTimestamp } from "../../timestampFormat";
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

const cardClass = "flex w-56 flex-col gap-2 p-1 tabular-nums";
const labelClass =
  "truncate [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1.5";

function Meter({ value, tone }: { value: number; tone: string }) {
  return (
    <div aria-hidden="true" className={cn("h-1 overflow-hidden rounded-full bg-muted", tone)}>
      <div className="h-full rounded-full bg-current" style={{ width: value + "%" }} />
    </div>
  );
}

function Reading({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 text-muted-foreground">{label}</span>
      <span className="shrink-0 text-right font-medium whitespace-nowrap">{value}</span>
    </div>
  );
}

function SpeedHistory({
  turns,
  latest,
}: {
  turns: readonly OrchestrationV2ProviderTurn[];
  latest: OrchestrationV2ProviderTurn;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const samples = [];
  for (let i = turns.length - 1; i >= 0 && samples.length < 12; i--) {
    const item = turns[i];
    if (!item || item.providerThreadId !== latest.providerThreadId || item.model !== latest.model)
      continue;
    const sample = turnRate(item);
    if (sample) samples.push(sample);
  }
  if (samples.length < 2) return null;
  const peak = Math.max(...samples.map((item) => item.speed));
  const average =
    samples.reduce((sum, item) => sum + item.output, 0) /
    samples.reduce((sum, item) => sum + item.duration, 0);
  samples.sort((a, b) => a.time - b.time);
  const start = samples[0]!.time;
  const end = samples.at(-1)!.time;
  const span = end - start;
  const sameDay = new Date(start).toDateString() === new Date(end).toDateString();
  const clock = new Intl.DateTimeFormat(locale, {
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    ...(span < 120_000 ? { second: "2-digit" } : {}),
    ...(!sameDay ? { month: "numeric", day: "numeric" } : {}),
  });
  const step = Math.max(0.1, 10 ** Math.floor(Math.log10(peak)) / 2);
  const ceiling = Math.ceil(peak / step) * step;
  const ticks = [ceiling, ceiling / 2, 0];
  const points = samples.map(({ id, speed, time }) => ({
    id,
    x: span ? ((time - start) / span) * 192 : 96,
    y: 64 - (64 * speed) / ceiling,
  }));
  const times = [
    ...new Set(
      (sameDay ? [start, start + span / 2, end] : [start, end]).map((time) => clock.format(time)),
    ),
  ];
  return (
    <div className="space-y-1 border-t pt-2">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 pb-1 text-2xs text-muted-foreground">
        <div className="flex h-20 flex-col justify-between text-right leading-4">
          {ticks.map((tick, index) => (
            <span key={tick}>
              {tick.toLocaleString(locale, { maximumFractionDigits: 2 })}
              {index === 0 ? " TPS" : null}
            </span>
          ))}
        </div>
        <svg
          aria-hidden="true"
          viewBox="-3 -8 198 80"
          preserveAspectRatio="none"
          className="h-20 w-full text-info"
        >
          {[0, 32, 64].map((y) => (
            <line
              key={y}
              x1="0"
              x2="192"
              y1={y}
              y2={y}
              stroke="currentColor"
              className="text-border"
            />
          ))}
          <polyline
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={points.map(({ x, y }) => x + "," + y).join(" ")}
          />
          {points.map(({ x, y, id }, i) => (
            <circle
              key={id}
              cx={x}
              cy={y}
              r={i === points.length - 1 ? 3 : 2}
              fill="currentColor"
            />
          ))}
        </svg>
        <div
          className={cn(
            "col-start-2 flex whitespace-nowrap",
            times.length === 1 ? "justify-center" : "justify-between",
          )}
        >
          {times.map((time) => (
            <span key={time}>{time}</span>
          ))}
        </div>
      </div>
      <Reading
        label={gt`Average`}
        value={average.toLocaleString(locale, { maximumFractionDigits: 1 }) + " TPS"}
      />
      <Reading
        label={<T>Peak</T>}
        value={peak.toLocaleString(locale, { maximumFractionDigits: 1 }) + " TPS"}
      />
    </div>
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
      width="16"
      height="16"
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
  lastCompletedTurn,
  selectedInstanceId,
  selectedModel,
  contextWindow,
  recentTurns,
}: {
  readonly lastCompletedTurn?: OrchestrationV2ProviderTurn | undefined;
  readonly providerStatuses: readonly ServerProvider[];
  readonly selectedInstanceId: ProviderInstanceId | null;
  readonly selectedModel: string | null;
  readonly contextWindow?: ContextWindowSnapshot | null | undefined;
  readonly recentTurns?: readonly OrchestrationV2ProviderTurn[] | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const showUsed = useClientSettings((s) => s.usageLimitsShowUsed);

  const contextInfo = (() => {
    const {
      usedTokens,
      maxTokens,
      lastInputTokens: input,
      lastCachedInputTokens: cached,
    } = contextWindow ?? {};
    if (usedTokens == null || !maxTokens || maxTokens <= 0) return null;
    const rawPct = (usedTokens / maxTokens) * 100;
    const pct = Math.max(0, Math.min(100, rawPct));
    const tokens = (value: number) => formatContextWindowTokens(value, locale, "k");
    return {
      pct,
      label: `${pct.toFixed(1)}%`,
      usedText: tokens(usedTokens),
      maxText: tokens(maxTokens),
      left: tokens(Math.max(0, maxTokens - usedTokens)),
      split:
        input != null && cached != null && cached >= 0 && input >= cached
          ? { cached: tokens(cached), fresh: tokens(input - cached) }
          : null,
    };
  })();

  const activeQuota = (() => {
    const provider = selectedInstanceId
      ? providerStatuses.find((p) => p.instanceId === selectedInstanceId)
      : providerStatuses.find((p) => p.enabled && p.usageLimits?.windows.length);
    if (!provider || !provider.usageLimits || provider.usageLimits.windows.length === 0) {
      return null;
    }
    const sorted = sortUsageWindows(provider.driver, provider.usageLimits.windows);
    const matched = sorted.filter((win) => windowMatchesSelectedModel(win, selectedModel));
    const pool = matched.length > 0 ? matched : sorted.filter((win) => !win.modelIds?.length);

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
    const windows = innerWin ? [innerWin, outerWin] : [outerWin];
    const separator = " · ";
    const [family] = outerWin.label.split(separator);
    const prefix = family + separator;
    const grouped =
      family &&
      windows.every((win) => win.label.startsWith(prefix) && win.label.length > prefix.length);
    return {
      outerPct,
      innerPct,
      firstPct,
      firstDisp,
      secondPct,
      secondDisp,
      driverName,
      group: grouped && family !== driverName ? family : null,
      windows: windows.map((win) => ({
        win,
        label: grouped ? win.label.slice(prefix.length) : win.label,
      })),
    };
  })();

  const turn = lastCompletedTurn;
  const usage = turn?.turnTokenUsage;
  const rate = turnRate(turn);
  const cacheHit =
    usage?.usageStatus === "complete" &&
    usage.cachedInputTokens !== undefined &&
    usage.inputTokens > 0 &&
    usage.cachedInputTokens <= usage.inputTokens
      ? Math.round((100 * usage.cachedInputTokens) / usage.inputTokens)
      : null;
  if (!contextInfo && !activeQuota && !rate) return null;

  // Share the available width with long model names. Keep the icons and their tooltips
  // when only part of the readout fits, with TPS the last label to go.
  const count = Number(!!rate) + Number(!!contextInfo) + Number(!!activeQuota);
  const compactLabel =
    count === 3
      ? "@max-[21.5rem]/quota:sr-only"
      : count === 2
        ? "@max-[15.5rem]/quota:sr-only"
        : "@max-[8.5rem]/quota:sr-only";
  const compactRate =
    count === 3
      ? "@max-[12.5rem]/quota:sr-only"
      : count === 2
        ? "@max-[10rem]/quota:sr-only"
        : compactLabel;
  return (
    <TooltipProvider delay={80} closeDelay={0}>
      <div className="@container/quota hidden min-w-0 flex-[1_1_50%] sm:block">
        <div
          data-composer-quota-strip="true"
          className={cn(
            "ms-auto flex w-fit max-w-full items-center justify-end gap-6 pe-3.25 text-sm font-medium tabular-nums select-none *:min-w-0 *:gap-1.5 [&_svg]:shrink-0",
            count === 3
              ? "@max-[7rem]/quota:hidden"
              : count === 2
                ? "@max-[4.5rem]/quota:hidden"
                : "@max-[2rem]/quota:hidden",
          )}
        >
          {rate && turn ? (
            <Tooltip>
              <TooltipTrigger
                delay={80}
                render={
                  <span className="inline-flex cursor-default items-center text-muted-foreground whitespace-nowrap" />
                }
              >
                <GaugeIcon className="size-4" />
                <span className={cn(labelClass, compactRate)}>
                  {rate.speed.toLocaleString(locale, { maximumFractionDigits: 1 })} TPS
                </span>
              </TooltipTrigger>
              <TooltipPopup>
                <div className={cn(cardClass, "w-64")}>
                  <div className="truncate font-medium">{turn.model}</div>
                  <Reading
                    label={gt`Latest turn`}
                    value={rate.speed.toLocaleString(locale, { maximumFractionDigits: 1 }) + " TPS"}
                  />
                  <Reading
                    label={gt({ context: "output tokens" })`Output`}
                    value={rate.output.toLocaleString(locale) + " " + gt`Tokens`}
                  />
                  <Reading
                    label={gt`Duration`}
                    value={
                      rate.duration.toLocaleString(locale, { maximumFractionDigits: 2 }) + " s"
                    }
                  />
                  {cacheHit !== null ? (
                    <Reading label={gt`Cache hit`} value={cacheHit + "%"} />
                  ) : null}
                  {recentTurns ? <SpeedHistory turns={recentTurns} latest={turn} /> : null}
                </div>
              </TooltipPopup>
            </Tooltip>
          ) : null}
          {contextInfo ? (
            <Tooltip>
              <TooltipTrigger
                delay={80}
                render={
                  <span className="inline-flex cursor-default items-center text-muted-foreground" />
                }
              >
                <LayersIcon className={cn("size-4", contextToneClass(contextInfo.pct))} />
                <span
                  className={cn(labelClass, compactLabel, contextTextToneClass(contextInfo.pct))}
                >
                  {contextInfo.label}
                </span>
              </TooltipTrigger>
              <TooltipPopup>
                <div className={cardClass}>
                  <Reading label={gt`Context window`} value={contextInfo.label} />
                  <Meter value={contextInfo.pct} tone={contextToneClass(contextInfo.pct)} />
                  <Reading
                    label={gt({ context: "consumed usage" })`Used`}
                    value={contextInfo.usedText + " / " + contextInfo.maxText}
                  />
                  <Reading
                    label={gt({ context: "remaining usage" })`Left`}
                    value={contextInfo.left}
                  />
                  {contextInfo.split ? (
                    <div className="space-y-1 border-t pt-2">
                      <Reading label={gt`Cached input`} value={contextInfo.split.cached} />
                      <Reading label={gt`Uncached input`} value={contextInfo.split.fresh} />
                    </div>
                  ) : null}
                </div>
              </TooltipPopup>
            </Tooltip>
          ) : null}

          {activeQuota ? (
            <Tooltip>
              <TooltipTrigger
                delay={80}
                render={
                  <Link
                    to="/usage"
                    className="-mx-1 inline-flex items-center rounded-md px-1 py-0.5 transition-colors hover:bg-muted/70"
                  />
                }
              >
                <ConcentricRing outerPct={activeQuota.outerPct} innerPct={activeQuota.innerPct} />
                <span className={cn(labelClass, compactLabel)}>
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
                <div className="flex w-max max-w-full min-w-56 flex-col gap-2 p-1 tabular-nums">
                  <Reading
                    label={activeQuota.driverName}
                    value={
                      showUsed
                        ? gt({ context: "consumed usage" })`Used`
                        : gt({ context: "remaining usage" })`Left`
                    }
                  />
                  {activeQuota.group ? (
                    <div className="truncate font-medium">{activeQuota.group}</div>
                  ) : null}
                  {activeQuota.windows.map(({ win, label }) => {
                    const pct = remainingPercent(win);
                    const display = usageLimitDisplayPercent(pct, showUsed);
                    const resetsAt =
                      win.resetsAt &&
                      formatQuotaResetTimestamp(win.resetsAt, timestampFormat, locale);
                    return (
                      <div key={win.kind + win.label} className="space-y-1">
                        <Reading
                          label={<span className="block truncate">{label}</span>}
                          value={display + "%"}
                        />
                        <Meter value={display} tone={quotaToneClass(pct)} />
                        {resetsAt ? (
                          <div className="text-muted-foreground">{gt`Resets ${{ resetsAt }}`}</div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  );
});
