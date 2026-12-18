import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRequestLogs } from "@/lib/query/usage";
import {
  getFreshInputTokens,
  isUnpricedUsage,
  type LogFilters,
  type UsageRangeSelection,
} from "@/types/usage";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { UsageDateRangePicker } from "./UsageDateRangePicker";
import {
  fmtInt,
  fmtUsd,
  getLocaleFromLanguage,
  parseFiniteNumber,
} from "./format";
import { RequestSpeed, RequestTime } from "./PerformanceCells";
import { ServiceTierBadge } from "./ServiceTierBadge";

interface RequestLogTableProps {
  range: UsageRangeSelection;
  rangeLabel: string;
  appType?: string;
  providerName?: string;
  model?: string;
  refreshIntervalMs: number;
  onRangeChange?: (range: UsageRangeSelection) => void;
  embedded?: boolean;
  statusCode?: number;
  onStatusCodeChange?: (statusCode: number | undefined) => void;
}

export function RequestLogTable({
  range,
  rangeLabel,
  appType: dashboardAppType,
  providerName,
  model,
  refreshIntervalMs,
  onRangeChange,
  embedded = false,
  statusCode: controlledStatusCode,
  onStatusCodeChange,
}: RequestLogTableProps) {
  const { t, i18n } = useTranslation();

  const [internalStatusCode, setInternalStatusCode] = useState<
    number | undefined
  >(undefined);
  const statusCode =
    onStatusCodeChange !== undefined
      ? controlledStatusCode
      : internalStatusCode;
  const setStatusCode = onStatusCodeChange ?? setInternalStatusCode;

  const [page, setPage] = useState(0);
  const [pageInput, setPageInput] = useState("");
  const pageSize = 20;

  const effectiveFilters: LogFilters = {
    appType:
      dashboardAppType && dashboardAppType !== "all"
        ? dashboardAppType
        : undefined,
    providerName,
    model,
    statusCode,
  };

  const { data: result, isLoading } = useRequestLogs({
    filters: effectiveFilters,
    range,
    page,
    pageSize,
    options: {
      refetchInterval: refreshIntervalMs > 0 ? refreshIntervalMs : false,
    },
  });

  const logs = result?.data ?? [];
  const total = result?.total ?? 0;
  const totalPages = Math.ceil(total / pageSize);

  useEffect(() => {
    setPage(0);
  }, [
    dashboardAppType,
    providerName,
    model,
    statusCode,
    range.customEndDate,
    range.customStartDate,
    range.preset,
  ]);

  const handleGoToPage = () => {
    const trimmed = pageInput.trim();
    if (!/^\d+$/.test(trimmed)) return;
    const parsed = Number(trimmed);
    if (parsed < 1 || parsed > totalPages) return;
    setPage(parsed - 1);
    setPageInput("");
  };

  const language = i18n.resolvedLanguage || i18n.language || "en";
  const locale = getLocaleFromLanguage(language);

  return (
    <div className={embedded ? "" : "space-y-3"}>
      {!embedded && (
        <div className="surface-card rounded-card p-2">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={statusCode?.toString() || "all"}
              onValueChange={(v) => {
                const parsed = Number.parseInt(v, 10);
                setStatusCode(
                  v === "all" || !Number.isFinite(parsed) ? undefined : parsed,
                );
                setPage(0);
              }}
            >
              <SelectTrigger className="h-8 w-[108px] bg-inset/80 text-xs">
                <SelectValue placeholder={t("usage.statusCode")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("common.all")}</SelectItem>
                <SelectItem value="200">200 OK</SelectItem>
                <SelectItem value="400">400</SelectItem>
                <SelectItem value="401">401</SelectItem>
                <SelectItem value="429">429</SelectItem>
                <SelectItem value="500">500</SelectItem>
              </SelectContent>
            </Select>

            {onRangeChange && (
              <UsageDateRangePicker
                selection={range}
                triggerLabel={rangeLabel}
                onApply={onRangeChange}
              />
            )}
          </div>
        </div>
      )}

      {isLoading ? (
        <div
          className={
            embedded
              ? "space-y-2.5 p-4"
              : "surface-card space-y-2.5 rounded-card p-4"
          }
        >
          <div className="h-7 animate-pulse rounded-control bg-inset/90" />
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-9 animate-pulse rounded-control bg-inset/55"
            />
          ))}
        </div>
      ) : (
        <>
          <div
            className={
              embedded
                ? "overflow-x-auto"
                : "surface-card overflow-x-auto rounded-card"
            }
          >
            <Table>
              <TableHeader className="bg-chrome/50">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="whitespace-nowrap pl-4 pr-2.5 text-left">
                    {t("usage.time")}
                  </TableHead>
                  <TableHead className="whitespace-nowrap px-2.5 text-left">
                    {t("usage.billingModel")} /{" "}
                    {t("usage.source", { defaultValue: "Source" })}
                  </TableHead>
                  <TableHead className="whitespace-nowrap px-2.5 text-right">
                    {t("usage.inputAndCache", {
                      defaultValue: "Input / Cache",
                    })}
                  </TableHead>
                  <TableHead className="whitespace-nowrap px-2.5 text-right">
                    {t("usage.outputTokens")}
                  </TableHead>
                  <TableHead className="whitespace-nowrap px-2.5 text-right">
                    {t("usage.timingAndSpeed", {
                      defaultValue: "Duration / TTFT · Speed",
                    })}
                  </TableHead>
                  <TableHead className="whitespace-nowrap pl-2.5 pr-4 text-right">
                    {t(
                      dashboardAppType === "codex"
                        ? "usage.planCost"
                        : "usage.totalCost",
                    )}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-10 text-center text-xs text-muted-foreground"
                    >
                      {t("usage.noData")}
                    </TableCell>
                  </TableRow>
                ) : (
                  logs.map((log) => {
                    const unpriced = isUnpricedUsage(log);
                    const providerRaw =
                      log.providerName || t("usage.unknownProvider");
                    const rawSource = log.dataSource || "proxy";
                    const isSessionSource =
                      rawSource.endsWith("_session") ||
                      rawSource === "session_log";
                    const shortSource =
                      rawSource === "proxy"
                        ? "proxy"
                        : isSessionSource
                          ? "session"
                          : rawSource;
                    const cleanProvider = isSessionSource
                      ? providerRaw.replace(/\s*\(session\)\s*$/i, "")
                      : providerRaw;
                    const hasAbnormalStatus =
                      log.statusCode != null &&
                      (log.statusCode < 200 || log.statusCode >= 300);

                    return (
                      <TableRow key={log.requestId}>
                        <TableCell className="whitespace-nowrap pl-4 pr-2.5 text-left text-xs text-muted-foreground tabular-nums">
                          <div className="inline-flex items-center gap-1.5">
                            <span>
                              {new Date(log.createdAt * 1000).toLocaleString(
                                locale,
                                {
                                  month: "2-digit",
                                  day: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                },
                              )}
                            </span>
                            {hasAbnormalStatus && (
                              <span className="inline-flex items-center rounded border border-destructive/35 bg-destructive/12 px-1.5 py-0.5 text-[11px] font-medium leading-none text-destructive tabular-nums">
                                {log.statusCode}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-[260px] px-2.5 text-left text-xs">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="truncate font-medium text-foreground"
                              title={
                                log.requestModel &&
                                log.requestModel !== log.model
                                  ? `${log.requestModel} → ${log.model}`
                                  : log.model
                              }
                            >
                              {log.requestModel &&
                              log.requestModel !== log.model ? (
                                <>
                                  {log.requestModel}
                                  <span className="text-muted-foreground">
                                    {" → "}
                                    {log.model}
                                  </span>
                                </>
                              ) : (
                                log.model
                              )}
                            </span>
                            {log.dataSource === "codex_session" && (
                              <ServiceTierBadge
                                model={log.model}
                                tier={log.serviceTier}
                                multiplier={log.costMultiplier}
                                verified={log.fastRateKnown}
                              />
                            )}
                          </div>
                          <div
                            className="mt-0.5 truncate text-[11px] text-muted-foreground"
                            title={`${providerRaw} · ${rawSource}`}
                          >
                            {cleanProvider}
                            <span className="mx-1 text-muted-foreground/50">
                              ·
                            </span>
                            <span>{shortSource}</span>
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap px-2.5 text-right text-xs tabular-nums">
                          {(() => {
                            const freshInput = getFreshInputTokens(log);
                            const isCacheInclusive =
                              log.inputTokens !== freshInput;
                            return (
                              <div
                                className="font-medium text-foreground"
                                title={
                                  isCacheInclusive
                                    ? `Raw: ${log.inputTokens.toLocaleString()}`
                                    : undefined
                                }
                              >
                                {fmtInt(freshInput, locale)}
                              </div>
                            );
                          })()}
                          {(log.cacheReadTokens > 0 ||
                            log.cacheCreationTokens > 0) && (
                            <div className="mt-0.5 whitespace-nowrap text-[11px] text-muted-foreground tabular-nums">
                              {[
                                log.cacheReadTokens > 0 &&
                                  `R ${fmtInt(log.cacheReadTokens, locale)}`,
                                log.cacheCreationTokens > 0 &&
                                  `W ${fmtInt(log.cacheCreationTokens, locale)}`,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap px-2.5 text-right text-xs font-medium text-foreground tabular-nums">
                          {fmtInt(log.outputTokens, locale)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap px-2.5 text-right text-xs tabular-nums">
                          <div className="text-foreground/90">
                            <RequestTime log={log} />
                          </div>
                          <div className="mt-0.5 whitespace-nowrap text-[11px] text-muted-foreground tabular-nums empty:hidden">
                            <RequestSpeed log={log} />
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap pl-2.5 pr-4 text-right text-xs tabular-nums">
                          <div
                            title={
                              log.dataSource === "codex_session"
                                ? t("usage.planCostHint")
                                : undefined
                            }
                            className={`font-medium ${
                              unpriced
                                ? "text-muted-foreground"
                                : "text-foreground"
                            }`}
                          >
                            {unpriced
                              ? t("usage.unpriced", "未定价")
                              : fmtUsd(log.totalCostUsd, 4)}
                          </div>
                          {parseFiniteNumber(log.costMultiplier) != null &&
                            parseFiniteNumber(log.costMultiplier) !== 1 && (
                              <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                                ×
                                {parseFiniteNumber(log.costMultiplier)?.toFixed(
                                  2,
                                )}
                              </div>
                            )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <div
            className={
              embedded
                ? "flex flex-wrap items-center justify-between gap-2 border-t border-border/65 bg-chrome/30 px-4 py-2.5 text-xs text-muted-foreground"
                : "flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
            }
          >
            <span className="tabular-nums">
              {t("usage.totalRecords", { total })}
            </span>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                className="h-7 w-7 p-0"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              {(() => {
                const pages: (number | string)[] = [];
                if (totalPages <= 9) {
                  for (let i = 0; i < totalPages; i++) pages.push(i);
                } else {
                  const pageSet = new Set<number>();
                  for (let i = 0; i < 3; i++) pageSet.add(i);
                  for (let i = totalPages - 3; i < totalPages; i++)
                    pageSet.add(i);
                  for (
                    let i = Math.max(0, page - 1);
                    i <= Math.min(totalPages - 1, page + 1);
                    i++
                  )
                    pageSet.add(i);
                  const sorted = Array.from(pageSet).sort((a, b) => a - b);
                  for (let i = 0; i < sorted.length; i++) {
                    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
                      pages.push(`ellipsis-${i}`);
                    }
                    pages.push(sorted[i]);
                  }
                }
                return pages.map((p) =>
                  typeof p === "string" ? (
                    <span key={p} className="px-1.5 text-muted-foreground">
                      ...
                    </span>
                  ) : (
                    <Button
                      key={p}
                      variant={p === page ? "default" : "outline"}
                      size="sm"
                      className="h-7 w-7 p-0 text-xs tabular-nums"
                      onClick={() => setPage(p)}
                    >
                      {p + 1}
                    </Button>
                  ),
                );
              })()}
              <Button
                size="sm"
                variant="outline"
                className="h-7 w-7 p-0"
                disabled={page >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <div className="ml-2 flex items-center gap-1">
                <Input
                  type="text"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleGoToPage();
                  }}
                  placeholder={t("usage.pageInputPlaceholder")}
                  className="h-7 w-14 text-center text-xs tabular-nums"
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={handleGoToPage}
                >
                  {t("usage.goToPage")}
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
