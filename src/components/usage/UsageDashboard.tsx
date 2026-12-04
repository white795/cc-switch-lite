import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { UsageHero } from "./UsageHero";
import { UsageTrendChart } from "./UsageTrendChart";
import { RequestLogTable } from "./RequestLogTable";
import { ProviderStatsTable } from "./ProviderStatsTable";
import { ModelStatsTable } from "./ModelStatsTable";
import {
  KNOWN_APP_TYPES,
  type AppType,
  type AppTypeFilter,
  type UsageRangeSelection,
} from "@/types/usage";
import { motion } from "framer-motion";
import {
  RefreshCw,
  Coins,
  DatabaseBackup,
  Loader2,
  ScanSearch,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useQueryClient } from "@tanstack/react-query";
import { usageKeys, useModelStats, useProviderStats } from "@/lib/query/usage";
import { useUsageEventBridge } from "@/hooks/useUsageEventBridge";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PricingConfigPanel } from "@/components/usage/PricingConfigPanel";
import { cn } from "@/lib/utils";
import { getLocaleFromLanguage } from "./format";
import { getUsageRangePresetLabel, resolveUsageRange } from "@/lib/usageRange";
import { UsageDateRangePicker } from "./UsageDateRangePicker";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { usageApi } from "@/lib/api/usage";
import { toast } from "sonner";
import type { VisibleApps } from "@/types";

const APP_FILTER_OPTIONS: AppTypeFilter[] = ["all", ...KNOWN_APP_TYPES];

const APP_FILTER_SHORT_TEXT: Record<AppType, string> = {
  claude: "Claude",
  codex: "Codex",
  gemini: "Gemini",
  grokbuild: "Grok",
  opencode: "OpenCode",
  pi: "Pi",
  mcode: "MiniMax",
  agy: "Agy",
};

const DEFAULT_REFRESH_INTERVAL_MS = 30000;
const REFRESH_INTERVAL_OPTIONS_MS = [0, 5000, 10000, 30000, 60000] as const;
type RefreshIntervalOption = (typeof REFRESH_INTERVAL_OPTIONS_MS)[number];

const isRefreshIntervalOption = (
  value: number | undefined,
): value is RefreshIntervalOption =>
  REFRESH_INTERVAL_OPTIONS_MS.includes(value as RefreshIntervalOption);

const normalizeRefreshInterval = (value: number | undefined) =>
  isRefreshIntervalOption(value) ? value : DEFAULT_REFRESH_INTERVAL_MS;

// Select 的 "all" 哨兵和用户自定义名称同处一个值域——真有来源/模型叫 "all"
// 就会撞名（重复 value、选中即清空筛选）。动态选项统一加前缀编码隔离值域。
const DYNAMIC_OPTION_PREFIX = "v:";
const encodeOptionValue = (name: string) => `${DYNAMIC_OPTION_PREFIX}${name}`;
const decodeOptionValue = (value: string) =>
  value === "all" ? undefined : value.slice(DYNAMIC_OPTION_PREFIX.length);

type UsageTableTab = "logs" | "providers" | "models";

interface UsageDashboardProps {
  initialApp?: AppTypeFilter;
  visibleApps?: VisibleApps;
  refreshIntervalMs?: number;
  onRefreshIntervalChange?: (next: number) => Promise<boolean> | boolean | void;
  sessionAutoSyncEnabled?: boolean;
  onSessionAutoSyncEnabledChange?: (
    next: boolean,
  ) => Promise<boolean> | boolean | void;
}

export function UsageDashboard({
  initialApp = "all",
  visibleApps,
  refreshIntervalMs: savedRefreshIntervalMs,
  onRefreshIntervalChange,
  sessionAutoSyncEnabled = true,
  onSessionAutoSyncEnabledChange,
}: UsageDashboardProps = {}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [range, setRange] = useState<UsageRangeSelection>({ preset: "today" });
  const [appType, setAppType] = useState<AppTypeFilter>(initialApp);
  const [providerName, setProviderName] = useState<string | undefined>(
    undefined,
  );
  const [model, setModel] = useState<string | undefined>(undefined);
  const [activeTableTab, setActiveTableTab] = useState<UsageTableTab>("logs");
  const [logStatusCode, setLogStatusCode] = useState<number | undefined>(
    undefined,
  );
  const [refreshIntervalMs, setRefreshIntervalMs] = useState(() =>
    normalizeRefreshInterval(savedRefreshIntervalMs),
  );
  const [showRebuildConfirm, setShowRebuildConfirm] = useState(false);
  const [rebuildingCodex, setRebuildingCodex] = useState(false);
  const [syncingSession, setSyncingSession] = useState(false);

  useEffect(() => {
    setRefreshIntervalMs(normalizeRefreshInterval(savedRefreshIntervalMs));
  }, [savedRefreshIntervalMs]);

  useEffect(() => {
    if (appType !== "all" && visibleApps?.[appType] === false) {
      setAppType("all");
      setProviderName(undefined);
      setModel(undefined);
    }
  }, [appType, visibleApps]);

  // 切应用时清掉下游筛选，避免留下一个在新范围内查无数据的"幽灵"组合；
  // 切 Provider 同理清掉模型（模型选项随 Provider 级联）。
  const changeAppType = (next: AppTypeFilter) => {
    setAppType(next);
    if (next !== appType) {
      setProviderName(undefined);
      setModel(undefined);
    }
  };
  const changeProviderName = (next: string | undefined) => {
    setProviderName(next);
    if (next !== providerName) {
      setModel(undefined);
    }
  };

  // 后端写入新日志时 emit `usage-log-recorded`，本 hook 立刻 invalidate 所有
  // usage 查询，实现实时刷新（仅在 Dashboard 挂载时生效，离开页面自动取消监听）
  useUsageEventBridge();

  const changeRefreshInterval = async (next: number) => {
    const normalized = normalizeRefreshInterval(next);
    const previous = refreshIntervalMs;
    setRefreshIntervalMs(normalized);
    queryClient.invalidateQueries({ queryKey: usageKeys.all });
    try {
      const saved = await onRefreshIntervalChange?.(normalized);
      if (saved === false) {
        setRefreshIntervalMs(previous);
      }
    } catch (error) {
      console.error(
        "[UsageDashboard] Failed to persist refresh interval",
        error,
      );
      setRefreshIntervalMs(previous);
    }
  };

  const rebuildCodexUsage = async () => {
    setShowRebuildConfirm(false);
    setRebuildingCodex(true);
    try {
      const result = await usageApi.rebuildCodexUsage();
      await queryClient.invalidateQueries({ queryKey: usageKeys.all });
      const message = t("usage.rebuildCodex.completed", {
        imported: result.imported,
        errors: result.errors.length,
        suspected: result.suspectedDuplicates,
        deferred: result.deferredFiles,
      });
      if (result.errors.length > 0 || result.deferredFiles > 0) {
        toast.warning(message);
      } else {
        toast.success(message);
      }
    } catch (error) {
      toast.error(
        t("usage.rebuildCodex.failed", {
          error: String(error),
        }),
      );
    } finally {
      setRebuildingCodex(false);
    }
  };

  // 手动触发一次会话日志同步：手动模式下是唯一的直连用量补录途径，
  // 入口按钮仅在关闭自动扫描时展示（自动模式有后台定时扫描，无需手动触发）
  const runManualSessionSync = async () => {
    setSyncingSession(true);
    try {
      const result = await usageApi.syncSessionUsage();
      await queryClient.invalidateQueries({ queryKey: usageKeys.all });
      const message = t("usage.sessionSync.syncCompleted", {
        imported: result.imported,
        files: result.filesScanned,
        errors: result.errors.length,
      });
      if (result.errors.length > 0) {
        toast.warning(message);
      } else {
        toast.success(message);
      }
    } catch (error) {
      toast.error(
        t("usage.sessionSync.syncFailed", {
          error: String(error),
        }),
      );
    } finally {
      setSyncingSession(false);
    }
  };

  const language = i18n.resolvedLanguage || i18n.language || "en";
  const locale = getLocaleFromLanguage(language);
  const resolvedRange = useMemo(() => resolveUsageRange(range), [range]);
  const rangeLabel = useMemo(() => {
    if (range.preset !== "custom") {
      return getUsageRangePresetLabel(range.preset, t);
    }

    const startStr = new Date(resolvedRange.startDate * 1000).toLocaleString(
      locale,
    );

    if (range.liveEndTime) {
      return `${startStr} → ${t("usage.liveEndTimeNow", "现在")}`;
    }

    const endStr = new Date(resolvedRange.endDate * 1000).toLocaleString(
      locale,
    );
    return `${startStr} - ${endStr}`;
  }, [locale, range, resolvedRange.endDate, resolvedRange.startDate, t]);

  const optionsRefetch = {
    refetchInterval:
      refreshIntervalMs > 0 ? refreshIntervalMs : (false as const),
  };
  const { data: providerOptionsData } = useProviderStats(
    range,
    { appType },
    optionsRefetch,
  );
  const { data: modelOptionsData } = useModelStats(
    range,
    { appType, providerName },
    optionsRefetch,
  );

  const providerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const stat of providerOptionsData ?? []) {
      names.add(stat.providerName);
    }
    if (providerName) names.add(providerName);
    return Array.from(names);
  }, [providerOptionsData, providerName]);

  const modelOptions = useMemo(() => {
    const names = new Set<string>();
    for (const stat of modelOptionsData ?? []) {
      names.add(stat.model);
    }
    if (model) names.add(model);
    return Array.from(names);
  }, [modelOptionsData, model]);

  const tableTabs: ReadonlyArray<{ id: UsageTableTab; label: string }> = [
    { id: "logs", label: t("usage.requestLogs") },
    { id: "providers", label: t("usage.providerStats") },
    { id: "models", label: t("usage.modelStats") },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22 }}
      className="space-y-4 pb-8"
    >
      {/* Unified Single-Row Telemetry Toolbar (fits cleanly in 900–1000px default window) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Text-Labeled App Segmented Rail */}
        <div className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[9px] border border-border/75 bg-chrome p-[3px]">
          {APP_FILTER_OPTIONS.filter(
            (type) => type === "all" || visibleApps?.[type] !== false,
          ).map((type) => {
            const fullLabel = t(`usage.appFilter.${type}`);
            const shortLabel =
              type === "all" ? fullLabel : APP_FILTER_SHORT_TEXT[type];
            const isActive = appType === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => changeAppType(type)}
                title={fullLabel}
                aria-label={fullLabel}
                aria-pressed={isActive}
                className={cn(
                  "inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-xs font-medium transition-all duration-150 active:scale-[0.97]",
                  isActive
                    ? "bg-elevated text-foreground shadow-sm ring-1 ring-border surface-specular"
                    : "text-muted-foreground hover:bg-background/35 hover:text-foreground",
                )}
              >
                {isActive && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_6px_rgba(var(--accent-rgb),0.7)]"
                    aria-hidden="true"
                  />
                )}
                <span>{shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Right: Cascade Selects + Refresh + Date Range & Calendar Icon */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            value={
              providerName != null ? encodeOptionValue(providerName) : "all"
            }
            onValueChange={(v) => changeProviderName(decodeOptionValue(v))}
          >
            <SelectTrigger
              className="h-8 w-[96px] bg-card px-2 text-xs focus:border-primary/50 [&>span]:min-w-0 [&>span]:truncate"
              title={providerName ?? t("usage.filterBySource")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-w-[280px]">
              <SelectItem value="all">{t("usage.allSources")}</SelectItem>
              {providerOptions.map((name) => (
                <SelectItem
                  key={name}
                  value={encodeOptionValue(name)}
                  title={name}
                  className="[&>span]:min-w-0 [&>span]:truncate"
                >
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={model != null ? encodeOptionValue(model) : "all"}
            onValueChange={(v) => setModel(decodeOptionValue(v))}
          >
            <SelectTrigger
              className="h-8 w-[96px] bg-card px-2 text-xs focus:border-primary/50 [&>span]:min-w-0 [&>span]:truncate"
              title={model ?? t("usage.filterByModel")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-w-[280px]">
              <SelectItem value="all">{t("usage.allModels")}</SelectItem>
              {modelOptions.map((name) => (
                <SelectItem
                  key={name}
                  value={encodeOptionValue(name)}
                  title={name}
                  className="[&>span]:min-w-0 [&>span]:truncate"
                >
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={String(refreshIntervalMs)}
            onValueChange={(v) => changeRefreshInterval(Number(v))}
          >
            <SelectTrigger
              className="h-8 w-[74px] bg-card px-2 text-xs tabular-nums focus:border-primary/50"
              title={t("usage.refreshInterval")}
              aria-label={t("usage.refreshInterval")}
            >
              <span className="flex items-center gap-1">
                <RefreshCw className="h-3 w-3 shrink-0 text-muted-foreground" />
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              {REFRESH_INTERVAL_OPTIONS_MS.map((ms) => (
                <SelectItem key={ms} value={String(ms)}>
                  {ms > 0 ? `${ms / 1000}s` : t("usage.refreshOff")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Segmented Date Range + Compact Calendar Icon */}
          <div className="inline-flex items-center gap-0.5 rounded-[9px] border border-border/75 bg-chrome p-[3px]">
            {(["today", "7d", "30d"] as const).map((preset) => {
              const isActive = range.preset === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRange({ preset })}
                  aria-pressed={isActive}
                  className={cn(
                    "h-[26px] rounded-[6px] px-2 text-xs font-medium transition-all duration-150 active:scale-[0.97]",
                    isActive
                      ? "bg-elevated text-foreground shadow-sm ring-1 ring-border surface-specular"
                      : "text-muted-foreground hover:bg-background/35 hover:text-foreground",
                  )}
                >
                  {getUsageRangePresetLabel(preset, t)}
                </button>
              );
            })}
            <div className="mx-0.5 h-3.5 w-px bg-border/70" />
            <UsageDateRangePicker
              selection={range}
              triggerLabel={rangeLabel}
              compactTrigger
              onApply={(nextRange) => setRange(nextRange)}
            />
          </div>
        </div>
      </div>

      {/* Hero Bento Metric Card */}
      <UsageHero
        range={range}
        rangeLabel={rangeLabel}
        appType={appType === "all" ? undefined : appType}
        providerName={providerName}
        model={model}
        refreshIntervalMs={refreshIntervalMs}
      />

      {/* Trend Spline Chart Card */}
      <UsageTrendChart
        range={range}
        rangeLabel={rangeLabel}
        appType={appType}
        providerName={providerName}
        model={model}
        refreshIntervalMs={refreshIntervalMs}
      />

      {/* Unified Table Card (Accessible Radix Tabs + Status Filter) */}
      <Tabs
        value={activeTableTab}
        onValueChange={(v) =>
          setActiveTableTab(v as "logs" | "providers" | "models")
        }
        className="surface-card overflow-hidden rounded-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 px-4">
          <TabsList
            aria-label={t("usage.title")}
            className="h-auto gap-1 rounded-none bg-transparent p-0"
          >
            {tableTabs.map((tab) => (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                className="relative min-w-0 rounded-none bg-transparent px-3 py-3 text-[13px] font-medium shadow-none ring-0 data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none data-[state=active]:ring-0 data-[state=inactive]:hover:bg-transparent after:pointer-events-none after:absolute after:bottom-0 after:left-1 after:right-1 after:h-[2px] after:rounded-t-full after:bg-transparent data-[state=active]:after:bg-primary data-[state=active]:after:shadow-[0_-1px_10px_rgba(var(--accent-rgb),0.55)]"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>

          {activeTableTab === "logs" && (
            <div className="py-1.5">
              <Select
                value={logStatusCode?.toString() || "all"}
                onValueChange={(v) => {
                  const parsed = Number.parseInt(v, 10);
                  setLogStatusCode(
                    v === "all" || !Number.isFinite(parsed)
                      ? undefined
                      : parsed,
                  );
                }}
              >
                <SelectTrigger className="h-7 w-[108px] bg-inset/80 text-xs">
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
            </div>
          )}
        </div>

        <TabsContent value="logs" className="mt-0">
          <RequestLogTable
            embedded
            range={range}
            rangeLabel={rangeLabel}
            appType={appType}
            providerName={providerName}
            model={model}
            statusCode={logStatusCode}
            onStatusCodeChange={setLogStatusCode}
            refreshIntervalMs={refreshIntervalMs}
          />
        </TabsContent>

        <TabsContent value="providers" className="mt-0">
          <ProviderStatsTable
            embedded
            range={range}
            appType={appType}
            providerName={providerName}
            model={model}
            refreshIntervalMs={refreshIntervalMs}
          />
        </TabsContent>

        <TabsContent value="models" className="mt-0">
          <ModelStatsTable
            embedded
            range={range}
            appType={appType}
            providerName={providerName}
            model={model}
            refreshIntervalMs={refreshIntervalMs}
          />
        </TabsContent>
      </Tabs>

      {/* Auxiliary Sync, Pricing & Maintenance Controls */}
      <div className="space-y-2.5">
        <div className="surface-card flex flex-col justify-between gap-3 rounded-card px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-border/75 bg-inset">
              <ScanSearch className="h-3.5 w-3.5 text-primary" />
            </div>
            <div>
              <h3 className="text-[13px] font-medium text-foreground">
                {t("usage.sessionSync.title")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t("usage.sessionSync.description")}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {!sessionAutoSyncEnabled && (
              <Button
                variant="outline"
                size="sm"
                disabled={syncingSession}
                onClick={() => void runManualSessionSync()}
              >
                {syncingSession ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {t("usage.sessionSync.syncNow")}
              </Button>
            )}
            <Switch
              checked={sessionAutoSyncEnabled}
              onCheckedChange={(value) =>
                void onSessionAutoSyncEnabledChange?.(value)
              }
              aria-label={t("usage.sessionSync.title")}
            />
          </div>
        </div>

        <Accordion
          type="multiple"
          defaultValue={[]}
          className="w-full space-y-2.5"
        >
          <AccordionItem
            value="pricing"
            className="surface-card overflow-hidden rounded-card"
          >
            <AccordionTrigger className="px-4 py-3 hover:bg-elevated/40 hover:no-underline data-[state=open]:bg-elevated/40">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-border/75 bg-inset">
                  <Coins className="h-3.5 w-3.5 text-primary" />
                </div>
                <div className="text-left">
                  <h3 className="text-[13px] font-medium text-foreground">
                    {t("settings.advanced.pricing.title")}
                  </h3>
                  <p className="text-xs font-normal text-muted-foreground">
                    {t("settings.advanced.pricing.description")}
                  </p>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="border-t border-border/60 px-4 pb-4 pt-3.5">
              <PricingConfigPanel />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem
            value="maintenance"
            className="surface-card overflow-hidden rounded-card"
          >
            <AccordionTrigger className="px-4 py-3 hover:bg-elevated/40 hover:no-underline data-[state=open]:bg-elevated/40">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-border/75 bg-inset">
                  <DatabaseBackup className="h-3.5 w-3.5 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <h3 className="text-[13px] font-medium text-foreground">
                    {t("usage.rebuildCodex.title")}
                  </h3>
                  <p className="text-xs font-normal text-muted-foreground">
                    {t("usage.rebuildCodex.description")}
                  </p>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="border-t border-border/60 px-4 pb-4 pt-3.5">
              <div className="flex items-center justify-between gap-4 rounded-control border border-destructive/25 bg-destructive/[0.06] p-3.5">
                <p className="text-xs text-muted-foreground">
                  {t("usage.rebuildCodex.warning")}
                </p>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={rebuildingCodex}
                  onClick={() => setShowRebuildConfirm(true)}
                  className="shrink-0"
                >
                  {rebuildingCodex ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <DatabaseBackup className="h-3.5 w-3.5" />
                  )}
                  {t("usage.rebuildCodex.action")}
                </Button>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>

      <ConfirmDialog
        isOpen={showRebuildConfirm}
        title={t("usage.rebuildCodex.confirmTitle")}
        message={t("usage.rebuildCodex.confirmMessage")}
        confirmText={t("usage.rebuildCodex.confirmAction")}
        variant="destructive"
        onConfirm={() => void rebuildCodexUsage()}
        onCancel={() => setShowRebuildConfirm(false)}
      />
    </motion.div>
  );
}
