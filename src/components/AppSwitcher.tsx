import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import type { VisibleApps } from "@/types";
import { ProviderIcon } from "@/components/ProviderIcon";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SPRING_RAIL } from "@/lib/motion";
import { Monitor, MoreHorizontal, Terminal } from "lucide-react";
import {
  CONFIG_APP_IDS,
  type ConfigAppId,
  type HomeAppId,
} from "@/config/appConfig";

const APP_BADGE_ICON: Partial<
  Record<HomeAppId, { icon: typeof Terminal; offsetY?: number }>
> = {
  claude: { icon: Terminal },
  "claude-desktop": { icon: Monitor, offsetY: 0.5 },
};

interface AppSwitcherProps {
  activeApp: HomeAppId;
  onSwitch: (app: HomeAppId) => void;
  visibleApps?: VisibleApps;
  apps?: readonly HomeAppId[];
  disabled?: boolean;
}

const STORAGE_KEY = "cc-switch-last-app";

const APP_ICON_NAME: Record<HomeAppId, string> = {
  claude: "claude",
  "claude-desktop": "claude",
  codex: "openai",
  agy: "antigravity",
  grokbuild: "grok",
  opencode: "opencode",
  openclaw: "openclaw",
  hermes: "hermes",
  pi: "pi",
  mcode: "minimax",
};

const APP_DISPLAY_NAME: Record<HomeAppId, string> = {
  claude: "Claude Code",
  "claude-desktop": "Claude Desktop",
  codex: "Codex",
  agy: "Antigravity CLI",
  grokbuild: "Grok Build",
  opencode: "OpenCode",
  openclaw: "OpenClaw",
  hermes: "Hermes",
  pi: "Pi",
  mcode: "MiniMax Code",
};

const APP_SHORT_NAME: Record<HomeAppId, string> = {
  claude: "Claude",
  "claude-desktop": "Desktop",
  codex: "Codex",
  agy: "Antigravity",
  grokbuild: "Grok",
  opencode: "OpenCode",
  openclaw: "OpenClaw",
  hermes: "Hermes",
  pi: "Pi",
  mcode: "MiniMax",
};

/** 应用图标 + 角标（Claude Code / Desktop 用角标区分终端与桌面） */
function AppGlyph({ app, isActive }: { app: HomeAppId; isActive: boolean }) {
  const badgeConfig = APP_BADGE_ICON[app];
  const BadgeIcon = badgeConfig?.icon;
  return (
    <span className="relative inline-flex shrink-0">
      <ProviderIcon
        icon={APP_ICON_NAME[app]}
        name={APP_DISPLAY_NAME[app]}
        size={16}
      />
      {BadgeIcon && (
        <span
          className={cn(
            "absolute -bottom-0.5 -right-0.5 flex h-[10px] w-[10px] items-center justify-center rounded-[3px] border",
            isActive
              ? "border-border bg-elevated text-foreground"
              : "border-background bg-inset text-muted-foreground group-hover:bg-elevated group-hover:text-foreground",
          )}
          aria-hidden="true"
        >
          <BadgeIcon
            className="h-[7px] w-[7px]"
            strokeWidth={2.5}
            style={
              badgeConfig?.offsetY
                ? { transform: `translateY(${badgeConfig.offsetY}px)` }
                : undefined
            }
          />
        </span>
      )}
    </span>
  );
}

export function AppSwitcher({
  activeApp,
  onSwitch,
  visibleApps,
  apps = CONFIG_APP_IDS as readonly ConfigAppId[],
  disabled = false,
}: AppSwitcherProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const handleSwitch = (app: HomeAppId) => {
    if (disabled || app === activeApp) return;
    localStorage.setItem(STORAGE_KEY, app);
    onSwitch(app);
  };

  const appsToShow = useMemo(
    () =>
      apps.filter((app) => {
        if (!visibleApps) return true;
        return visibleApps[app];
      }),
    [apps, visibleApps],
  );
  const appCount = appsToShow.length;

  const [visibleCount, setVisibleCount] = useState(appCount);

  useLayoutEffect(() => {
    setVisibleCount(appCount);
  }, [appCount]);

  // 使用不可见镜像行实测每个不等宽应用按钮的真实宽度，避免估算误差或反馈震荡
  useLayoutEffect(() => {
    const container = containerRef.current;
    const measureRow = measureRef.current;
    if (!container || !measureRow || appCount <= 1) return;

    const compute = () => {
      const available = container.clientWidth;
      if (available <= 0) return;

      const items = Array.from(
        measureRow.querySelectorAll<HTMLElement>("[data-measure-app]"),
      );
      const moreEl = measureRow.querySelector<HTMLElement>(
        "[data-measure-more]",
      );
      if (items.length === 0) return;

      const widths = items.map((el) => el.offsetWidth);
      // jsdom 或布局未完成时宽度为 0，保持全部可见
      if (widths.every((w) => w <= 0)) {
        setVisibleCount(appCount);
        return;
      }

      const gap = 4;
      const trackPadding = 8; // p-1 left + right
      const totalWidth =
        trackPadding +
        widths.reduce((sum, w) => sum + w, 0) +
        Math.max(0, widths.length - 1) * gap;

      if (totalWidth <= available) {
        setVisibleCount(appCount);
        return;
      }

      const moreWidth = (moreEl?.offsetWidth || 36) + gap;
      let used = trackPadding + moreWidth;
      let fit = 0;

      for (let i = 0; i < widths.length; i++) {
        const nextWidth = widths[i] + (i > 0 ? gap : 0);
        if (used + nextWidth > available) break;
        used += nextWidth;
        fit = i + 1;
      }

      setVisibleCount(Math.max(1, Math.min(appCount - 1, fit)));
    };

    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(container);
    return () => observer.disconnect();
  }, [appCount, appsToShow]);

  const visibleList = appsToShow.slice(0, Math.max(1, visibleCount));
  // 激活应用被收进溢出区时，顶替最后一个可见位，保证始终可见且高亮
  if (appsToShow.includes(activeApp) && !visibleList.includes(activeApp)) {
    visibleList[visibleList.length - 1] = activeApp;
  }
  const overflowList = appsToShow.filter((app) => !visibleList.includes(app));

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      {/* 隐藏测量行：与真实按钮使用一致字体与间距 */}
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible fixed -top-[9999px] left-0 inline-flex items-center gap-1 p-1"
      >
        {appsToShow.map((app) => (
          <span
            key={app}
            data-measure-app={app}
            className="inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-control px-2.5 text-xs font-medium"
          >
            <span className="h-4 w-4 shrink-0" />
            <span>{APP_SHORT_NAME[app]}</span>
          </span>
        ))}
        <span
          data-measure-more
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control"
        />
      </div>

      <div
        role="tablist"
        aria-label={t("nav.config", { defaultValue: "配置" })}
        className="inline-flex max-w-full items-center gap-1 rounded-[10px] border border-border/80 bg-inset p-1"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        {visibleList.map((app) => {
          const isActive = activeApp === app;
          return (
            <button
              key={app}
              type="button"
              role="tab"
              aria-selected={isActive}
              disabled={disabled}
              onClick={() => handleSwitch(app)}
              title={APP_DISPLAY_NAME[app]}
              aria-label={APP_DISPLAY_NAME[app]}
              className={cn(
                "group relative inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-control px-2.5 text-xs font-medium transition-colors duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60",
                isActive
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {isActive && (
                <motion.span
                  layoutId="config-app-active-pill"
                  transition={SPRING_RAIL}
                  className="absolute inset-0 rounded-control bg-elevated shadow-sm ring-1 ring-border surface-specular"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-2">
                <AppGlyph app={app} isActive={isActive} />
                <span>{APP_SHORT_NAME[app]}</span>
                {isActive && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_8px_rgba(var(--accent-rgb),0.65)]"
                    aria-hidden="true"
                  />
                )}
              </span>
            </button>
          );
        })}

        {overflowList.length > 0 && (
          <Popover open={moreOpen} onOpenChange={setMoreOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={disabled}
                title={t("appSwitcher.more")}
                aria-label={t("appSwitcher.more")}
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control transition-colors duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60",
                  moreOpen
                    ? "bg-elevated text-foreground shadow-sm ring-1 ring-border"
                    : "text-muted-foreground hover:bg-background/40 hover:text-foreground",
                )}
              >
                <MoreHorizontal size={16} className="shrink-0" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              side="bottom"
              align="start"
              sideOffset={6}
              className="z-[100] w-56 p-1"
            >
              {overflowList.map((app) => (
                <button
                  key={app}
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    handleSwitch(app);
                  }}
                  className="group flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <AppGlyph app={app} isActive={false} />
                  <span className="truncate">{APP_DISPLAY_NAME[app]}</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}
