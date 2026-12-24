import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Settings,
  ArrowLeft,
  Minus,
  Maximize2,
  Minimize2,
  X,
  Book,
  Brain,
  Wrench,
  History,
  BarChart2,
  Download,
  FolderArchive,
  Search,
  FolderOpen,
  KeyRound,
  Shield,
  Cpu,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Layers,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Provider, VisibleApps } from "@/types";
import type { EnvConflict } from "@/types/env";
import { useProvidersQuery, useSettingsQuery } from "@/lib/query";
import {
  piApi,
  providersApi,
  settingsApi,
  type AppId,
  type ProviderSwitchEvent,
} from "@/lib/api";
import { checkAllEnvConflicts, checkEnvConflicts } from "@/lib/api/env";
import { useProviderActions } from "@/hooks/useProviderActions";
import { openclawKeys, useOpenClawHealth } from "@/hooks/useOpenClaw";
import { hermesKeys, useOpenHermesWebUI } from "@/hooks/useHermes";
import { hermesApi } from "@/lib/api/hermes";
import { useUsageCacheBridge } from "@/hooks/useUsageCacheBridge";
import { useTauriEvent } from "@/hooks/useTauriEvent";
import { useLastValidValue } from "@/hooks/useLastValidValue";
import { useScanUnmanagedSkills } from "@/hooks/useSkills";
import {
  extractErrorMessage,
  translatePiProviderMutationError,
} from "@/utils/errorUtils";
import { isTextEditableTarget } from "@/utils/domUtils";
import { deepClone } from "@/utils/deepClone";
import { cn } from "@/lib/utils";
import { SPRING_RAIL, VIEW_TRANSITION } from "@/lib/motion";
import {
  isWindows,
  isLinux,
  DRAG_REGION_ATTR,
  DRAG_REGION_STYLE,
} from "@/lib/platform";
import { AppSwitcher } from "@/components/AppSwitcher";
import { ProviderList } from "@/components/providers/ProviderList";
import { ProviderIcon } from "@/components/ProviderIcon";
import { AddProviderDialog } from "@/components/providers/AddProviderDialog";
import { EditProviderDialog } from "@/components/providers/EditProviderDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { EnvWarningBanner } from "@/components/env/EnvWarningBanner";
import UsageScriptModal from "@/components/UsageScriptModal";
import UnifiedMcpPanel from "@/components/mcp/UnifiedMcpPanel";
import PromptPanel, {
  type PromptPanelHandle,
  type PromptPrimaryAction,
} from "@/components/prompts/PromptPanel";
import {
  SkillsPage,
  getSkillsPageHeaderActions,
  type SkillsPageSource,
} from "@/components/skills/SkillsPage";
import UnifiedSkillsPanel, {
  type SkillsCheckUpdatesState,
} from "@/components/skills/UnifiedSkillsPanel";
import { DeepLinkImportDialog } from "@/components/DeepLinkImportDialog";
import { FirstRunNoticeDialog } from "@/components/FirstRunNoticeDialog";
import { AgentsPanel } from "@/components/agents/AgentsPanel";
import { UniversalProviderPanel } from "@/components/universal";
import { McpIcon } from "@/components/BrandIcons";
import { Button } from "@/components/ui/button";
import {
  useDisableCurrentOmo,
  useDisableCurrentOmoSlim,
} from "@/lib/query/omo";
import { invalidatePiProviderCaches, usePiCurrentState } from "@/lib/query/pi";
import WorkspaceFilesPanel from "@/components/workspace/WorkspaceFilesPanel";
import EnvPanel from "@/components/openclaw/EnvPanel";
import ToolsPanel from "@/components/openclaw/ToolsPanel";
import AgentsDefaultsPanel from "@/components/openclaw/AgentsDefaultsPanel";
import OpenClawHealthBanner from "@/components/openclaw/OpenClawHealthBanner";
import HermesMemoryPanel from "@/components/hermes/HermesMemoryPanel";
import {
  CONFIG_APP_IDS,
  DEFAULT_VISIBLE_APPS,
  type ConfigAppId,
  type HomeAppId,
} from "@/config/appConfig";

const UsageModulePage = lazy(() =>
  import("@/components/usage/UsageModulePage").then(({ UsageModulePage }) => ({
    default: UsageModulePage,
  })),
);
const SessionManagerPage = lazy(() =>
  import("@/components/sessions/SessionManagerPage").then(
    ({ SessionManagerPage }) => ({
      default: SessionManagerPage,
    }),
  ),
);

type View =
  | "providers"
  | "usage"
  | "sessions"
  | "settings"
  | "prompts"
  | "skills"
  | "skillsDiscovery"
  | "mcp"
  | "agents"
  | "universal"
  | "workspace"
  | "openclawEnv"
  | "openclawTools"
  | "openclawAgents"
  | "hermesMemory";

type PrimaryModule = "config" | "usage" | "sessions";

type ConfigSubTabView =
  | "providers"
  | "mcp"
  | "skills"
  | "prompts"
  | "workspace"
  | "openclawEnv"
  | "openclawTools"
  | "openclawAgents"
  | "hermesMemory";

interface ConfigSubTabItem {
  id: ConfigSubTabView;
  label: string;
  icon: React.ReactNode;
}

interface SyncStatusUpdatedPayload {
  source?: string;
  status?: string;
  error?: string;
}

const DEFAULT_DRAG_BAR_HEIGHT = isWindows() || isLinux() ? 0 : 28; // px
const HEADER_HEIGHT = 48; // px

const STORAGE_KEY = "cc-switch-last-app";
const getInitialApp = (): ConfigAppId => {
  const saved = localStorage.getItem(STORAGE_KEY) as ConfigAppId | null;
  if (saved && CONFIG_APP_IDS.includes(saved)) {
    return saved;
  }
  return "claude";
};

const VIEW_STORAGE_KEY = "cc-switch-last-view";
const VALID_VIEWS: View[] = [
  "providers",
  "usage",
  "sessions",
  "settings",
  "prompts",
  "skills",
  "skillsDiscovery",
  "mcp",
  "agents",
  "universal",
  "workspace",
  "openclawEnv",
  "openclawTools",
  "openclawAgents",
  "hermesMemory",
];

const getInitialView = (): View => {
  const saved = localStorage.getItem(VIEW_STORAGE_KEY) as View | null;
  if (saved && VALID_VIEWS.includes(saved)) {
    return saved;
  }
  return "providers";
};

const isConfigView = (view: View): boolean =>
  view !== "usage" && view !== "sessions" && view !== "settings";

function App() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();

  const [activeApp, setActiveApp] = useState<ConfigAppId>(getInitialApp);
  const sharedFeatureApp: AppId =
    activeApp === "claude-desktop" ? "claude" : activeApp;
  const [currentView, setCurrentView] = useState<View>(getInitialView);
  const [lastConfigView, setLastConfigView] = useState<View>(() => {
    const initial = getInitialView();
    return isConfigView(initial) ? initial : "providers";
  });
  const [viewBeforeSettings, setViewBeforeSettings] =
    useState<View>("providers");

  const activePrimaryModule: PrimaryModule | null =
    currentView === "settings"
      ? null
      : currentView === "usage"
        ? "usage"
        : currentView === "sessions"
          ? "sessions"
          : "config";
  const isInConfigModule = activePrimaryModule === "config";
  const isProviderHome = currentView === "providers";

  const [skillsDiscoverySource, setSkillsDiscoverySource] =
    useState<SkillsPageSource>("repos");
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [mcpManagementBusy, setMcpManagementBusy] = useState(false);
  const [skillsManagementBusy, setSkillsManagementBusy] = useState(false);
  const [skillsNavigationBusy, setSkillsNavigationBusy] = useState(false);
  const [promptManagementBusy, setPromptManagementBusy] = useState(false);
  const [promptNavigationBusy, setPromptNavigationBusy] = useState(false);
  const [skillsCheckUpdatesState, setSkillsCheckUpdatesState] =
    useState<SkillsCheckUpdatesState>({
      isChecking: false,
      hasSkills: false,
    });

  useEffect(() => {
    localStorage.setItem(VIEW_STORAGE_KEY, currentView);
    if (isConfigView(currentView)) {
      setLastConfigView(currentView);
    }
  }, [currentView]);

  const { data: settingsData } = useSettingsQuery();
  const isWindowsPlatform = isWindows();
  const useAppWindowControls =
    isLinux() && (settingsData?.useAppWindowControls ?? false);
  const dragBarHeight = useAppWindowControls ? 32 : DEFAULT_DRAG_BAR_HEIGHT;
  const contentTopOffset = dragBarHeight + HEADER_HEIGHT;

  const headerRef = useRef<HTMLElement | null>(null);
  const navItemRefs = useRef<Record<PrimaryModule, HTMLButtonElement | null>>({
    config: null,
    usage: null,
    sessions: null,
  });
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const [headerFilament, setHeaderFilament] = useState<{
    x: number;
    animate: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    const updateHeaderFilament = (animate: boolean) => {
      const headerEl = headerRef.current;
      const targetEl = activePrimaryModule
        ? navItemRefs.current[activePrimaryModule]
        : currentView === "settings"
          ? settingsButtonRef.current
          : null;
      if (!headerEl || !targetEl) return;

      const headerRect = headerEl.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      if (headerRect.width <= 0 || targetRect.width <= 0) return;

      const centerX = targetRect.left - headerRect.left + targetRect.width / 2;
      setHeaderFilament((prev) => {
        if (prev && Math.abs(prev.x - centerX) < 0.5) {
          return prev;
        }
        return { x: centerX, animate: Boolean(prev) && animate };
      });
    };

    updateHeaderFilament(true);

    const headerEl = headerRef.current;
    if (!headerEl || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      updateHeaderFilament(false);
    });
    observer.observe(headerEl);
    return () => observer.disconnect();
  }, [activePrimaryModule, currentView, i18n.language]);
  const visibleApps = useMemo<VisibleApps>(
    () => ({
      ...DEFAULT_VISIBLE_APPS,
      ...settingsData?.visibleApps,
    }),
    [settingsData?.visibleApps],
  );

  const selectConfigApp = (app: HomeAppId) => {
    setActiveApp(app);
  };

  useEffect(() => {
    if (!visibleApps[activeApp]) {
      const nextApp =
        CONFIG_APP_IDS.find((app) => visibleApps[app]) ?? "claude";
      setActiveApp(nextApp);
    }
  }, [visibleApps, activeApp]);

  // 切换应用时自动校验当前配置子页是否受该应用支持，不支持则回落到供应商页
  useEffect(() => {
    if (!isConfigView(currentView)) return;

    const isOpenClawOnlyView =
      currentView === "workspace" ||
      currentView === "openclawEnv" ||
      currentView === "openclawTools" ||
      currentView === "openclawAgents";
    if (isOpenClawOnlyView && activeApp !== "openclaw") {
      setCurrentView("providers");
      return;
    }

    if (currentView === "hermesMemory" && activeApp !== "hermes") {
      setCurrentView("providers");
      return;
    }

    if (
      currentView === "mcp" &&
      (sharedFeatureApp === "pi" || activeApp === "openclaw")
    ) {
      setCurrentView("providers");
      return;
    }

    if (
      (currentView === "skills" || currentView === "skillsDiscovery") &&
      sharedFeatureApp === "openclaw"
    ) {
      setCurrentView("providers");
      return;
    }

    if (
      currentView === "prompts" &&
      (activeApp === "openclaw" || activeApp === "hermes")
    ) {
      setCurrentView("providers");
    }
  }, [activeApp, sharedFeatureApp, currentView]);

  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [usageProvider, setUsageProvider] = useState<Provider | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    provider: Provider;
    action: "remove" | "delete";
  } | null>(null);
  const [envConflicts, setEnvConflicts] = useState<EnvConflict[]>([]);
  const [showEnvBanner, setShowEnvBanner] = useState(false);

  const effectiveEditingProvider = useLastValidValue(editingProvider);
  const effectiveUsageProvider = useLastValidValue(usageProvider);
  const mainScrollRef = useRef<HTMLElement>(null);
  const providerScrollContainerRef = useRef<HTMLDivElement>(null);

  useUsageCacheBridge();

  useLayoutEffect(() => {
    if (!isProviderHome) return;

    for (const container of [
      mainScrollRef.current,
      providerScrollContainerRef.current,
    ]) {
      if (container) {
        container.scrollTop = 0;
        container.scrollLeft = 0;
      }
    }
  }, [activeApp, isProviderHome]);

  const promptPanelRef = useRef<PromptPanelHandle>(null);
  const [promptPrimaryAction, setPromptPrimaryAction] =
    useState<PromptPrimaryAction>("prompt");
  const mcpPanelRef = useRef<any>(null);
  const skillsPageRef = useRef<any>(null);
  const unifiedSkillsPanelRef = useRef<any>(null);
  // 订阅未管理 Skill 的共享缓存（实际扫描由 UnifiedSkillsPanel 进入页面时触发）。
  // 这里 enabled 默认 false，仅用于「导入」按钮的圆点提示，不主动发起扫描。
  const { data: unmanagedSkills } = useScanUnmanagedSkills();
  const hasUnmanagedSkills = (unmanagedSkills?.length ?? 0) > 0;

  const { data, isLoading, refetch } = useProvidersQuery(activeApp);
  const { data: piCurrentState } = usePiCurrentState(activeApp === "pi");
  const providers = useMemo(() => data?.providers ?? {}, [data]);
  const currentProviderId = data?.currentProviderId ?? "";
  const isOpenClawView =
    activeApp === "openclaw" &&
    (isProviderHome ||
      currentView === "workspace" ||
      currentView === "openclawEnv" ||
      currentView === "openclawTools" ||
      currentView === "openclawAgents");
  const { data: openclawHealthWarnings = [] } =
    useOpenClawHealth(isOpenClawView);
  const hasSkillsSupport = sharedFeatureApp !== "openclaw";
  const hasMcpSupport = sharedFeatureApp !== "pi" && activeApp !== "openclaw";

  const configSubTabs = useMemo<ConfigSubTabItem[]>(() => {
    const providerTab: ConfigSubTabItem = {
      id: "providers",
      label: t("nav.providers", { defaultValue: "供应商" }),
      icon: <Layers className="h-3.5 w-3.5" />,
    };

    if (activeApp === "openclaw") {
      return [
        providerTab,
        {
          id: "workspace",
          label: t("nav.workspace", { defaultValue: "工作区" }),
          icon: <FolderOpen className="h-3.5 w-3.5" />,
        },
        {
          id: "openclawEnv",
          label: t("nav.env", { defaultValue: "环境变量" }),
          icon: <KeyRound className="h-3.5 w-3.5" />,
        },
        {
          id: "openclawTools",
          label: t("nav.tools", { defaultValue: "工具权限" }),
          icon: <Shield className="h-3.5 w-3.5" />,
        },
        {
          id: "openclawAgents",
          label: t("nav.agents", { defaultValue: "默认代理" }),
          icon: <Cpu className="h-3.5 w-3.5" />,
        },
      ];
    }

    if (activeApp === "hermes") {
      return [
        providerTab,
        {
          id: "mcp",
          label: t("nav.mcp", { defaultValue: "MCP" }),
          icon: <McpIcon size={14} />,
        },
        {
          id: "skills",
          label: t("nav.skills", { defaultValue: "Skills" }),
          icon: <Wrench className="h-3.5 w-3.5" />,
        },
        {
          id: "hermesMemory",
          label: t("nav.memory", { defaultValue: "记忆" }),
          icon: <Brain className="h-3.5 w-3.5" />,
        },
      ];
    }

    const tabs: ConfigSubTabItem[] = [providerTab];
    if (hasMcpSupport) {
      tabs.push({
        id: "mcp",
        label: t("nav.mcp", { defaultValue: "MCP" }),
        icon: <McpIcon size={14} />,
      });
    }
    if (hasSkillsSupport) {
      tabs.push({
        id: "skills",
        label: t("nav.skills", { defaultValue: "Skills" }),
        icon: <Wrench className="h-3.5 w-3.5" />,
      });
    }
    tabs.push({
      id: "prompts",
      label: t("nav.prompts", { defaultValue: "提示词" }),
      icon: <Book className="h-3.5 w-3.5" />,
    });
    return tabs;
  }, [activeApp, hasMcpSupport, hasSkillsSupport, t]);

  const {
    addProvider,
    updateProvider,
    switchProvider,
    deleteProvider,
    saveUsageScript,
    setAsDefaultModel,
  } = useProviderActions(activeApp);
  const handleEnablePiProvider = async (provider: Provider) => {
    try {
      await providersApi.switch(provider.id, "pi");
      await invalidatePiProviderCaches(queryClient);
      await providersApi.updateTrayMenu().catch((error) => {
        console.error(
          "Failed to update tray menu after enabling Pi provider",
          error,
        );
      });
      toast.success(
        t("pi.provider.enabled", {
          defaultValue: "已在 Pi 中启用",
        }),
        { closeButton: true },
      );
    } catch (error) {
      const detail = extractErrorMessage(error);
      toast.error(
        t("pi.provider.enableFailed", {
          defaultValue: "无法在 Pi 中启用此供应商",
        }),
        {
          description:
            translatePiProviderMutationError(detail, t) || detail || undefined,
          closeButton: true,
        },
      );
    }
  };

  const disableOmoMutation = useDisableCurrentOmo();
  const handleDisableOmo = () => {
    disableOmoMutation.mutate(undefined, {
      onSuccess: () => {
        toast.success(t("omo.disabled", { defaultValue: "OMO 已停用" }));
      },
      onError: (error: Error) => {
        toast.error(
          t("omo.disableFailed", {
            defaultValue: "停用 OMO 失败: {{error}}",
            error: extractErrorMessage(error),
          }),
        );
      },
    });
  };

  const disableOmoSlimMutation = useDisableCurrentOmoSlim();
  const handleDisableOmoSlim = () => {
    disableOmoSlimMutation.mutate(undefined, {
      onSuccess: () => {
        toast.success(t("omo.disabled", { defaultValue: "OMO 已停用" }));
      },
      onError: (error: Error) => {
        toast.error(
          t("omo.disableFailed", {
            defaultValue: "停用 OMO 失败: {{error}}",
            error: extractErrorMessage(error),
          }),
        );
      },
    });
  };

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let active = true;

    const setupListener = async () => {
      try {
        const off = await providersApi.onSwitched(
          async (event: ProviderSwitchEvent) => {
            if (event.appType === activeApp) {
              await refetch();
            }
            if (event.appType === "pi") {
              await invalidatePiProviderCaches(queryClient);
            }
          },
        );
        if (!active) {
          off();
          return;
        }
        unsubscribe = off;
      } catch (error) {
        console.error("[App] Failed to subscribe provider switch event", error);
      }
    };

    void setupListener();
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [activeApp, queryClient, refetch]);

  useTauriEvent("universal-provider-synced", async () => {
    await queryClient.invalidateQueries({ queryKey: ["providers"] });
    try {
      await providersApi.updateTrayMenu();
    } catch (error) {
      console.error("[App] Failed to update tray menu", error);
    }
  });

  useTauriEvent<SyncStatusUpdatedPayload | null | undefined>(
    "webdav-sync-status-updated",
    async (payload) => {
      const statusPayload = payload ?? {};
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      if (statusPayload.source !== "auto" || statusPayload.status !== "error") {
        return;
      }
      toast.error(
        t("settings.webdavSync.autoSyncFailedToast", {
          error: statusPayload.error || t("common.unknown"),
        }),
      );
    },
  );

  useTauriEvent<SyncStatusUpdatedPayload | null | undefined>(
    "s3-sync-status-updated",
    async (payload) => {
      const statusPayload = payload ?? {};
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      if (statusPayload.source !== "auto" || statusPayload.status !== "error") {
        return;
      }
      toast.error(
        t("settings.s3Sync.autoSyncFailedToast", {
          error: statusPayload.error || t("common.unknown"),
        }),
      );
    },
  );

  useEffect(() => {
    let active = true;
    let unlistenResize: (() => void) | undefined;

    const setupWindowStateSync = async () => {
      try {
        const currentWindow = getCurrentWindow();
        const syncWindowMaximizedState = async () => {
          const maximized = await currentWindow.isMaximized();
          if (active) {
            setIsWindowMaximized(maximized);
          }
        };

        await syncWindowMaximizedState();
        unlistenResize = await currentWindow.onResized(() => {
          void syncWindowMaximizedState();
        });
      } catch (error) {
        console.error("[App] Failed to sync window maximized state", error);
      }
    };

    void setupWindowStateSync();
    return () => {
      active = false;
      unlistenResize?.();
    };
  }, []);

  useEffect(() => {
    // 仅 Linux 支持在设置中动态切换系统装饰；Windows 在 Rust 侧固定无边框，macOS 走 Overlay 标题栏
    if (!isLinux() || !settingsData) return;

    const syncWindowDecorations = async () => {
      try {
        await getCurrentWindow().setDecorations(!useAppWindowControls);
      } catch (error) {
        console.error("[App] Failed to update window decorations", error);
      }
    };

    void syncWindowDecorations();
  }, [useAppWindowControls, settingsData]);

  useEffect(() => {
    const checkEnvOnStartup = async () => {
      try {
        const allConflicts = await checkAllEnvConflicts();
        const flatConflicts = Object.values(allConflicts).flat();

        if (flatConflicts.length > 0) {
          setEnvConflicts(flatConflicts);
          const dismissed = sessionStorage.getItem("env_banner_dismissed");
          if (!dismissed) {
            setShowEnvBanner(true);
          }
        }
      } catch (error) {
        console.error(
          "[App] Failed to check environment conflicts on startup:",
          error,
        );
      }
    };

    checkEnvOnStartup();
  }, []);

  useEffect(() => {
    const checkMigration = async () => {
      try {
        const migrated = await invoke<boolean>("get_migration_result");
        if (migrated) {
          toast.success(
            t("migration.success", { defaultValue: "配置迁移成功" }),
            { closeButton: true },
          );
        }
      } catch (error) {
        console.error("[App] Failed to check migration result:", error);
      }
    };

    checkMigration();
  }, [t]);

  useEffect(() => {
    const checkSkillsMigration = async () => {
      try {
        const result = await invoke<{ count: number; error?: string } | null>(
          "get_skills_migration_result",
        );
        if (result?.error) {
          toast.error(t("migration.skillsFailed"), {
            description: t("migration.skillsFailedDescription"),
            closeButton: true,
          });
          console.error("[App] Skills SSOT migration failed:", result.error);
          return;
        }
        if (result && result.count > 0) {
          toast.success(t("migration.skillsSuccess", { count: result.count }), {
            closeButton: true,
          });
          await queryClient.invalidateQueries({ queryKey: ["skills"] });
        }
      } catch (error) {
        console.error("[App] Failed to check skills migration result:", error);
      }
    };

    checkSkillsMigration();
  }, [t, queryClient]);

  useEffect(() => {
    const checkEnvOnSwitch = async () => {
      try {
        if (activeApp === "mcode" || activeApp === "agy") return;
        const conflicts = await checkEnvConflicts(activeApp);

        if (conflicts.length > 0) {
          setEnvConflicts((prev) => {
            const existingKeys = new Set(
              prev.map((c) => `${c.varName}:${c.sourcePath}`),
            );
            const newConflicts = conflicts.filter(
              (c) => !existingKeys.has(`${c.varName}:${c.sourcePath}`),
            );
            return [...prev, ...newConflicts];
          });
          const dismissed = sessionStorage.getItem("env_banner_dismissed");
          if (!dismissed) {
            setShowEnvBanner(true);
          }
        }
      } catch (error) {
        console.error(
          "[App] Failed to check environment conflicts on app switch:",
          error,
        );
      }
    };

    checkEnvOnSwitch();
  }, [activeApp]);

  const currentViewRef = useRef(currentView);
  const viewBeforeSettingsRef = useRef(viewBeforeSettings);
  const managementBusy =
    mcpManagementBusy || skillsNavigationBusy || promptNavigationBusy;
  const managementBusyRef = useRef(false);
  managementBusyRef.current = managementBusy;

  useEffect(() => {
    currentViewRef.current = currentView;
  }, [currentView]);

  useEffect(() => {
    viewBeforeSettingsRef.current = viewBeforeSettings;
  }, [viewBeforeSettings]);

  const toggleSettingsView = () => {
    if (managementBusyRef.current) return;
    if (currentViewRef.current === "settings") {
      setCurrentView(viewBeforeSettingsRef.current || "providers");
      return;
    }
    setViewBeforeSettings(currentViewRef.current);
    setCurrentView("settings");
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "," && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        if (managementBusyRef.current) return;
        if (currentViewRef.current === "settings") {
          setCurrentView(viewBeforeSettingsRef.current || "providers");
        } else {
          setViewBeforeSettings(currentViewRef.current);
          setCurrentView("settings");
        }
        return;
      }

      if (event.key !== "Escape" || event.defaultPrevented) return;

      if (document.body.style.overflow === "hidden") return;

      const view = currentViewRef.current;
      if (managementBusyRef.current) return;
      if (isTextEditableTarget(event.target)) return;

      if (view === "settings") {
        event.preventDefault();
        setCurrentView(viewBeforeSettingsRef.current || "providers");
        return;
      }

      if (view === "skillsDiscovery") {
        event.preventDefault();
        setCurrentView("skills");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const [launchDashboardOpen, setLaunchDashboardOpen] = useState(false);
  const openHermesWebUI = useOpenHermesWebUI(() =>
    setLaunchDashboardOpen(true),
  );

  const handleOpenWebsite = async (url: string) => {
    try {
      await settingsApi.openExternal(url);
    } catch (error) {
      const detail =
        extractErrorMessage(error) ||
        t("notifications.openLinkFailed", {
          defaultValue: "链接打开失败",
        });
      toast.error(detail);
    }
  };

  const handleEditProvider = async ({
    provider,
    originalId,
  }: {
    provider: Provider;
    originalId?: string;
  }) => {
    await updateProvider(provider, originalId);
    setEditingProvider(null);
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    const { provider, action } = confirmAction;

    if (action === "remove") {
      // Remove from live config only (for additive mode apps like OpenCode/OpenClaw)
      // Does NOT delete from database - provider remains in the list
      try {
        await providersApi.removeFromLiveConfig(provider.id, activeApp);
      } catch (error) {
        const detail = extractErrorMessage(error);
        const description =
          activeApp === "pi"
            ? translatePiProviderMutationError(detail, t) || detail
            : detail;
        if (activeApp === "pi") {
          void invalidatePiProviderCaches(queryClient).catch(() => undefined);
        }
        toast.error(t("notifications.removeFromConfigFailed"), {
          description: description || t("common.unknown"),
          closeButton: true,
        });
        return;
      }
      if (activeApp === "pi") {
        await invalidatePiProviderCaches(queryClient);
      }
      // Invalidate queries to refresh the isInConfig state
      if (activeApp === "opencode") {
        await queryClient.invalidateQueries({
          queryKey: ["opencodeLiveProviderIds"],
        });
      } else if (activeApp === "openclaw") {
        await queryClient.invalidateQueries({
          queryKey: openclawKeys.liveProviderIds,
        });
        await queryClient.invalidateQueries({
          queryKey: openclawKeys.health,
        });
      } else if (activeApp === "hermes") {
        await queryClient.invalidateQueries({
          queryKey: hermesKeys.liveProviderIds,
        });
      } else if (activeApp === "mcode") {
        await queryClient.invalidateQueries({
          queryKey: ["providers", "mcode"],
        });
      }
      toast.success(
        activeApp === "pi"
          ? t("pi.provider.removed", {
              defaultValue: "已从 Pi 移除",
            })
          : t("notifications.removeFromConfigSuccess", {
              defaultValue: "已从配置移除",
            }),
        { closeButton: true },
      );
    } else {
      await deleteProvider(provider.id);
    }
    setConfirmAction(null);
  };

  const generateUniqueProviderCopyKey = (
    originalKey: string,
    existingKeys: string[],
  ): string => {
    const baseKey = `${originalKey}-copy`;

    if (!existingKeys.includes(baseKey)) {
      return baseKey;
    }

    let counter = 2;
    while (existingKeys.includes(`${baseKey}-${counter}`)) {
      counter++;
    }
    return `${baseKey}-${counter}`;
  };

  const handleDuplicateProvider = async (provider: Provider) => {
    const newSortIndex =
      provider.sortIndex !== undefined ? provider.sortIndex + 1 : undefined;

    const duplicatedProvider: Omit<Provider, "id" | "createdAt"> & {
      providerKey?: string;
      addToLive?: boolean;
    } = {
      name: `${provider.name} copy`,
      settingsConfig: deepClone(provider.settingsConfig),
      websiteUrl: provider.websiteUrl,
      category: provider.category,
      sortIndex: newSortIndex,
      meta: provider.meta ? deepClone(provider.meta) : undefined,
      icon: provider.icon,
      iconColor: provider.iconColor,
    };

    if (
      activeApp === "opencode" ||
      activeApp === "openclaw" ||
      activeApp === "hermes" ||
      activeApp === "pi"
    ) {
      let liveProviderIds: string[] = [];
      try {
        liveProviderIds =
          activeApp === "opencode"
            ? await queryClient.ensureQueryData({
                queryKey: ["opencodeLiveProviderIds"],
                queryFn: () => providersApi.getOpenCodeLiveProviderIds(),
              })
            : activeApp === "openclaw"
              ? await queryClient.ensureQueryData({
                  queryKey: openclawKeys.liveProviderIds,
                  queryFn: () => providersApi.getOpenClawLiveProviderIds(),
                })
              : activeApp === "hermes"
                ? await queryClient.ensureQueryData({
                    queryKey: hermesKeys.liveProviderIds,
                    queryFn: () => providersApi.getHermesLiveProviderIds(),
                  })
                : (
                    await queryClient.ensureQueryData({
                      queryKey: ["pi", "currentState"],
                      queryFn: () => piApi.getCurrentState(),
                    })
                  ).enabledProviderIds;
      } catch (error) {
        console.error(
          "[App] Failed to load live provider IDs for duplication",
          error,
        );
        const errorMessage = extractErrorMessage(error);
        toast.error(
          t("provider.duplicateLiveIdsLoadFailed", {
            defaultValue: "读取配置中的供应商标识失败，请先修复配置后再试",
          }) + (errorMessage ? `: ${errorMessage}` : ""),
        );
        return;
      }
      const existingKeys = Array.from(
        new Set([...Object.keys(providers), ...liveProviderIds]),
      );
      duplicatedProvider.providerKey = generateUniqueProviderCopyKey(
        provider.id,
        existingKeys,
      );
      duplicatedProvider.addToLive = false;
    }

    if (provider.sortIndex !== undefined) {
      const updates = Object.values(providers)
        .filter(
          (p) =>
            p.sortIndex !== undefined &&
            p.sortIndex >= newSortIndex! &&
            p.id !== provider.id,
        )
        .map((p) => ({
          id: p.id,
          sortIndex: p.sortIndex! + 1,
        }));

      if (updates.length > 0) {
        try {
          await providersApi.updateSortOrder(updates, activeApp);
        } catch (error) {
          console.error("[App] Failed to update sort order", error);
          toast.error(
            t("provider.sortUpdateFailed", {
              defaultValue: "排序更新失败",
            }),
          );
          return;
        }
      }
    }

    await addProvider(duplicatedProvider);
  };

  const confirmActionMessage = useMemo(() => {
    if (!confirmAction) return "";

    const message =
      confirmAction.action === "remove"
        ? t("confirm.removeProviderMessage", {
            name: confirmAction.provider.name,
          })
        : t("confirm.deleteProviderMessage", {
            name: confirmAction.provider.name,
          });
    const isPiGlobalDefault =
      activeApp === "pi" &&
      piCurrentState?.defaultProviderId === confirmAction.provider.id;

    return isPiGlobalDefault
      ? `${message}\n\n${t("confirm.piDefaultProviderWarning")}`
      : message;
  }, [activeApp, confirmAction, piCurrentState?.defaultProviderId, t]);

  const handleOpenTerminal = async (provider: Provider) => {
    try {
      const selectedDir = await settingsApi.pickDirectory();
      if (!selectedDir) {
        return;
      }

      await providersApi.openTerminal(provider.id, activeApp, {
        cwd: selectedDir,
      });
      toast.success(
        t("provider.terminalOpened", {
          defaultValue: "终端已打开",
        }),
      );
    } catch (error) {
      console.error("[App] Failed to open terminal", error);
      const errorMessage = extractErrorMessage(error);
      toast.error(
        t("provider.terminalOpenFailed", {
          defaultValue: "打开终端失败",
        }) + (errorMessage ? `: ${errorMessage}` : ""),
      );
    }
  };

  const handleImportSuccess = async () => {
    try {
      await queryClient.invalidateQueries({
        queryKey: ["providers"],
        refetchType: "all",
      });
      await queryClient.refetchQueries({
        queryKey: ["providers"],
        type: "all",
      });
    } catch (error) {
      console.error("[App] Failed to refresh providers after import", error);
      await refetch();
    }
    try {
      await providersApi.updateTrayMenu();
    } catch (error) {
      console.error("[App] Failed to refresh tray menu", error);
    }
  };

  const notifyWindowControlError = (error: unknown) => {
    toast.error(
      t("notifications.windowControlFailed", {
        defaultValue: "窗口控制失败：{{error}}",
        error: extractErrorMessage(error),
      }),
    );
  };

  const handleWindowMinimize = async () => {
    try {
      await getCurrentWindow().minimize();
    } catch (error) {
      console.error("[App] Failed to minimize window", error);
      notifyWindowControlError(error);
    }
  };

  const handleWindowToggleMaximize = async () => {
    try {
      const currentWindow = getCurrentWindow();
      await currentWindow.toggleMaximize();
      setIsWindowMaximized(await currentWindow.isMaximized());
    } catch (error) {
      console.error("[App] Failed to toggle maximize", error);
      notifyWindowControlError(error);
    }
  };

  const handleWindowClose = async () => {
    try {
      await getCurrentWindow().close();
    } catch (error) {
      console.error("[App] Failed to close window", error);
      notifyWindowControlError(error);
    }
  };

  const handleOpenSkillsDiscovery = () => {
    setSkillsDiscoverySource("repos");
    setCurrentView("skillsDiscovery");
  };

  const handleSwitchPrimaryModule = (module: PrimaryModule) => {
    if (managementBusy) return;
    if (module === "usage") {
      setCurrentView("usage");
      return;
    }
    if (module === "sessions") {
      setCurrentView("sessions");
      return;
    }
    if (isInConfigModule && currentView === "skillsDiscovery") {
      setCurrentView("skills");
      return;
    }
    const targetConfigView = isConfigView(lastConfigView)
      ? lastConfigView
      : "providers";
    setCurrentView(targetConfigView);
  };

  const renderConfigActions = () => {
    if (currentView === "providers") {
      if (activeApp === "agy") return null;
      return (
        <div className="flex shrink-0 items-center gap-1.5">
          {activeApp === "hermes" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void openHermesWebUI()}
              title={t("hermes.webui.open")}
              className="h-7 px-2.5 text-xs"
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              <span>{t("nav.openWebUI", { defaultValue: "WebUI" })}</span>
            </Button>
          )}
          <Button
            onClick={() => setIsAddOpen(true)}
            size="sm"
            className="h-7 gap-1.5 px-3 text-xs"
            aria-label={t("provider.addNewProvider")}
            title={t("provider.addNewProvider")}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("header.addProvider")}</span>
          </Button>
        </div>
      );
    }

    if (currentView === "prompts" && promptPrimaryAction) {
      return (
        <Button
          size="sm"
          disabled={promptManagementBusy}
          onClick={() => promptPanelRef.current?.openAdd()}
          className="h-7 gap-1.5 px-3 text-xs disabled:opacity-100"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>
            {t(
              promptPrimaryAction === "template"
                ? "pi.prompts.newTemplate"
                : "prompts.add",
            )}
          </span>
        </Button>
      );
    }

    if (currentView === "mcp") {
      return (
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            disabled={mcpManagementBusy}
            onClick={() => mcpPanelRef.current?.openImport()}
            className="h-7 gap-1.5 px-2.5 text-xs disabled:opacity-100"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t("mcp.importExisting")}</span>
          </Button>
          <Button
            size="sm"
            disabled={mcpManagementBusy}
            onClick={() => mcpPanelRef.current?.openAdd()}
            className="h-7 gap-1.5 px-3 text-xs disabled:opacity-100"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("mcp.addMcp")}</span>
          </Button>
        </div>
      );
    }

    if (currentView === "skills") {
      return (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={
              skillsManagementBusy ||
              skillsCheckUpdatesState.isChecking ||
              !skillsCheckUpdatesState.hasSkills
            }
            onClick={() => unifiedSkillsPanelRef.current?.checkUpdates()}
            className={cn(
              "h-7 gap-1.5 px-2 text-xs",
              skillsManagementBusy && "disabled:opacity-100",
            )}
          >
            {skillsCheckUpdatesState.isChecking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>
              {skillsCheckUpdatesState.isChecking
                ? t("skills.checkingUpdates")
                : t("skills.checkUpdates")}
            </span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={skillsManagementBusy}
            onClick={() =>
              unifiedSkillsPanelRef.current?.openRestoreFromBackup()
            }
            className="h-7 gap-1.5 px-2 text-xs disabled:opacity-100"
          >
            <History className="h-3.5 w-3.5" />
            <span>{t("skills.restoreFromBackup.button")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={skillsManagementBusy}
            onClick={() => unifiedSkillsPanelRef.current?.openInstallFromZip()}
            className="h-7 gap-1.5 px-2 text-xs disabled:opacity-100"
          >
            <FolderArchive className="h-3.5 w-3.5" />
            <span>{t("skills.installFromZip.button")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={skillsManagementBusy}
            onClick={() => unifiedSkillsPanelRef.current?.openImport()}
            className="relative h-7 gap-1.5 px-2 text-xs disabled:opacity-100"
            title={
              hasUnmanagedSkills ? t("skills.unmanagedAvailable") : undefined
            }
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t("skills.import")}</span>
            {hasUnmanagedSkills && (
              <span
                className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary"
                aria-hidden="true"
              />
            )}
          </Button>
          <Button
            size="sm"
            disabled={skillsManagementBusy}
            onClick={() => unifiedSkillsPanelRef.current?.openDiscovery()}
            className="h-7 gap-1.5 px-2.5 text-xs disabled:opacity-100"
          >
            <Search className="h-3.5 w-3.5" />
            <span>{t("skills.discover")}</span>
          </Button>
        </div>
      );
    }

    if (currentView === "skillsDiscovery") {
      return (
        <div className="flex shrink-0 items-center gap-1.5">
          {getSkillsPageHeaderActions(skillsDiscoverySource).map(
            ({ key, labelKey, Icon, execute }) => (
              <Button
                key={key}
                variant="outline"
                size="sm"
                onClick={() => execute(skillsPageRef.current)}
                className="h-7 gap-1.5 px-2.5 text-xs"
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t(labelKey)}</span>
              </Button>
            ),
          )}
        </div>
      );
    }

    return null;
  };

  const renderConfigViewContent = () => {
    switch (currentView) {
      case "prompts":
        return (
          <PromptPanel
            ref={promptPanelRef}
            open={true}
            onOpenChange={() => setCurrentView("providers")}
            appId={sharedFeatureApp}
            onInteractionBlockedChange={setPromptManagementBusy}
            onNavigationBlockedChange={setPromptNavigationBusy}
            onPrimaryActionChange={setPromptPrimaryAction}
          />
        );
      case "hermesMemory":
        return <HermesMemoryPanel />;
      case "skills":
        return (
          <UnifiedSkillsPanel
            ref={unifiedSkillsPanelRef}
            onOpenDiscovery={handleOpenSkillsDiscovery}
            onInteractionBlockedChange={setSkillsManagementBusy}
            onNavigationBlockedChange={setSkillsNavigationBusy}
            onCheckUpdatesStateChange={setSkillsCheckUpdatesState}
            currentApp={
              sharedFeatureApp === "openclaw" ? "claude" : sharedFeatureApp
            }
          />
        );
      case "skillsDiscovery":
        return (
          <SkillsPage
            ref={skillsPageRef}
            initialApp={
              sharedFeatureApp === "openclaw" ? "claude" : sharedFeatureApp
            }
            onSourceChange={setSkillsDiscoverySource}
          />
        );
      case "mcp":
        return (
          <UnifiedMcpPanel
            ref={mcpPanelRef}
            onOpenChange={() => setCurrentView("providers")}
            onInteractionBlockedChange={setMcpManagementBusy}
          />
        );
      case "agents":
        return <AgentsPanel onOpenChange={() => setCurrentView("providers")} />;
      case "universal":
        return (
          <div className="px-6 pt-2">
            <UniversalProviderPanel />
          </div>
        );
      case "workspace":
        return <WorkspaceFilesPanel />;
      case "openclawEnv":
        return <EnvPanel />;
      case "openclawTools":
        return <ToolsPanel />;
      case "openclawAgents":
        return <AgentsDefaultsPanel />;
      default:
        if (activeApp === "agy") {
          return (
            <div className="px-6">
              <section className="surface-card relative flex items-center gap-4 overflow-hidden rounded-card border-primary/35 p-5">
                <span
                  className="absolute bottom-0 left-0 top-0 w-[2px] bg-primary"
                  aria-hidden="true"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-primary/[0.08] via-primary/[0.02] to-transparent" />
                <div className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-control border border-primary/30 bg-inset">
                  <ProviderIcon
                    icon="antigravity"
                    name="Antigravity"
                    size={22}
                  />
                </div>
                <div className="relative z-10 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[13px] font-semibold tracking-tight text-foreground">
                      Gemini Official
                    </h2>
                    <span className="inline-flex items-center gap-1.5 rounded-[5px] border border-primary/35 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-primary"
                        aria-hidden="true"
                      />
                      {t("agy.officialSubscription")}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("agy.nativeLoginDescription")}
                  </p>
                </div>
              </section>
            </div>
          );
        }
        return (
          <div className="px-6 flex flex-col flex-1 min-h-0 overflow-hidden">
            <div
              ref={providerScrollContainerRef}
              className="flex-1 overflow-y-auto overflow-x-hidden pb-12 px-1"
            >
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeApp}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="space-y-4"
                >
                  <ProviderList
                    providers={providers}
                    currentProviderId={currentProviderId}
                    appId={activeApp}
                    isLoading={isLoading}
                    onSwitch={
                      activeApp === "pi"
                        ? handleEnablePiProvider
                        : switchProvider
                    }
                    onEdit={(provider) => {
                      setEditingProvider(provider);
                    }}
                    onDelete={(provider) =>
                      setConfirmAction({ provider, action: "delete" })
                    }
                    onRemoveFromConfig={
                      activeApp === "opencode" ||
                      activeApp === "openclaw" ||
                      activeApp === "hermes" ||
                      activeApp === "pi" ||
                      activeApp === "mcode"
                        ? (provider) =>
                            setConfirmAction({ provider, action: "remove" })
                        : undefined
                    }
                    onDisableOmo={
                      activeApp === "opencode" ? handleDisableOmo : undefined
                    }
                    onDisableOmoSlim={
                      activeApp === "opencode"
                        ? handleDisableOmoSlim
                        : undefined
                    }
                    onDuplicate={handleDuplicateProvider}
                    onConfigureUsage={setUsageProvider}
                    onOpenWebsite={handleOpenWebsite}
                    onOpenTerminal={
                      activeApp === "claude" ? handleOpenTerminal : undefined
                    }
                    onCreate={() => setIsAddOpen(true)}
                    onSetAsDefault={
                      activeApp === "openclaw"
                        ? setAsDefaultModel
                        : activeApp === "hermes"
                          ? switchProvider
                          : undefined
                    }
                  />
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        );
    }
  };

  const renderContent = () => {
    if (currentView === "settings") {
      return (
        <motion.div
          key="settings"
          className="flex flex-1 min-h-0 flex-col"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={VIEW_TRANSITION}
        >
          <SettingsPage
            open={true}
            onOpenChange={() =>
              setCurrentView(viewBeforeSettings || "providers")
            }
            onImportSuccess={handleImportSuccess}
          />
        </motion.div>
      );
    }

    if (currentView === "usage" || currentView === "sessions") {
      return (
        <motion.div
          key={currentView}
          className="flex flex-1 min-h-0 flex-col"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={VIEW_TRANSITION}
        >
          <Suspense
            fallback={
              <div
                role="status"
                className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
              >
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                {t("common.loading")}
              </div>
            }
          >
            {currentView === "usage" ? (
              <UsageModulePage />
            ) : (
              <SessionManagerPage appId="all" visibleApps={visibleApps} />
            )}
          </Suspense>
        </motion.div>
      );
    }

    const providerCount =
      activeApp === "agy" ? 1 : Object.keys(providers).length;

    // Config module: aligned two-tier header (AppSwitcher + Sub-tabs & actions)
    return (
      <div className="flex flex-1 min-h-0 flex-col">
        <div className="shrink-0 border-b border-border/80 bg-gradient-to-b from-foreground/[0.018] to-transparent px-6 pt-3.5">
          {/* Layer 1: Horizontal App Switcher */}
          <div className="pb-3">
            <AppSwitcher
              activeApp={activeApp}
              onSwitch={selectConfigApp}
              visibleApps={visibleApps}
              disabled={managementBusy}
            />
          </div>

          {/* Layer 2: Aligned Sub-tabs + Contextual Actions */}
          <div className="flex min-h-[38px] items-center justify-between gap-3">
            {currentView === "skillsDiscovery" ? (
              <div className="flex items-center gap-2 pb-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={managementBusy}
                  onClick={() => setCurrentView("skills")}
                  className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>
                    {t("nav.backToSkills", { defaultValue: "返回 Skills" })}
                  </span>
                </Button>
                <span className="text-border">/</span>
                <span className="text-xs font-medium text-foreground">
                  {t("skills.discover")}
                </span>
              </div>
            ) : (
              <nav
                aria-label={t("nav.config", { defaultValue: "配置" })}
                className="flex items-center gap-1 overflow-x-auto"
              >
                {configSubTabs.map((tab) => {
                  const isActive = currentView === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      disabled={managementBusy}
                      onClick={() => setCurrentView(tab.id)}
                      className={cn(
                        "relative inline-flex items-center gap-1.5 whitespace-nowrap px-3 pb-2.5 pt-1 text-[13px] font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-60",
                        isActive
                          ? "text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span>{tab.label}</span>
                      {tab.id === "providers" && providerCount > 0 && (
                        <span
                          className={cn(
                            "rounded-[5px] px-1.5 py-0.5 text-[11px] leading-none tabular-nums transition-colors",
                            isActive
                              ? "bg-primary/15 text-primary"
                              : "bg-foreground/[0.06] text-muted-foreground",
                          )}
                        >
                          {providerCount}
                        </span>
                      )}
                      {isActive && (
                        <motion.span
                          layoutId="config-subtab-rail"
                          transition={SPRING_RAIL}
                          className="absolute bottom-0 left-1 right-1 h-[2px] rounded-t-full bg-primary shadow-[0_-1px_10px_rgba(var(--accent-rgb),0.55)]"
                        />
                      )}
                    </button>
                  );
                })}
              </nav>
            )}

            <div className="pb-1.5">{renderConfigActions()}</div>
          </div>
        </div>

        <div className="flex flex-1 min-h-0 flex-col pt-4">
          <AnimatePresence mode="wait">
            <motion.div
              key={currentView}
              className="flex flex-1 min-h-0 flex-col"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
            >
              {renderConfigViewContent()}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    );
  };

  const primaryModules: ReadonlyArray<{
    id: PrimaryModule;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "config",
      label: t("nav.config", { defaultValue: "配置" }),
      icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
    },
    {
      id: "usage",
      label: t("nav.usage", { defaultValue: "统计" }),
      icon: <BarChart2 className="h-3.5 w-3.5" />,
    },
    {
      id: "sessions",
      label: t("nav.sessions", { defaultValue: "会话" }),
      icon: <History className="h-3.5 w-3.5" />,
    },
  ];

  return (
    <div
      className="flex h-screen flex-col overflow-hidden bg-background text-foreground selection:bg-primary/25"
      style={{ overflowX: "hidden", paddingTop: contentTopOffset }}
    >
      {(dragBarHeight > 0 || useAppWindowControls) && (
        <div
          className="fixed top-0 left-0 right-0 z-[70] flex items-center justify-end bg-chrome/95 px-2"
          data-tauri-drag-region
          style={{ WebkitAppRegion: "drag", height: dragBarHeight } as any}
        >
          {useAppWindowControls && (
            <div
              className="flex items-center gap-1"
              style={{ WebkitAppRegion: "no-drag" } as any}
            >
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void handleWindowMinimize()}
                title={t("header.windowMinimize")}
                className="h-7 w-7"
              >
                <Minus className="w-4 h-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void handleWindowToggleMaximize()}
                title={
                  isWindowMaximized
                    ? t("header.windowRestore")
                    : t("header.windowMaximize")
                }
                className="h-7 w-7"
              >
                {isWindowMaximized ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void handleWindowClose()}
                title={t("header.windowClose")}
                className="h-7 w-7 hover:bg-destructive/15 hover:text-destructive"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          )}
        </div>
      )}

      {showEnvBanner && envConflicts.length > 0 && (
        <EnvWarningBanner
          conflicts={envConflicts}
          onDismiss={() => {
            setShowEnvBanner(false);
            sessionStorage.setItem("env_banner_dismissed", "true");
          }}
          onDeleted={async () => {
            try {
              const allConflicts = await checkAllEnvConflicts();
              const flatConflicts = Object.values(allConflicts).flat();
              setEnvConflicts(flatConflicts);
              if (flatConflicts.length === 0) {
                setShowEnvBanner(false);
              }
            } catch (error) {
              console.error(
                "[App] Failed to re-check conflicts after deletion:",
                error,
              );
            }
          }}
        />
      )}

      <header
        ref={headerRef}
        className="fixed z-50 w-full border-b border-border/80 bg-chrome/90 backdrop-blur-md transition-colors duration-200"
        {...DRAG_REGION_ATTR}
        style={
          {
            ...DRAG_REGION_STYLE,
            top: dragBarHeight,
            height: HEADER_HEIGHT,
          } as any
        }
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <span
            className={cn(
              "header-filament-beam",
              headerFilament?.animate && "header-filament-beam-animated",
            )}
            style={
              headerFilament
                ? {
                    transform: `translate3d(${headerFilament.x - 110}px, 0, 0)`,
                  }
                : {
                    left: "50%",
                    transform: "translate3d(-50%, 0, 0)",
                  }
            }
          />
        </div>
        <div
          className="relative z-[1] grid h-full grid-cols-[1fr_auto_1fr] items-center gap-2 px-5"
          {...DRAG_REGION_ATTR}
          style={{ ...DRAG_REGION_STYLE } as any}
        >
          {/* Left: Brand Identity */}
          <div
            className="flex h-full items-center justify-start"
            {...DRAG_REGION_ATTR}
            style={{ ...DRAG_REGION_STYLE } as any}
          >
            <button
              type="button"
              disabled={managementBusy}
              onClick={() => setCurrentView("providers")}
              style={{ WebkitAppRegion: "no-drag" } as any}
              className="group inline-flex items-center gap-2 rounded-control px-1.5 py-1 text-left transition-colors hover:bg-elevated/50 disabled:pointer-events-none"
            >
              <span
                className="led-dot transition-transform duration-150 group-hover:scale-110"
                aria-hidden="true"
              />
              <span className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                <strong className="font-semibold text-foreground">
                  CC Switch
                </strong>{" "}
                Lite
              </span>
            </button>
          </div>

          {/* Center: 3 Equal Primary Modules (Config | Usage | Sessions) */}
          <nav
            aria-label="Primary modules"
            style={{ WebkitAppRegion: "no-drag" } as any}
            className="flex h-full items-stretch gap-2"
          >
            {primaryModules.map((mod) => {
              const isActive = activePrimaryModule === mod.id;
              return (
                <button
                  key={mod.id}
                  ref={(el) => {
                    navItemRefs.current[mod.id] = el;
                  }}
                  type="button"
                  disabled={managementBusy}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => handleSwitchPrimaryModule(mod.id)}
                  className={cn(
                    "relative inline-flex items-center gap-1.5 px-4 text-[13px] font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50",
                    isActive
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "transition-opacity",
                      isActive ? "opacity-100" : "opacity-55",
                    )}
                  >
                    {mod.icon}
                  </span>
                  <span>{mod.label}</span>
                  {isActive && (
                    <motion.span
                      layoutId="primary-module-rail"
                      transition={SPRING_RAIL}
                      className="absolute bottom-0 left-2 right-2 h-[2px] rounded-t-full bg-primary shadow-[0_-1px_12px_rgba(var(--accent-rgb),0.6)]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Pure Settings Trigger (+ Windows Borderless Close Button) */}
          <div
            className="flex h-full items-center justify-end"
            {...DRAG_REGION_ATTR}
            style={{ ...DRAG_REGION_STYLE } as any}
          >
            <div
              className="flex items-center gap-1"
              style={{ WebkitAppRegion: "no-drag" } as any}
            >
              <Button
                ref={settingsButtonRef}
                variant="ghost"
                size="icon"
                disabled={managementBusy}
                onClick={toggleSettingsView}
                aria-label={t("common.settings")}
                aria-pressed={currentView === "settings"}
                title={t("common.settings")}
                className={cn(
                  "h-7 w-7 rounded-[7px]",
                  currentView === "settings"
                    ? "border border-border bg-elevated text-foreground"
                    : "text-muted-foreground hover:bg-elevated/65 hover:text-foreground",
                )}
              >
                <Settings
                  className={cn(
                    "h-3.5 w-3.5 transition-transform duration-200",
                    currentView === "settings" && "rotate-45 text-primary",
                  )}
                />
              </Button>
              {isWindowsPlatform && (
                <>
                  <span
                    aria-hidden="true"
                    className="mx-0.5 h-3.5 w-px bg-border/75"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => void handleWindowClose()}
                    aria-label={t("header.windowClose")}
                    title={t("header.windowClose")}
                    className="h-7 w-7 rounded-[7px] text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <main
        ref={mainScrollRef}
        className="flex-1 min-h-0 flex flex-col overflow-y-auto"
      >
        {isOpenClawView && openclawHealthWarnings.length > 0 && (
          <OpenClawHealthBanner warnings={openclawHealthWarnings} />
        )}
        <AnimatePresence mode="wait">{renderContent()}</AnimatePresence>
      </main>

      {activeApp !== "agy" && (
        <>
          <AddProviderDialog
            open={isAddOpen}
            onOpenChange={setIsAddOpen}
            appId={activeApp}
            onSubmit={addProvider}
          />

          <EditProviderDialog
            open={Boolean(editingProvider)}
            provider={effectiveEditingProvider}
            onOpenChange={(open) => {
              if (!open) {
                setEditingProvider(null);
              }
            }}
            onSubmit={handleEditProvider}
            appId={activeApp}
          />
        </>
      )}

      {effectiveUsageProvider && (
        <UsageScriptModal
          key={effectiveUsageProvider.id}
          provider={effectiveUsageProvider}
          appId={activeApp}
          isOpen={Boolean(usageProvider)}
          onClose={() => setUsageProvider(null)}
          onSave={(script) => {
            if (usageProvider) {
              void saveUsageScript(usageProvider, script);
            }
          }}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmAction)}
        title={
          confirmAction?.action === "remove"
            ? t("confirm.removeProvider")
            : t("confirm.deleteProvider")
        }
        message={confirmActionMessage}
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => setConfirmAction(null)}
      />

      <ConfirmDialog
        isOpen={launchDashboardOpen}
        title={t("hermes.webui.launchConfirmTitle")}
        message={t("hermes.webui.launchConfirmMessage")}
        confirmText={t("hermes.webui.launchConfirmAction")}
        variant="info"
        onConfirm={() => {
          setLaunchDashboardOpen(false);
          void (async () => {
            try {
              await hermesApi.launchDashboard();
              toast.success(t("hermes.webui.launching"));
            } catch (error) {
              toast.error(t("hermes.webui.launchFailed"), {
                description: extractErrorMessage(error) || undefined,
              });
            }
          })();
        }}
        onCancel={() => setLaunchDashboardOpen(false)}
      />

      <DeepLinkImportDialog />
      <FirstRunNoticeDialog />
    </div>
  );
}

export default App;
