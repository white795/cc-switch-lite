import { Download, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { AppId } from "@/lib/api/types";

interface ProviderEmptyStateProps {
  appId: AppId;
  onCreate?: () => void;
  onImport?: () => void;
}

export function ProviderEmptyState({
  appId,
  onCreate,
  onImport,
}: ProviderEmptyStateProps) {
  const { t } = useTranslation();
  const isPi = appId === "pi";
  const showSnippetHint =
    appId === "claude" || appId === "codex" || appId === "gemini";

  return (
    <div className="surface-card flex flex-col items-center justify-center rounded-card p-10 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-card border border-border/80 bg-inset">
        <Users className="h-5 w-5 text-muted-foreground" />
      </div>
      <h3 className="text-[13px] font-semibold text-foreground">
        {isPi ? t("pi.empty.title") : t("provider.noProviders")}
      </h3>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
        {isPi
          ? t("pi.empty.description")
          : t("provider.noProvidersDescription")}
      </p>
      {showSnippetHint && (
        <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
          {t("provider.noProvidersDescriptionSnippet")}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        {onImport && (
          <Button size="sm" onClick={onImport}>
            <Download className="h-3.5 w-3.5" />
            {appId === "claude-desktop"
              ? t("provider.importFromClaude", {
                  defaultValue: "将 Claude Code 中已有的供应商导入",
                })
              : t("provider.importCurrent")}
          </Button>
        )}
        {onCreate && (
          <Button
            size="sm"
            variant={onImport ? "outline" : "default"}
            onClick={onCreate}
          >
            {t("provider.addProvider")}
          </Button>
        )}
      </div>
    </div>
  );
}
