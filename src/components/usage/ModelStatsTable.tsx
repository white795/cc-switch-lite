import { useTranslation } from "react-i18next";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useModelStats } from "@/lib/query/usage";
import { fmtUsd } from "./format";
import { SummaryValues } from "./PerformanceCells";
import { ServiceTierBadge } from "./ServiceTierBadge";
import type { UsageRangeSelection } from "@/types/usage";

interface ModelStatsTableProps {
  range: UsageRangeSelection;
  appType?: string;
  providerName?: string;
  model?: string;
  refreshIntervalMs: number;
  embedded?: boolean;
}

export function ModelStatsTable({
  range,
  appType,
  providerName,
  model,
  refreshIntervalMs,
  embedded = false,
}: ModelStatsTableProps) {
  const { t } = useTranslation();
  const { data: stats, isLoading } = useModelStats(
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
            <TableHead>{t("usage.model", "模型")}</TableHead>
            <TableHead>{t("usage.performance")}</TableHead>
            <TableHead className="text-right">
              {t("usage.requests", "请求数")}
            </TableHead>
            <TableHead className="text-right">
              {t("usage.tokens", "Tokens")}
            </TableHead>
            <TableHead className="text-right" title={t("usage.planCostHint")}>
              {t(appType === "codex" ? "usage.planCost" : "usage.totalCost")}
            </TableHead>
            <TableHead className="text-right">
              {t("usage.avgCost", "平均成本")}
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
              <TableRow key={`${stat.model}:${stat.serviceTier ?? ""}`}>
                <TableCell className="text-xs font-medium text-foreground">
                  <div className="flex items-center gap-2">
                    <span>{stat.model}</span>
                    {stat.serviceTier && (
                      <ServiceTierBadge
                        model={stat.model}
                        tier={stat.serviceTier}
                        multiplier={stat.costMultiplier}
                        verified={stat.costMultiplier != null}
                      />
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {stat.performance?.length ? (
                    <div className="space-y-1">
                      {stat.performance.map((value) => (
                        <div
                          key={value.app}
                          className="flex flex-wrap items-center gap-1.5 text-[11px]"
                        >
                          <span className="rounded border border-border/70 bg-inset px-1.5 py-0.5 text-[11px] text-foreground/85">
                            {t(`usage.appFilter.${value.app}`)}
                          </span>
                          <span className="tabular-nums">
                            <SummaryValues value={value} />
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    "—"
                  )}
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
                <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                  {fmtUsd(stat.avgCostPerRequest, 6)}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
