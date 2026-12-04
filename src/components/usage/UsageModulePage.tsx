import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { UsageDashboard } from "@/components/usage/UsageDashboard";
import { useSettings, type SettingsFormState } from "@/hooks/useSettings";
import type { AppTypeFilter } from "@/types/usage";

interface UsageModulePageProps {
  initialApp?: AppTypeFilter;
}

export function UsageModulePage({ initialApp = "all" }: UsageModulePageProps) {
  const { t } = useTranslation();
  const { settings, updateSettings, autoSaveSettings } = useSettings();

  const handleAutoSave = useCallback(
    async (updates: Partial<SettingsFormState>): Promise<boolean> => {
      if (!settings) return false;
      const previousValues = Object.fromEntries(
        Object.keys(updates).map((key) => [
          key,
          settings[key as keyof SettingsFormState],
        ]),
      ) as Partial<SettingsFormState>;
      updateSettings(updates);
      try {
        await autoSaveSettings(updates);
        return true;
      } catch (error) {
        console.error("[UsageModulePage] Failed to autosave settings", error);
        updateSettings(previousValues);
        toast.error(
          t("settings.saveFailedGeneric", {
            defaultValue: "保存失败，请重试",
          }),
        );
        return false;
      }
    },
    [autoSaveSettings, settings, t, updateSettings],
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
      <div className="mx-auto max-w-[1320px]">
        <UsageDashboard
          initialApp={initialApp}
          visibleApps={settings?.visibleApps}
          refreshIntervalMs={settings?.usageDashboardRefreshIntervalMs}
          onRefreshIntervalChange={(usageDashboardRefreshIntervalMs) =>
            handleAutoSave({ usageDashboardRefreshIntervalMs })
          }
          sessionAutoSyncEnabled={settings?.sessionAutoSyncEnabled ?? true}
          onSessionAutoSyncEnabledChange={(sessionAutoSyncEnabled) =>
            handleAutoSave({ sessionAutoSyncEnabled })
          }
        />
      </div>
    </div>
  );
}
