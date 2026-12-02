import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import { Card, CardContent } from "@/components/ui/card";
import { useUsageSummaryByApp } from "@/lib/query/usage";
import { useAnimatedNumber } from "@/hooks/useAnimatedNumber";
import { cn } from "@/lib/utils";
import { Info, Loader2 } from "lucide-react";
import {
  fmtUsd,
  formatTokensShort,
  getResolvedLang,
  parseFiniteNumber,
} from "./format";
import {
  getCacheWriteAvailability,
  type AppType,
  type UsageRangeSelection,
  type UsageSummary,
  type UsageSummaryByApp,
} from "@/types/usage";

interface UsageHeroProps {
  range: UsageRangeSelection;
  rangeLabel?: string;
  appType?: string;
  providerName?: string;
  model?: string;
  refreshIntervalMs: number;
}

const KNOWN_APP_LABELS: ReadonlySet<AppType | "all"> = new Set([
  "all",
  "claude",
  "codex",
  "gemini",
  "grokbuild",
  "opencode",
  "mcode",
  "agy",
  "pi",
]);

/**
 * Combine per-app summaries into a single rolled-up summary.
 *
 * The backend's per-app rows already use fresh-input semantics (cache-inclusive
 * providers have been normalized in SQL), so plain addition is correct here.
 * `cacheHitRate` and `successRate` must be re-derived from the summed counts
 * rather than averaged across rows.
 */
function aggregateSummaries(items: UsageSummary[]): UsageSummary {
  let totalRequests = 0;
  let successCount = 0;
  let totalCostNum = 0;
  let input = 0;
  let output = 0;
  let cacheCreation = 0;
  let cacheRead = 0;

  for (const s of items) {
    totalRequests += s.totalRequests;
    successCount += Math.round((s.totalRequests * s.successRate) / 100);
    totalCostNum += parseFiniteNumber(s.totalCost) ?? 0;
    input += s.totalInputTokens;
    output += s.totalOutputTokens;
    cacheCreation += s.totalCacheCreationTokens;
    cacheRead += s.totalCacheReadTokens;
  }

  const cacheableInput = input + cacheCreation + cacheRead;
  return {
    totalRequests,
    totalCost: totalCostNum.toFixed(6),
    totalInputTokens: input,
    totalOutputTokens: output,
    totalCacheCreationTokens: cacheCreation,
    totalCacheReadTokens: cacheRead,
    successRate: totalRequests > 0 ? (successCount / totalRequests) * 100 : 0,
    realTotalTokens: input + output + cacheCreation + cacheRead,
    cacheHitRate: cacheableInput > 0 ? cacheRead / cacheableInput : 0,
  };
}

function pickSummary(
  apps: UsageSummaryByApp[],
  appType: string | undefined,
): UsageSummary | undefined {
  if (apps.length === 0) return undefined;
  if (appType) {
    return apps.find((a) => a.appType === appType)?.summary;
  }
  return aggregateSummaries(apps.map((a) => a.summary));
}

export function UsageHero({
  range,
  rangeLabel,
  appType,
  providerName,
  model,
  refreshIntervalMs,
}: UsageHeroProps) {
  const { t, i18n } = useTranslation();
  const lang = getResolvedLang(i18n);

  const { data, isLoading } = useUsageSummaryByApp(
    range,
    { providerName, model },
    {
      refetchInterval: refreshIntervalMs > 0 ? refreshIntervalMs : false,
    },
  );

  const allApps = data ?? [];
  const summary = pickSummary(allApps, appType);

  const appLabel =
    appType && KNOWN_APP_LABELS.has(appType as AppType)
      ? t(`usage.appFilter.${appType}`)
      : t("usage.appFilter.all");

  const cacheWriteState = getCacheWriteAvailability(
    appType ? [appType] : allApps.map((a) => a.appType),
  );

  const input = summary?.totalInputTokens ?? 0;
  const output = summary?.totalOutputTokens ?? 0;
  const cacheWrite = summary?.totalCacheCreationTokens ?? 0;
  const cacheRead = summary?.totalCacheReadTokens ?? 0;
  const realTotal = summary?.realTotalTokens ?? 0;
  const hitRate = summary?.cacheHitRate ?? 0;
  const totalCost = parseFiniteNumber(summary?.totalCost);
  const requests = summary?.totalRequests ?? 0;

  const animatedTotal = Math.round(useAnimatedNumber(realTotal));
  const animatedRequests = Math.round(useAnimatedNumber(requests));
  const animatedCost = useAnimatedNumber(totalCost ?? 0);

  const cacheWriteDisplay = {
    value:
      cacheWriteState === "na" ? "N/A" : formatTokensShort(cacheWrite, lang),
    muted: cacheWriteState === "na",
    tooltip:
      cacheWriteState === "na"
        ? t(
            "usage.cacheWriteNotReported",
            "OpenAI 协议不区分缓存写入，仅上报缓存命中",
          )
        : cacheWriteState === "partial"
          ? t(
              "usage.cacheWritePartial",
              "部分协议（如 OpenAI）不上报缓存写入，数值可能偏低",
            )
          : undefined,
  };

  if (isLoading) {
    return (
      <Card className="surface-card rounded-card">
        <CardContent className="flex min-h-[188px] items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground/60" />
        </CardContent>
      </Card>
    );
  }

  const hitPercent = Math.max(0, Math.min(100, hitRate * 100));
  const hitPercentLabel = hitPercent.toFixed(hitPercent >= 99.95 ? 0 : 1);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
    >
      <Card className="filament-top surface-card relative overflow-hidden rounded-card">
        <CardContent className="px-5 py-4 md:py-5">
          <div className="flex flex-col gap-4">
            {/* Top row: High-contrast Hero Token Readout + Balanced KPI Box */}
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] font-medium tracking-wide text-muted-foreground">
                  <span
                    className="led-dot !h-[5px] !w-[5px]"
                    aria-hidden="true"
                  />
                  <span className="text-foreground/85">{appLabel}</span>
                  {rangeLabel && (
                    <>
                      <span className="text-muted-foreground/35">/</span>
                      <span className="truncate">{rangeLabel}</span>
                    </>
                  )}
                  <span className="text-muted-foreground/35">·</span>
                  <span>{t("usage.realTotal", "真实消耗 Tokens")}</span>
                </div>
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span
                    className="text-[30px] font-bold leading-none tracking-tight text-foreground tabular-nums md:text-[32px]"
                    title={realTotal.toLocaleString()}
                  >
                    {animatedTotal.toLocaleString()}
                  </span>
                  <span className="rounded-[6px] border border-border/75 bg-inset px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                    ≈ {formatTokensShort(realTotal, lang, 2)}
                  </span>
                </div>
              </div>

              {/* Balanced Right KPI Box */}
              <div className="flex shrink-0 items-center gap-5 self-start rounded-[9px] border border-border/75 bg-inset px-4 py-2.5 md:self-auto">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t("usage.totalRequests")}
                  </span>
                  <span className="text-[20px] font-semibold leading-tight tracking-tight text-foreground tabular-nums">
                    {animatedRequests.toLocaleString()}
                  </span>
                </div>
                <div className="h-8 w-px bg-border/80" />
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t("usage.totalCost")}
                  </span>
                  <span className="text-[20px] font-semibold leading-tight tracking-tight text-foreground tabular-nums">
                    {totalCost == null ? "--" : fmtUsd(animatedCost, 2)}
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom row: 5 Clean Bento Breakdown Cells (5 columns from 768px+ / default 1000px window) */}
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
              <MiniStat
                label={t("usage.freshInput", "新增输入")}
                value={formatTokensShort(input, lang)}
                dotColor="var(--series-input)"
              />
              <MiniStat
                label={t("usage.outputTokens", "输出")}
                value={formatTokensShort(output, lang)}
                dotColor="var(--series-output)"
              />
              <MiniStat
                label={t("usage.cacheCreationTokens", "缓存创建")}
                value={cacheWriteDisplay.value}
                dotColor="#a6977b"
                muted={cacheWriteDisplay.muted}
                tooltip={cacheWriteDisplay.tooltip}
              />
              <MiniStat
                label={t("usage.cacheReadTokens", "缓存命中")}
                value={formatTokensShort(cacheRead, lang)}
                dotColor="var(--series-cache)"
              />

              <div className="col-span-2 flex flex-col justify-between gap-2 rounded-[8px] border border-border/70 bg-inset px-3 py-2.5 md:col-span-1">
                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <span className="truncate font-medium text-muted-foreground">
                    {t("usage.cacheHitRate", "缓存命中率")}
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">
                    {hitPercentLabel}%
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="relative h-1.5 overflow-hidden rounded-full bg-foreground/[0.08]">
                    <motion.div
                      className="absolute inset-y-0 left-0 rounded-full bg-primary shadow-[0_0_10px_rgba(var(--accent-rgb),0.45)]"
                      initial={{ width: 0 }}
                      animate={{ width: `${hitPercent}%` }}
                      transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </div>
                  <div
                    className="vernier-ticks opacity-80"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

interface MiniStatProps {
  label: string;
  value: string;
  dotColor: string;
  /** Optional hover tooltip — used to flag protocol-level caveats. */
  tooltip?: string;
  /** Visually de-emphasize the value (e.g. for "N/A" cases). */
  muted?: boolean;
}

function MiniStat({ label, value, dotColor, tooltip, muted }: MiniStatProps) {
  return (
    <div
      className="flex flex-col justify-between gap-1.5 rounded-[8px] border border-border/70 bg-inset px-3 py-2.5 transition-colors hover:border-border"
      title={tooltip}
    >
      <div className="flex items-center justify-between gap-1.5 text-[11px] font-medium text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1">
          <span className="truncate">{label}</span>
          {tooltip && (
            <Info className="h-3 w-3 shrink-0 text-muted-foreground/60" />
          )}
        </span>
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: dotColor }}
          aria-hidden="true"
        />
      </div>
      <div
        className={cn(
          "text-base font-semibold leading-tight tracking-tight text-foreground tabular-nums md:text-[17px]",
          muted && "text-muted-foreground/60",
        )}
      >
        {value}
      </div>
    </div>
  );
}
