import { useTranslation } from "react-i18next";
import type { CodexServiceTier } from "@/types/usage";

export function ServiceTierBadge({
  model,
  tier,
  multiplier,
}: {
  model: string;
  tier?: CodexServiceTier;
  multiplier?: string;
}) {
  const { t } = useTranslation();
  if (model === "codex-auto-review") return null;

  const mode =
    tier === "priority" ? "fast" : tier === "default" ? "standard" : "unknown";
  const fastMultiplier = Number(multiplier) > 1 ? multiplier : undefined;

  return (
    <span
      className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-sans ${
        mode === "fast"
          ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
          : "bg-muted text-muted-foreground"
      }`}
      title={
        mode === "fast"
          ? t(
              `usage.serviceTier.${fastMultiplier ? "fastHint" : "unverifiedHint"}`,
              { multiplier: fastMultiplier },
            )
          : t(
              `usage.serviceTier.${mode === "unknown" ? "unknownHint" : "hint"}`,
            )
      }
    >
      {t(`usage.serviceTier.${mode}`)}
      {mode === "fast" && (
        <span className="ml-1">×{fastMultiplier ?? "?"}</span>
      )}
    </span>
  );
}
