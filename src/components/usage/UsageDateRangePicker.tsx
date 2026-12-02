import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { getUsageRangePresetLabel, resolveUsageRange } from "@/lib/usageRange";
import { getLocaleFromLanguage } from "./format";
import type { UsageRangePreset, UsageRangeSelection } from "@/types/usage";

type DraftField = "start" | "end";

const PRESETS: UsageRangePreset[] = ["today", "1d", "7d", "14d", "30d"];

interface UsageDateRangePickerProps {
  selection: UsageRangeSelection;
  onApply: (selection: UsageRangeSelection) => void;
  triggerLabel: string;
  compactTrigger?: boolean;
}

/* ── helpers ── */

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function toTs(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

function fromTs(ts: number): Date {
  return new Date(ts * 1000);
}

function fmtDate(ts: number): string {
  const d = fromTs(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtTime(ts: number): string {
  const d = fromTs(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function parseDateInput(ts: number, value: string): number {
  const [y, m, d] = value.split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d))
    return ts;
  const base = fromTs(ts);
  return toTs(new Date(y, m - 1, d, base.getHours(), base.getMinutes()));
}

function parseTimeInput(ts: number, value: string): number {
  const [h, min] = value.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return ts;
  const base = fromTs(ts);
  return toTs(
    new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, min),
  );
}

function setDateKeepTime(ts: number, day: Date): number {
  const base = fromTs(ts);
  return toTs(
    new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      base.getHours(),
      base.getMinutes(),
    ),
  );
}

function getCalendarDays(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = new Date(first);
  gridStart.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return d;
  });
}

/* ── component ── */

export function UsageDateRangePicker({
  selection,
  onApply,
  triggerLabel,
  compactTrigger = false,
}: UsageDateRangePickerProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [activeField, setActiveField] = useState<DraftField>("start");
  const resolvedRange = useMemo(
    () => resolveUsageRange(selection),
    [selection],
  );
  const [draftStart, setDraftStart] = useState(resolvedRange.startDate);
  const [draftEnd, setDraftEnd] = useState(resolvedRange.endDate);
  const [draftLiveEnd, setDraftLiveEnd] = useState(
    selection.preset === "custom" ? (selection.liveEndTime ?? false) : false,
  );
  const [displayMonth, setDisplayMonth] = useState(
    () =>
      new Date(
        fromTs(resolvedRange.startDate).getFullYear(),
        fromTs(resolvedRange.startDate).getMonth(),
        1,
      ),
  );
  const [error, setError] = useState<string | null>(null);

  const language = i18n.resolvedLanguage || i18n.language || "en";
  const locale = getLocaleFromLanguage(language);

  // Reset draft when popover opens
  useEffect(() => {
    if (!open) return;
    const r = resolveUsageRange(selection);
    setDraftStart(r.startDate);
    setDraftEnd(r.endDate);
    setDraftLiveEnd(
      selection.preset === "custom" ? (selection.liveEndTime ?? false) : false,
    );
    setDisplayMonth(
      new Date(
        fromTs(r.startDate).getFullYear(),
        fromTs(r.startDate).getMonth(),
        1,
      ),
    );
    setActiveField("start");
    setError(null);
  }, [open, selection]);

  // Keep draftEnd ticking when live mode is active and popover is open
  useEffect(() => {
    if (!open || !draftLiveEnd) return;
    const tick = () => setDraftEnd(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [open, draftLiveEnd]);

  const calendarDays = useMemo(
    () => getCalendarDays(displayMonth),
    [displayMonth],
  );

  const weekdayLabels = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) =>
        new Intl.DateTimeFormat(locale, { weekday: "narrow" }).format(
          new Date(2024, 0, 7 + i),
        ),
      ),
    [locale],
  );

  const startDay = fromTs(draftStart);
  const endDay = fromTs(draftEnd);
  const today = new Date();
  const isCustomActive = selection.preset === "custom";

  /* Pick a date from the calendar */
  const handleDatePick = (day: Date) => {
    setError(null);

    // When live end time is active, calendar only controls start date
    if (draftLiveEnd) {
      const nextTs = setDateKeepTime(draftStart, day);
      setDraftStart(nextTs);
      return;
    }

    const nextTs = setDateKeepTime(
      activeField === "start" ? draftStart : draftEnd,
      day,
    );

    if (activeField === "start") {
      setDraftStart(nextTs);
      if (nextTs > draftEnd) {
        setDraftEnd(nextTs);
      }
      setActiveField("end");
    } else {
      if (nextTs < draftStart) {
        setDraftStart(nextTs);
        setActiveField("end");
      } else {
        setDraftEnd(nextTs);
      }
    }

    if (
      day.getMonth() !== displayMonth.getMonth() ||
      day.getFullYear() !== displayMonth.getFullYear()
    ) {
      setDisplayMonth(new Date(day.getFullYear(), day.getMonth(), 1));
    }
  };

  const handleApply = () => {
    setError(null);
    if (draftStart > draftEnd) {
      setError(t("usage.invalidTimeRangeOrder", "开始时间不能晚于结束时间"));
      return;
    }
    onApply({
      preset: "custom",
      customStartDate: draftStart,
      customEndDate: draftEnd,
      liveEndTime: draftLiveEnd,
    });
    setOpen(false);
  };

  const goToToday = () => {
    setDisplayMonth(new Date(today.getFullYear(), today.getMonth(), 1));
  };

  /* ── Field card (start / end) ── */
  const renderField = (field: DraftField) => {
    const isActive = activeField === field;
    const isEndLive = field === "end" && draftLiveEnd;
    const ts = field === "start" ? draftStart : draftEnd;
    const setTs = field === "start" ? setDraftStart : setDraftEnd;
    const label =
      field === "start"
        ? t("usage.startTime", "开始时间")
        : t("usage.endTime", "结束时间");

    return (
      <div
        className={cn(
          "rounded-[9px] border px-3 py-2 transition-all",
          isEndLive
            ? "cursor-not-allowed border-border/40 bg-inset/40 opacity-55"
            : isActive
              ? "cursor-pointer border-primary/60 bg-primary/[0.08] ring-1 ring-primary/25"
              : "cursor-pointer border-border/75 bg-inset/70 hover:border-border",
        )}
        onClick={() => {
          if (!isEndLive) setActiveField(field);
        }}
      >
        <div className="mb-1 text-[11px] font-medium text-muted-foreground">
          {label}
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            type="date"
            className={cn(
              "h-7 flex-1 border-0 bg-transparent p-0 font-mono text-xs shadow-none focus:ring-0 focus-visible:ring-0",
              isEndLive && "pointer-events-none",
            )}
            value={fmtDate(ts)}
            onChange={(e) => {
              if (isEndLive) return;
              const next = parseDateInput(ts, e.target.value);
              setTs(next);
              const d = fromTs(next);
              setDisplayMonth(new Date(d.getFullYear(), d.getMonth(), 1));
              setError(null);
            }}
            onFocus={() => {
              if (!isEndLive) setActiveField(field);
            }}
            readOnly={isEndLive}
          />
          <Input
            type="time"
            step={60}
            className={cn(
              "h-7 w-[82px] flex-none border-0 bg-transparent p-0 font-mono text-xs shadow-none focus:ring-0 focus-visible:ring-0",
              isEndLive && "pointer-events-none",
            )}
            value={fmtTime(ts)}
            onChange={(e) => {
              if (isEndLive) return;
              setTs(parseTimeInput(ts, e.target.value));
              setError(null);
            }}
            onFocus={() => {
              if (!isEndLive) setActiveField(field);
            }}
            readOnly={isEndLive}
          />
        </div>
      </div>
    );
  };

  const showCompactLabel =
    isCustomActive || selection.preset === "1d" || selection.preset === "14d";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={compactTrigger ? "ghost" : "outline"}
          aria-label={t("usage.customRange", { defaultValue: "日历筛选" })}
          className={cn(
            "gap-1.5 text-xs font-medium",
            compactTrigger
              ? cn(
                  "h-[26px] rounded-[6px]",
                  showCompactLabel ? "px-2" : "w-7 justify-center px-0",
                  isCustomActive || open
                    ? "bg-elevated text-foreground shadow-sm ring-1 ring-border surface-specular hover:bg-elevated"
                    : "text-muted-foreground hover:bg-background/35 hover:text-foreground",
                )
              : cn(
                  "h-8 max-w-[200px] min-w-[108px] justify-start px-2.5",
                  isCustomActive &&
                    "border-primary/50 bg-primary/10 text-foreground",
                ),
          )}
          title={
            compactTrigger && !showCompactLabel
              ? t("usage.customRange", { defaultValue: "日历筛选" })
              : triggerLabel
          }
        >
          <CalendarDays
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              isCustomActive ? "text-primary" : "text-muted-foreground",
            )}
          />
          {(!compactTrigger || showCompactLabel) && (
            <span className="max-w-[120px] truncate tabular-nums">
              {triggerLabel}
            </span>
          )}
          {!compactTrigger && (
            <ChevronDown className="h-3 w-3 shrink-0 opacity-50" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="usage-range-popover filament-top w-[620px] max-w-[calc(100vw-2rem)] p-3.5"
        align="end"
      >
        {/* Preset shortcuts */}
        <div className="mb-3 flex flex-wrap gap-1.5 border-b border-border/75 pb-2.5">
          {PRESETS.map((preset) => {
            const active = selection.preset === preset;
            return (
              <Button
                key={preset}
                type="button"
                size="sm"
                variant={active ? "default" : "ghost"}
                className={cn(
                  "h-7 px-2.5 text-xs",
                  !active &&
                    "border border-border/70 bg-inset/60 text-muted-foreground hover:bg-elevated hover:text-foreground",
                )}
                onClick={() => {
                  onApply({ preset });
                  setOpen(false);
                }}
              >
                {getUsageRangePresetLabel(preset, t)}
              </Button>
            );
          })}
        </div>

        <div className="usage-range-layout flex flex-col gap-3.5">
          {/* Left: date fields */}
          <div className="usage-range-fields space-y-2.5">
            <p className="text-[11px] text-muted-foreground">
              {t("usage.customRangeHint", "支持日期与时间，最长 30 天")}
            </p>
            {renderField("start")}
            {renderField("end")}

            <label className="flex cursor-pointer select-none items-center gap-2 pt-0.5">
              <Checkbox
                checked={draftLiveEnd}
                onCheckedChange={(checked) => {
                  const live = checked === true;
                  setDraftLiveEnd(live);
                  if (live) {
                    setDraftEnd(Math.floor(Date.now() / 1000));
                    setActiveField("start");
                  }
                }}
              />
              <span className="text-xs text-muted-foreground">
                {t("usage.liveEndTime", "结束时间跟随当前时刻")}
              </span>
            </label>

            {error && <p className="text-xs text-destructive">{error}</p>}

            <div className="flex gap-2 pt-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 flex-1 text-xs"
                onClick={() => setOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8 flex-1 text-xs"
                onClick={handleApply}
              >
                {t("common.confirm")}
              </Button>
            </div>
          </div>

          {/* Right: calendar */}
          <div className="usage-range-calendar rounded-[10px] border border-border/75 bg-inset/80 p-3">
            {/* Month navigation */}
            <div className="mb-2 flex items-center justify-between">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() =>
                  setDisplayMonth(
                    new Date(
                      displayMonth.getFullYear(),
                      displayMonth.getMonth() - 1,
                      1,
                    ),
                  )
                }
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <button
                type="button"
                className="text-xs font-semibold tracking-wide text-foreground transition-colors hover:text-primary"
                onClick={goToToday}
                title={t("usage.presetToday", { defaultValue: "当天" })}
              >
                {displayMonth.toLocaleDateString(locale, {
                  year: "numeric",
                  month: "long",
                })}
              </button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() =>
                  setDisplayMonth(
                    new Date(
                      displayMonth.getFullYear(),
                      displayMonth.getMonth() + 1,
                      1,
                    ),
                  )
                }
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>

            {/* Weekday headers */}
            <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium text-muted-foreground/80">
              {weekdayLabels.map((label, i) => (
                <div key={i} className="py-0.5">
                  {label}
                </div>
              ))}
            </div>

            {/* Day grid */}
            <div className="grid grid-cols-7 gap-0.5">
              {calendarDays.map((day) => {
                const isCurrentMonth =
                  day.getMonth() === displayMonth.getMonth();
                const isToday = isSameDay(day, today);
                const isStart = isSameDay(day, startDay);
                const isEnd = isSameDay(day, endDay);
                const dayStart = startOfDay(day);
                const inRange =
                  dayStart >= startOfDay(startDay) &&
                  dayStart <= startOfDay(endDay);
                const isEndpoint = isStart || isEnd;

                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    aria-label={day.toLocaleDateString(locale)}
                    aria-current={isToday ? "date" : undefined}
                    aria-pressed={isEndpoint}
                    className={cn(
                      "relative h-7 rounded-[6px] font-mono text-xs tabular-nums transition-colors",
                      !isCurrentMonth && "text-muted-foreground/30",
                      isCurrentMonth &&
                        !inRange &&
                        "text-foreground/85 hover:bg-elevated",
                      inRange && !isEndpoint && "bg-primary/15 text-foreground",
                      isEndpoint &&
                        "bg-primary font-semibold text-primary-foreground shadow-sm",
                      isToday && !isEndpoint && "ring-1 ring-primary/50",
                    )}
                    onClick={() => handleDatePick(day)}
                  >
                    {day.getDate()}
                    {isToday && !isEndpoint && (
                      <span
                        className="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-primary"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
