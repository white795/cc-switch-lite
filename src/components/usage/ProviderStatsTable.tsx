import { useTranslation } from "react-i18next";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useProviderStats } from "@/lib/query/usage";
import { fmtUsd } from "./format";
import { SummaryValues } from "./PerformanceCells";
import type { UsageRangeSelection } from "@/types/usage";

interface ProviderStatsTableProps {
  range: UsageRangeSelection;
  appType?: string;
  providerName?: string;
  model?: string;
  refreshIntervalMs: number;
  embedded?: boolean;
}

export function ProviderStatsTable({
  range,
  appType,
  providerName,
  model,
  refreshIntervalMs,
  embedded = false,
}: ProviderStatsTableProps) {
  const { t } = useTranslation();
  const { data: stats, isLoading } = useProviderStats(
    range,
    { appType, providerName, model },
    {
      includePerformance: true,
      refetchInterval: refreshIntervalMs > 0 ? refreshIntervalMs : false,
    },
  );

  if (isLoading) {
    return (
      <div
        className={
          embedded
            ? "space-y-2.5 p-4"
            : "surface-card space-y-2.5 rounded-card p-4"
        }
      >
        <div className="h-7 animate-pulse rounded-control bg-inset/90" />
        {Array.from({ length: 5 }).map((_, idx) => (
          <div
            key={idx}
            className="h-9 animate-pulse rounded-control bg-inset/55"
          />
        ))}
      </div>
    );
  }

  return (
    <div
      className={
        embedded
          ? "overflow-x-auto"
          : "surface-card overflow-hidden rounded-card"
      }
    >
      <Table>
        <TableHeader className="bg-chrome/45">
          <TableRow className="hover:bg-transparent">
            <TableHead>{t("usage.provider", "Provider")}</TableHead>
            <TableHead className="text-right">
              {t("usage.requests", "请求数")}
            </TableHead>
            <TableHead className="text-right">
              {t("usage.tokens", "Tokens")}
            </TableHead>
            <TableHead className="text-right" title={t("usage.planCostHint")}>
              {t(appType === "codex" ? "usage.planCost" : "usage.cost")}
            </TableHead>
            <TableHead className="text-right">
              {t("usage.successRate", "成功率")}
            </TableHead>
            <TableHead className="text-right">
              {t("usage.performance")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {stats?.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={6}
                className="py-10 text-center text-xs text-muted-foreground"
              >
                {t("usage.noData", "暂无数据")}
              </TableCell>
            </TableRow>
          ) : (
            stats?.map((stat) => (
              <TableRow key={`${stat.appType}:${stat.providerId}`}>
                <TableCell className="text-xs font-medium text-foreground">
                  {stat.providerName}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {stat.requestCount.toLocaleString()}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {stat.totalTokens.toLocaleString()}
                </TableCell>
                <TableCell className="text-right text-xs font-medium text-foreground tabular-nums">
                  {fmtUsd(stat.totalCost, 4)}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  <span
                    className={
                      stat.successRate >= 95
                        ? "text-emerald-500 dark:text-emerald-400"
                        : "text-foreground"
                    }
                  >
                    {stat.successRate.toFixed(1)}%
                  </span>
                </TableCell>
                <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                  {stat.performance ? (
                    <SummaryValues value={stat.performance} />
                  ) : (
                    "—"
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
