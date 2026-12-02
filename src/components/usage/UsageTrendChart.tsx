import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useUsageTrends } from "@/lib/query/usage";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  fmtInt,
  fmtUsd,
  getLocaleFromLanguage,
  parseFiniteNumber,
} from "./format";
import { resolveUsageRange } from "@/lib/usageRange";
import type { UsageRangeSelection } from "@/types/usage";

interface UsageTrendChartProps {
  range: UsageRangeSelection;
  rangeLabel: string;
  appType?: string;
  providerName?: string;
  model?: string;
  refreshIntervalMs: number;
}

export interface UsageTrendStatLike {
  date: string;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheCreationTokens: number;
  totalCacheReadTokens: number;
  totalCost: string | number;
}

export interface UsageTrendChartPoint {
  /** Unique category key for Recharts — must not collide across years. */
  xKey: string;
  rawDate: string;
  /** Short tick label shown on the X axis. */
  label: string;
  /** Fuller label used by the tooltip. */
  tooltipLabel: string;
  hour: number;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  cost: number | null;
}

type SeriesKey =
  | "inputTokens"
  | "outputTokens"
  | "cacheCreationTokens"
  | "cacheReadTokens"
  | "cost";

/** Build chart rows from backend trend stats. Exported for unit tests. */
export function buildUsageTrendChartData(
  trends: UsageTrendStatLike[] | undefined,
  options: {
    isHourly: boolean;
    dateLocale: string;
    /** Inclusive range endpoints (unix seconds). Used to decide year labels. */
    startDate: number;
    endDate: number;
  },
): UsageTrendChartPoint[] {
  const { isHourly, dateLocale, startDate, endDate } = options;
  const startYear = new Date(startDate * 1000).getFullYear();
  const endYear = new Date(endDate * 1000).getFullYear();
  const spansMultipleYears = startYear !== endYear;

  return (
    trends?.map((stat) => {
      const pointDate = new Date(stat.date);
      const cost = parseFiniteNumber(stat.totalCost);
      const xKey = stat.date;
      const tooltipLabel = isHourly
        ? pointDate.toLocaleString(dateLocale, {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })
        : pointDate.toLocaleDateString(dateLocale, {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          });
      const label = isHourly
        ? pointDate.toLocaleString(dateLocale, {
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })
        : spansMultipleYears
          ? pointDate.toLocaleDateString(dateLocale, {
              year: "2-digit",
              month: "2-digit",
              day: "2-digit",
            })
          : pointDate.toLocaleDateString(dateLocale, {
              month: "2-digit",
              day: "2-digit",
            });

      return {
        xKey,
        rawDate: stat.date,
        label,
        tooltipLabel,
        hour: pointDate.getHours(),
        inputTokens: stat.totalInputTokens,
        outputTokens: stat.totalOutputTokens,
        cacheCreationTokens: stat.totalCacheCreationTokens,
        cacheReadTokens: stat.totalCacheReadTokens,
        cost: cost ?? null,
      };
    }) || []
  );
}

/** Resolve a tick label by the unique category key (not by filtered tick index). */
export function formatUsageTrendTickLabel(
  xKey: string,
  chartData: UsageTrendChartPoint[],
): string {
  const point = chartData.find((row) => row.xKey === xKey);
  return point?.label ?? xKey;
}

export function createUsageTrendTokenTickFormatter(
  locale: string,
): Intl.NumberFormat {
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    compactDisplay: "short",
    maximumFractionDigits: 1,
  });
}

export function formatUsageTrendTokenTickLabel(
  value: unknown,
  formatter: Intl.NumberFormat,
): string {
  const num = parseFiniteNumber(value);
  if (num == null) return "--";

  return formatter.format(num);
}

export function UsageTrendChart({
  range,
  rangeLabel,
  appType,
  providerName,
  model,
  refreshIntervalMs,
}: UsageTrendChartProps) {
  const { t, i18n } = useTranslation();
  const { startDate, endDate } = resolveUsageRange(range);
  const { data: trends, isLoading } = useUsageTrends(
    range,
    { appType, providerName, model },
    {
      refetchInterval: refreshIntervalMs > 0 ? refreshIntervalMs : false,
    },
  );

  const [hiddenSeries, setHiddenSeries] = useState<Set<SeriesKey>>(
    () => new Set(),
  );

  const toggleSeries = (key: SeriesKey) => {
    setHiddenSeries((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else if (next.size < 4) {
        // 至少保留一条可见系列，避免图表全空
        next.add(key);
      }
      return next;
    });
  };

  const durationSeconds = Math.max(endDate - startDate, 0);
  const isHourly = durationSeconds <= 24 * 60 * 60;
  const language = i18n.resolvedLanguage || i18n.language || "en";
  const dateLocale = getLocaleFromLanguage(language);
  const tokenTickFormatter = useMemo(
    () => createUsageTrendTokenTickFormatter(dateLocale),
    [dateLocale],
  );

  const chartData = useMemo(
    () =>
      buildUsageTrendChartData(trends, {
        isHourly,
        dateLocale,
        startDate,
        endDate,
      }),
    [trends, isHourly, dateLocale, startDate, endDate],
  );

  const seriesMeta: ReadonlyArray<{
    key: SeriesKey;
    label: string;
    color: string;
    dashed?: boolean;
  }> = useMemo(
    () => [
      {
        key: "inputTokens",
        label: t("usage.inputTokens", "输入 Tokens"),
        color: "var(--series-input)",
      },
      {
        key: "outputTokens",
        label: t("usage.outputTokens", "输出 Tokens"),
        color: "var(--series-output)",
      },
      {
        key: "cacheReadTokens",
        label: t("usage.cacheReadTokens", "缓存命中"),
        color: "var(--series-cache)",
      },
      {
        key: "cacheCreationTokens",
        label: t("usage.cacheCreationTokens", "缓存创建"),
        color: "#a6977b",
      },
      {
        key: "cost",
        label: t("usage.cost", "成本"),
        color: "var(--series-cost)",
        dashed: true,
      },
    ],
    [t],
  );

  if (isLoading) {
    return (
      <div className="surface-card flex h-[296px] items-center justify-center rounded-card">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground/50" />
      </div>
    );
  }

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const point = payload[0]?.payload as UsageTrendChartPoint | undefined;
      const heading = point?.tooltipLabel ?? point?.label ?? "";
      return (
        <div className="min-w-[196px] rounded-[9px] border border-border bg-popover/95 px-3 py-2.5 shadow-2xl backdrop-blur-md surface-specular">
          <p className="mb-1.5 border-b border-border/70 pb-1.5 text-[11px] font-medium text-muted-foreground tabular-nums">
            {heading}
          </p>
          <div className="space-y-1">
            {payload.map((entry: any, index: number) => (
              <div
                key={index}
                className="flex items-center justify-between gap-4 text-xs"
              >
                <span className="flex items-center gap-2 text-muted-foreground">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: entry.color }}
                  />
                  <span>{entry.name}</span>
                </span>
                <span className="font-medium text-foreground tabular-nums">
                  {entry.dataKey === "cost"
                    ? fmtUsd(entry.value, 6)
                    : fmtInt(entry.value, dateLocale)}
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="surface-card rounded-card px-5 py-4">
      <div className="mb-3 flex flex-col justify-between gap-2.5 sm:flex-row sm:items-center">
        <div className="flex items-baseline gap-2.5">
          <h3 className="text-[13px] font-semibold tracking-tight text-foreground">
            {t("usage.trends", "使用趋势")}
          </h3>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {rangeLabel}
          </span>
        </div>

        {/* Clean Frameless Interactive Legend */}
        <div className="flex flex-wrap items-center gap-1">
          {seriesMeta.map((series) => {
            const isHidden = hiddenSeries.has(series.key);
            return (
              <button
                key={series.key}
                type="button"
                aria-pressed={!isHidden}
                onClick={() => toggleSeries(series.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-[11px] font-medium transition-all duration-150 active:scale-[0.97]",
                  isHidden
                    ? "text-muted-foreground/45 opacity-45 hover:bg-elevated/50"
                    : "text-muted-foreground hover:bg-elevated/70 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "inline-block shrink-0",
                    series.dashed
                      ? "h-0.5 w-2.5 border-t border-dashed"
                      : "h-1.5 w-1.5 rounded-full",
                  )}
                  style={
                    series.dashed
                      ? { borderColor: series.color }
                      : { backgroundColor: series.color }
                  }
                  aria-hidden="true"
                />
                <span>{series.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="h-[232px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={chartData}
            margin={{ top: 8, right: 6, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id="colorInput" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--series-input)"
                  stopOpacity={0.28}
                />
                <stop
                  offset="95%"
                  stopColor="var(--series-input)"
                  stopOpacity={0}
                />
              </linearGradient>
              <linearGradient id="colorOutput" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--series-output)"
                  stopOpacity={0.2}
                />
                <stop
                  offset="95%"
                  stopColor="var(--series-output)"
                  stopOpacity={0}
                />
              </linearGradient>
              <linearGradient
                id="colorCacheCreation"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="5%" stopColor="#a6977b" stopOpacity={0.18} />
                <stop offset="95%" stopColor="#a6977b" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="colorCacheRead" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--series-cache)"
                  stopOpacity={0.18}
                />
                <stop
                  offset="95%"
                  stopColor="var(--series-cache)"
                  stopOpacity={0}
                />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="2 4"
              vertical={false}
              stroke="hsl(var(--border))"
              opacity={0.55}
            />
            <XAxis
              dataKey="xKey"
              axisLine={false}
              tickLine={false}
              tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              dy={8}
              tickFormatter={(value) =>
                formatUsageTrendTickLabel(String(value), chartData)
              }
              allowDuplicatedCategory={false}
            />
            <YAxis
              yAxisId="tokens"
              width={66}
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              tickFormatter={(value) =>
                formatUsageTrendTokenTickLabel(value, tokenTickFormatter)
              }
            />
            <YAxis
              yAxisId="cost"
              orientation="right"
              width={52}
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              tickFormatter={(value) => `$${value}`}
            />
            <Tooltip
              content={<CustomTooltip />}
              cursor={{
                stroke: "hsl(var(--border))",
                strokeDasharray: "3 3",
              }}
            />
            {!hiddenSeries.has("inputTokens") && (
              <Area
                yAxisId="tokens"
                type="monotone"
                dataKey="inputTokens"
                name={t("usage.inputTokens", "输入 Tokens")}
                stroke="var(--series-input)"
                fillOpacity={1}
                fill="url(#colorInput)"
                strokeWidth={2}
                activeDot={{ r: 4, strokeWidth: 0 }}
              />
            )}
            {!hiddenSeries.has("outputTokens") && (
              <Area
                yAxisId="tokens"
                type="monotone"
                dataKey="outputTokens"
                name={t("usage.outputTokens", "输出 Tokens")}
                stroke="var(--series-output)"
                fillOpacity={1}
                fill="url(#colorOutput)"
                strokeWidth={1.75}
                activeDot={{ r: 3.5, strokeWidth: 0 }}
              />
            )}
            {!hiddenSeries.has("cacheCreationTokens") && (
              <Area
                yAxisId="tokens"
                type="monotone"
                dataKey="cacheCreationTokens"
                name={t("usage.cacheCreationTokens", "缓存创建")}
                stroke="#a6977b"
                fillOpacity={1}
                fill="url(#colorCacheCreation)"
                strokeWidth={1.6}
                activeDot={{ r: 3.5, strokeWidth: 0 }}
              />
            )}
            {!hiddenSeries.has("cacheReadTokens") && (
              <Area
                yAxisId="tokens"
                type="monotone"
                dataKey="cacheReadTokens"
                name={t("usage.cacheReadTokens", "缓存命中")}
                stroke="var(--series-cache)"
                fillOpacity={1}
                fill="url(#colorCacheRead)"
                strokeWidth={1.6}
                activeDot={{ r: 3.5, strokeWidth: 0 }}
              />
            )}
            {!hiddenSeries.has("cost") && (
              <Area
                yAxisId="cost"
                type="monotone"
                dataKey="cost"
                name={t("usage.cost", "成本")}
                stroke="var(--series-cost)"
                fill="none"
                strokeWidth={1.75}
                strokeDasharray="4 4"
                activeDot={{ r: 3.5, strokeWidth: 0 }}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Subtle vernier caliper axis rail */}
      <div className="mt-2 px-16">
        <div className="vernier-ticks opacity-50" aria-hidden="true" />
      </div>
    </div>
  );
}
