import { useTranslation } from "react-i18next";
import type { PerformanceSummary, RequestLog } from "@/types/usage";
import { formatOutputTokensPerSecond } from "./format";

function milliseconds(ms: number | null | undefined) {
  if (ms == null) return "—";
  return ms < 1000
    ? `${Math.round(ms)} ms`
    : `${Number((ms / 1000).toFixed(2))} s`;
}

export function RequestTime({ log }: { log: RequestLog }) {
  const { t } = useTranslation();
  const session = log.sessionTiming;
  const imported = log.dataSource && log.dataSource !== "proxy";
  const total = session
    ? session.elapsedMs
    : imported && log.latencyMs === 0
      ? null
      : log.latencyMs;
  const first = session ? session.firstTokenMs : log.firstTokenMs;
  const kind =
    session && (log.appType === "codex" || log.appType === "claude")
      ? log.appType
      : undefined;
  return (
    <span title={session ? t(`performance.hint.${log.appType}`) : undefined}>
      {kind === "codex" && `${t("performance.turn")} `}
      {kind === "claude" && total != null && "≈"}
      {milliseconds(total)}
      <span className="text-muted-foreground">
        {" "}
        / {kind === "claude" && first != null && "≈"}
        {milliseconds(first)}
      </span>
    </span>
  );
}

export function RequestSpeed({ log }: { log: RequestLog }) {
  const { t } = useTranslation();
  const speed = formatOutputTokensPerSecond(log);
  if (speed == null) return null;
  const app = log.sessionTiming && log.appType;
  const inclusive = app
    ? app === "pi" || app === "claude"
    : log.firstTokenMs == null && !(Number(log.durationMs) > 0);
  return (
    <span
      className="text-muted-foreground text-xs"
      title={app ? t(`performance.hint.${app}`) : undefined}
    >
      {" "}
      {app === "codex" && `${t("performance.text")} `}
      {(app === "claude" || app === "codex") && "≈"}
      {speed} tok/s{inclusive && ` (${t("performance.inclusive")})`}
    </span>
  );
}

export function SummaryValues({ value }: { value: PerformanceSummary }) {
  const { t } = useTranslation();
  const { app, medianFirstMs, firstSamples, tokensPerSecond, speedSamples } =
    value;
  const inclusive = app === "pi" || app === "claude";
  return (
    <span title={t(`performance.hint.${app}`)} className="tabular-nums">
      {app === "codex" && `${t("performance.turn")} `}
      {t(
        app === "claude" ? "performance.blockP50" : "performance.firstP50",
      )}{" "}
      {app === "claude" && medianFirstMs != null && "≈"}
      {milliseconds(medianFirstMs)} ({firstSamples}){" · "}
      {t(
        app === "codex"
          ? "performance.text"
          : inclusive
            ? "performance.inclusive"
            : "performance.generation",
      )}{" "}
      {tokensPerSecond == null
        ? "—"
        : `${app === "codex" || app === "claude" ? "≈" : ""}${Number(tokensPerSecond.toFixed(1))} tok/s`}{" "}
      ({speedSamples})
    </span>
  );
}
