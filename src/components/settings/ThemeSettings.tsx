import { Check, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import {
  ACCENT_THEMES,
  useTheme,
  type AccentTheme,
} from "@/components/theme-provider";

const ACCENT_LABEL_KEY: Record<AccentTheme, { key: string; fallback: string }> =
  {
    steel: { key: "settings.accentSteel", fallback: "冷钢蓝" },
    silver: { key: "settings.accentSilver", fallback: "极简纯银" },
    amber: { key: "settings.accentAmber", fallback: "香槟暖金" },
    coral: { key: "settings.accentCoral", fallback: "赤陶珊瑚" },
  };

export function ThemeSettings() {
  const { t } = useTranslation();
  const { theme, setTheme, accent, setAccent } = useTheme();

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <header className="space-y-1">
          <h3 className="text-sm font-medium">{t("settings.theme")}</h3>
          <p className="text-xs text-muted-foreground">
            {t("settings.themeHint")}
          </p>
        </header>
        <div className="inline-flex gap-1 rounded-[10px] border border-border bg-inset p-1">
          <ThemeButton
            active={theme === "light"}
            onClick={() => setTheme("light")}
            icon={Sun}
          >
            {t("settings.themeLight")}
          </ThemeButton>
          <ThemeButton
            active={theme === "dark"}
            onClick={() => setTheme("dark")}
            icon={Moon}
          >
            {t("settings.themeDark")}
          </ThemeButton>
          <ThemeButton
            active={theme === "system"}
            onClick={() => setTheme("system")}
            icon={Monitor}
          >
            {t("settings.themeSystem")}
          </ThemeButton>
        </div>
      </section>

      <section className="space-y-2">
        <header className="space-y-1">
          <h3 className="text-sm font-medium">
            {t("settings.accentColor", { defaultValue: "全局主色" })}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t("settings.accentColorHint", {
              defaultValue: "固定应用于全部模块与应用的统一强调色。",
            })}
          </p>
        </header>
        <div
          role="radiogroup"
          aria-label={t("settings.accentColor", { defaultValue: "全局主色" })}
          className="inline-flex flex-wrap gap-1.5 rounded-[10px] border border-border bg-inset p-1"
        >
          {ACCENT_THEMES.map((item) => {
            const isSelected = accent === item.id;
            const meta = ACCENT_LABEL_KEY[item.id];
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => setAccent(item.id)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-[8px] px-3 py-1.5 text-xs font-medium transition-all duration-150 active:scale-[0.98]",
                  isSelected
                    ? "bg-elevated text-foreground shadow-sm ring-1 ring-primary/45"
                    : "text-muted-foreground hover:bg-background/40 hover:text-foreground",
                )}
              >
                <span
                  className="relative flex h-3.5 w-3.5 items-center justify-center rounded-full ring-1 ring-white/20"
                  style={{ backgroundColor: item.darkHex }}
                  aria-hidden="true"
                >
                  {isSelected && (
                    <Check
                      className="h-2.5 w-2.5 text-[#09090B]"
                      strokeWidth={3}
                    />
                  )}
                </span>
                <span>{t(meta.key, { defaultValue: meta.fallback })}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

interface ThemeButtonProps {
  active: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}

function ThemeButton({
  active,
  onClick,
  icon: Icon,
  children,
}: ThemeButtonProps) {
  return (
    <Button
      type="button"
      onClick={onClick}
      size="sm"
      variant="ghost"
      className={cn(
        "min-w-[96px] gap-1.5 rounded-[8px]",
        active
          ? "bg-elevated text-foreground shadow-sm ring-1 ring-border hover:bg-elevated"
          : "text-muted-foreground hover:text-foreground hover:bg-background/40",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {children}
    </Button>
  );
}
