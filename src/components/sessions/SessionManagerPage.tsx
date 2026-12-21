import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSessionSearch } from "@/hooks/useSessionSearch";
import { SummaryValues } from "@/components/usage/PerformanceCells";
import { useTranslation } from "react-i18next";
import { useVirtualizer } from "@tanstack/react-virtual";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Copy,
  RefreshCw,
  Search,
  Play,
  Trash2,
  MessageSquare,
  FolderOpen,
  FileText,
  X,
  CheckSquare,
  ListTree,
  List,
  ChevronDown,
  ChevronsDown,
  ChevronRight,
  ChevronsDownUp,
} from "lucide-react";
import {
  piKeys,
  useDeleteSessionMutation,
  useSessionMessagesQuery,
  useSessionsQuery,
  removeSessionsFromCache,
} from "@/lib/query";
import { piApi, sessionsApi } from "@/lib/api";
import type { SessionMeta, VisibleApps } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { extractErrorMessage } from "@/utils/errorUtils";
import { isMac } from "@/lib/platform";
import { ProviderIcon } from "@/components/ProviderIcon";
import { SessionItem } from "./SessionItem";
import { SessionMessageItem } from "./SessionMessageItem";
import { SessionTocDialog, SessionTocSidebar } from "./SessionToc";
import {
  extractCodexPromptPreview,
  formatCompactTimestamp,
  formatSessionMessagePreview,
  formatSessionTitle,
  formatTimestamp,
  getBaseName,
  getProviderDotClass,
  getProviderIconName,
  getProviderLabel,
  getSessionDirectoryGroupKey,
  getSessionKey,
  groupSessionsByProviderAndDirectory,
  type SessionDirectoryGroup,
  type SessionProviderGroup,
  shouldHideCodexMessageFromToc,
} from "./utils";

const SESSION_LIST_VIEW_MODE_STORAGE_KEY =
  "cc-switch.sessionManager.listViewMode";
const SESSION_GROUP_EXPANSION_STORAGE_KEY =
  "cc-switch.sessionManager.groupExpansionState";

type ProviderFilter =
  | "all"
  | "codex"
  | "grokbuild"
  | "claude"
  | "opencode"
  | "openclaw"
  | "gemini"
  | "hermes"
  | "pi"
  | "mcode"
  | "agy";

const canDeleteSession = (session: SessionMeta) =>
  Boolean(session.sourcePath) &&
  session.providerId !== "mcode" &&
  session.providerId !== "agy";

type SessionListViewMode = "flat" | "grouped";

type GroupSelectionState = {
  checked: boolean | "indeterminate";
  isSelected: boolean;
  selectedCount: number;
  selectableCount: number;
};

type SessionGroupExpansionState = {
  expandedProviderIds: Set<string>;
  expandedDirectoryKeys: Set<string>;
};

const readInitialSessionListViewMode = (): SessionListViewMode => {
  if (typeof window === "undefined") return "flat";
  const stored = window.localStorage.getItem(
    SESSION_LIST_VIEW_MODE_STORAGE_KEY,
  );
  return stored === "grouped" || stored === "flat" ? stored : "flat";
};

const readInitialSessionGroupExpansionState =
  (): SessionGroupExpansionState => {
    if (typeof window === "undefined") {
      return {
        expandedProviderIds: new Set(),
        expandedDirectoryKeys: new Set(),
      };
    }

    try {
      const stored = window.localStorage.getItem(
        SESSION_GROUP_EXPANSION_STORAGE_KEY,
      );
      const parsed = stored ? JSON.parse(stored) : null;

      if (!parsed || typeof parsed !== "object") {
        return {
          expandedProviderIds: new Set(),
          expandedDirectoryKeys: new Set(),
        };
      }

      const expandedProviderIds = Array.isArray(parsed.expandedProviderIds)
        ? parsed.expandedProviderIds.filter(
            (providerId: unknown): providerId is string =>
              typeof providerId === "string",
          )
        : [];
      const expandedDirectoryKeys = Array.isArray(parsed.expandedDirectoryKeys)
        ? parsed.expandedDirectoryKeys.filter(
            (directoryKey: unknown): directoryKey is string =>
              typeof directoryKey === "string",
          )
        : [];

      return {
        expandedProviderIds: new Set(expandedProviderIds),
        expandedDirectoryKeys: new Set(expandedDirectoryKeys),
      };
    } catch {
      return {
        expandedProviderIds: new Set(),
        expandedDirectoryKeys: new Set(),
      };
    }
  };

const serializeSessionGroupExpansionState = (
  expandedProviderGroups: Set<string>,
  expandedDirectoryGroups: Set<string>,
) =>
  JSON.stringify({
    expandedProviderIds: Array.from(expandedProviderGroups).sort(),
    expandedDirectoryKeys: Array.from(expandedDirectoryGroups).sort(),
  });

const filterSetToAllowedValues = (
  current: Set<string>,
  allowedValues: Set<string>,
) => {
  let changed = false;
  const next = new Set<string>();

  current.forEach((value) => {
    if (allowedValues.has(value)) {
      next.add(value);
    } else {
      changed = true;
    }
  });

  return changed ? next : current;
};

export function SessionManagerPage({
  appId = "all",
  visibleApps,
}: {
  appId?: string;
  visibleApps?: VisibleApps;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>(
    appId as ProviderFilter,
  );
  const [search, setSearch] = useState("");
  const {
    data,
    isLoading,
    isFetching,
    error: listError,
    refetch,
    hasMore,
    isFetchingMore,
    fetchMore,
  } = useSessionsQuery(providerFilter, Boolean(search.trim()));
  const sessions = data ?? [];
  const piSessionDiscovery = useQuery({
    queryKey: piKeys.sessionDiscovery,
    queryFn: () => piApi.getSessionDiscovery(),
    enabled: providerFilter === "pi",
    staleTime: 30 * 1000,
  });
  const detailRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [activeMessageIndex, setActiveMessageIndex] = useState<number | null>(
    null,
  );
  const [tocDialogOpen, setTocDialogOpen] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<SessionMeta[] | null>(
    null,
  );
  const [selectedSessionKeys, setSelectedSessionKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [isBatchDeleting, setIsBatchDeleting] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [resumeCopied, setResumeCopied] = useState(false);
  const resumeCopyTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    setResumeCopied(false);
    if (resumeCopyTimerRef.current !== null) {
      window.clearTimeout(resumeCopyTimerRef.current);
      resumeCopyTimerRef.current = null;
    }
  }, [selectedKey]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (resumeCopyTimerRef.current !== null) {
        window.clearTimeout(resumeCopyTimerRef.current);
      }
    };
  }, []);
  const [listViewMode, setListViewMode] = useState<SessionListViewMode>(
    readInitialSessionListViewMode,
  );
  const [initialGroupExpansionState] = useState(
    readInitialSessionGroupExpansionState,
  );
  const [expandedProviderGroups, setExpandedProviderGroups] = useState<
    Set<string>
  >(() => initialGroupExpansionState.expandedProviderIds);
  const [expandedDirectoryGroups, setExpandedDirectoryGroups] = useState<
    Set<string>
  >(() => initialGroupExpansionState.expandedDirectoryKeys);

  useEffect(() => {
    setProviderFilter(appId as ProviderFilter);
  }, [appId]);

  useEffect(() => {
    if (providerFilter !== "all" && visibleApps?.[providerFilter] === false) {
      setProviderFilter("all");
    }
  }, [providerFilter, visibleApps]);

  // Only build the full metadata index while searching.
  const { search: searchSessions } = useSessionSearch({
    sessions,
    providerFilter,
    enabled: Boolean(search.trim()),
  });

  const filteredSessions = useMemo(() => {
    return searchSessions(search);
  }, [searchSessions, search]);

  const groupedSessions = useMemo(
    () =>
      groupSessionsByProviderAndDirectory(
        filteredSessions,
        t("sessionManager.unknownDirectory", {
          defaultValue: "未知目录",
        }),
      ),
    [filteredSessions, t],
  );

  const validGroupExpansionKeys = useMemo(
    () => ({
      providerIds: new Set(sessions.map((session) => session.providerId)),
      directoryKeys: new Set(
        sessions.map((session) =>
          getSessionDirectoryGroupKey(session.providerId, session.projectDir),
        ),
      ),
    }),
    [sessions],
  );

  useEffect(() => {
    window.localStorage.setItem(
      SESSION_LIST_VIEW_MODE_STORAGE_KEY,
      listViewMode,
    );
  }, [listViewMode]);

  useEffect(() => {
    window.localStorage.setItem(
      SESSION_GROUP_EXPANSION_STORAGE_KEY,
      serializeSessionGroupExpansionState(
        expandedProviderGroups,
        expandedDirectoryGroups,
      ),
    );
  }, [expandedDirectoryGroups, expandedProviderGroups]);

  useEffect(() => {
    // A partial page cannot prove that a saved group no longer exists.
    if (isLoading || hasMore || providerFilter !== "all") return;

    setExpandedProviderGroups((current) =>
      filterSetToAllowedValues(current, validGroupExpansionKeys.providerIds),
    );
    setExpandedDirectoryGroups((current) =>
      filterSetToAllowedValues(current, validGroupExpansionKeys.directoryKeys),
    );
  }, [isLoading, hasMore, providerFilter, validGroupExpansionKeys]);

  useEffect(() => {
    if (isLoading) return;
    if (filteredSessions.length === 0) {
      setSelectedKey(null);
      return;
    }
    const exists = selectedKey
      ? filteredSessions.some(
          (session) => getSessionKey(session) === selectedKey,
        )
      : false;
    if (!exists) {
      setSelectedKey(getSessionKey(filteredSessions[0]));
    }
  }, [filteredSessions, selectedKey, isLoading]);

  const selectedSession = useMemo(() => {
    if (!selectedKey) return null;
    return (
      filteredSessions.find(
        (session) => getSessionKey(session) === selectedKey,
      ) || null
    );
  }, [filteredSessions, selectedKey]);

  const listViewModeLabel =
    listViewMode === "grouped"
      ? t("sessionManager.viewModeGrouped", {
          defaultValue: "分类",
        })
      : t("sessionManager.viewModeFlat", {
          defaultValue: "列表",
        });

  const {
    data: messages = [],
    isLoading: isLoadingMessages,
    isFetching: isFetchingMessages,
    isFetchingMore: isFetchingMoreMessages,
    error: messagesError,
    refetch: refetchMessages,
    isPaged: hasPagedMessages,
    hasMore: hasMoreMessages,
    fetchMore: fetchMoreMessages,
    isFetchingAll: isFetchingAllMessages,
    loadedCount: loadedMessageCount,
    fetchAll: fetchAllMessages,
    stopFetchingAll: stopFetchingAllMessages,
  } = useSessionMessagesQuery(
    selectedSession?.providerId,
    selectedSession?.sourcePath,
    selectedSession?.lastActiveAt,
  );
  const deleteSessionMutation = useDeleteSessionMutation();
  const hasPerformanceSource =
    !!selectedSession?.sourcePath &&
    ["agy", "codex", "claude", "pi"].includes(selectedSession.providerId);
  const summary = useQuery({
    queryKey: [
      "session-performance",
      selectedSession?.providerId,
      selectedSession?.sourcePath,
      selectedSession?.lastActiveAt,
    ],
    enabled: hasPerformanceSource && !hasPagedMessages,
    staleTime: 5 * 60 * 1000,
    queryFn: () =>
      sessionsApi.getPerformance(
        selectedSession!.providerId,
        selectedSession!.sourcePath!,
      ),
  });
  const isDeleting = deleteSessionMutation.isPending || isBatchDeleting;

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 120,
    overscan: 5,
    gap: 16,
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [selectedKey]);

  useEffect(() => {
    if (isLoading) return;
    const validKeys = new Set(
      sessions.map((session) => getSessionKey(session)),
    );
    setSelectedSessionKeys((current) => {
      let changed = false;
      const next = new Set<string>();
      current.forEach((key) => {
        if (validKeys.has(key)) {
          next.add(key);
        } else {
          changed = true;
        }
      });
      return changed ? next : current;
    });
  }, [sessions, isLoading]);

  const isCodexSession = selectedSession?.providerId === "codex";

  // 提取用户消息用于目录
  const userMessagesToc = useMemo(() => {
    return messages
      .map((msg, index) => ({ msg, index }))
      .filter(({ msg }) => {
        if (msg.role.toLowerCase() !== "user") return false;
        return !(isCodexSession && shouldHideCodexMessageFromToc(msg.content));
      })
      .map(({ msg, index }) => {
        const previewContent = isCodexSession
          ? extractCodexPromptPreview(msg.content)
          : msg.content;

        return {
          index,
          preview: formatSessionMessagePreview(previewContent),
          ts: msg.ts,
        };
      });
  }, [isCodexSession, messages]);

  const scrollToMessage = (index: number) => {
    virtualizer.scrollToIndex(index, { align: "center", behavior: "smooth" });
    setActiveMessageIndex(index);
    setTocDialogOpen(false);
    setTimeout(() => setActiveMessageIndex(null), 2000);
  };

  const handleCopy = useCallback(
    async (text: string, successMessage: string): Promise<boolean> => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success(successMessage);
        return true;
      } catch (error) {
        toast.error(
          extractErrorMessage(error) ||
            t("common.error", { defaultValue: "Copy failed" }),
        );
        return false;
      }
    },
    [t],
  );

  const handleMessageCopy = useCallback(
    (content: string) =>
      handleCopy(
        content,
        t("sessionManager.messageCopied", { defaultValue: "已复制消息内容" }),
      ),
    [handleCopy, t],
  );

  const handleResume = async () => {
    if (!selectedSession?.resumeCommand) return;

    if (!isMac()) {
      await handleCopy(
        selectedSession.resumeCommand,
        t("sessionManager.resumeCommandCopied"),
      );
      return;
    }

    try {
      await sessionsApi.launchTerminal({
        command: selectedSession.resumeCommand,
        cwd: selectedSession.projectDir ?? undefined,
      });
      toast.success(t("sessionManager.terminalLaunched"));
    } catch (error) {
      const fallback = selectedSession.resumeCommand;
      await handleCopy(fallback, t("sessionManager.resumeFallbackCopied"));
      toast.error(extractErrorMessage(error) || t("sessionManager.openFailed"));
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTargets || deleteTargets.length === 0 || isDeleting) {
      return;
    }

    const targets = deleteTargets.filter((session) => session.sourcePath);
    setDeleteTargets(null);

    if (targets.length === 0) {
      return;
    }

    if (targets.length === 1) {
      const [target] = targets;
      await deleteSessionMutation.mutateAsync({
        providerId: target.providerId,
        sessionId: target.sessionId,
        sourcePath: target.sourcePath!,
      });
      setSelectedSessionKeys((current) => {
        const next = new Set(current);
        next.delete(getSessionKey(target));
        return next;
      });
      return;
    }

    setIsBatchDeleting(true);
    try {
      const results = await sessionsApi.deleteMany(
        targets.map((session) => ({
          providerId: session.providerId,
          sessionId: session.sessionId,
          sourcePath: session.sourcePath!,
        })),
      );

      const deletedKeys = results
        .filter((result) => result.success)
        .map(
          (result) =>
            `${result.providerId}:${result.sessionId}:${result.sourcePath ?? ""}`,
        );

      const failedErrors = results
        .filter((result) => !result.success)
        .map((result) => result.error || t("common.unknown"));

      removeSessionsFromCache(
        queryClient,
        results.filter((result) => result.success),
      );

      results
        .filter((result) => result.success)
        .forEach((result) => {
          queryClient.removeQueries({
            queryKey: ["sessionMessages", result.providerId, result.sourcePath],
          });
        });

      setSelectedSessionKeys((current) => {
        const next = new Set(current);
        deletedKeys.forEach((key) => next.delete(key));
        return next;
      });

      await queryClient.invalidateQueries({ queryKey: ["sessions"] });

      if (deletedKeys.length > 0) {
        toast.success(
          t("sessionManager.batchDeleteSuccess", {
            defaultValue: "已删除 {{count}} 个会话",
            count: deletedKeys.length,
          }),
        );
      }

      if (failedErrors.length > 0) {
        toast.error(
          t("sessionManager.batchDeleteFailed", {
            defaultValue: "{{failed}} 个会话删除失败",
            failed: failedErrors.length,
          }),
          {
            description: failedErrors[0],
          },
        );
      }
    } catch (error) {
      toast.error(
        extractErrorMessage(error) ||
          t("sessionManager.batchDeleteRequestFailed", {
            defaultValue: "批量删除失败，请稍后重试",
          }),
      );
    } finally {
      setIsBatchDeleting(false);
    }
  };

  const deletableFilteredSessions = useMemo(
    () => filteredSessions.filter(canDeleteSession),
    [filteredSessions],
  );

  const selectedSessions = useMemo(
    () =>
      sessions.filter((session) =>
        selectedSessionKeys.has(getSessionKey(session)),
      ),
    [sessions, selectedSessionKeys],
  );

  const selectedDeletableSessions = useMemo(
    () => selectedSessions.filter(canDeleteSession),
    [selectedSessions],
  );

  useEffect(() => {
    if (!selectionMode || isLoading) return;

    const visibleKeys = new Set(
      deletableFilteredSessions.map((session) => getSessionKey(session)),
    );

    setSelectedSessionKeys((current) => {
      let changed = false;
      const next = new Set<string>();

      current.forEach((key) => {
        if (visibleKeys.has(key)) {
          next.add(key);
        } else {
          changed = true;
        }
      });

      return changed ? next : current;
    });
  }, [deletableFilteredSessions, selectionMode, isLoading]);

  const allFilteredSelected =
    deletableFilteredSessions.length > 0 &&
    deletableFilteredSessions.every((session) =>
      selectedSessionKeys.has(getSessionKey(session)),
    );

  const getGroupSelectionState = (
    groupSessions: SessionMeta[],
  ): GroupSelectionState => {
    const selectableSessions = groupSessions.filter(canDeleteSession);
    const selectedCount = selectableSessions.filter((session) =>
      selectedSessionKeys.has(getSessionKey(session)),
    ).length;
    const isSelected =
      selectableSessions.length > 0 &&
      selectedCount === selectableSessions.length;

    return {
      checked:
        selectedCount === 0 ? false : isSelected ? true : "indeterminate",
      isSelected,
      selectedCount,
      selectableCount: selectableSessions.length,
    };
  };

  const toggleSessionChecked = (session: SessionMeta, checked: boolean) => {
    if (!canDeleteSession(session)) return;
    const key = getSessionKey(session);
    setSelectedSessionKeys((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  };

  const toggleSessionGroupChecked = (
    groupSessions: SessionMeta[],
    checked: boolean,
  ) => {
    const selectableSessions = groupSessions.filter(canDeleteSession);
    if (selectableSessions.length === 0) return;

    setSelectedSessionKeys((current) => {
      const next = new Set(current);
      selectableSessions.forEach((session) => {
        const sessionKey = getSessionKey(session);
        if (checked) {
          next.add(sessionKey);
        } else {
          next.delete(sessionKey);
        }
      });
      return next;
    });
  };

  const toggleProviderGroup = (providerId: string) => {
    setExpandedProviderGroups((current) => {
      const next = new Set(current);
      if (next.has(providerId)) {
        next.delete(providerId);
      } else {
        next.add(providerId);
      }
      return next;
    });
  };

  const toggleDirectoryGroup = (directoryKey: string) => {
    setExpandedDirectoryGroups((current) => {
      const next = new Set(current);
      if (next.has(directoryKey)) {
        next.delete(directoryKey);
      } else {
        next.add(directoryKey);
      }
      return next;
    });
  };

  const handleCollapseAllGroups = () => {
    setExpandedProviderGroups(new Set());
    setExpandedDirectoryGroups(new Set());
  };

  const renderSessionItem = (session: SessionMeta) => {
    const sessionKey = getSessionKey(session);
    const isSelected = selectedKey !== null && sessionKey === selectedKey;

    return (
      <SessionItem
        key={sessionKey}
        session={session}
        isSelected={isSelected}
        selectionMode={selectionMode}
        searchQuery={search}
        isChecked={selectedSessionKeys.has(sessionKey)}
        isCheckDisabled={!canDeleteSession(session)}
        onSelect={setSelectedKey}
        onToggleChecked={(checked) => toggleSessionChecked(session, checked)}
      />
    );
  };

  const renderGroupSelectionBadge = (
    selectionState: GroupSelectionState,
    totalCount: number,
    variant: "secondary" | "outline",
  ) => (
    <Badge
      variant={variant}
      className="shrink-0 font-mono text-[11px] tabular-nums"
    >
      {selectionMode
        ? `${selectionState.selectedCount}/${selectionState.selectableCount}`
        : totalCount}
    </Badge>
  );

  const renderProviderGroupCheckbox = (
    providerGroup: SessionProviderGroup,
    providerLabel: string,
    selectionState: GroupSelectionState,
  ) => {
    if (!selectionMode) return null;

    return (
      <Checkbox
        checked={selectionState.checked}
        disabled={selectionState.selectableCount === 0}
        aria-label={t("sessionManager.selectProviderGroupForBatch", {
          defaultValue: "选择 {{provider}} 供应商分组内会话",
          provider: providerLabel,
        })}
        onClick={(event) => event.stopPropagation()}
        onCheckedChange={() =>
          toggleSessionGroupChecked(
            providerGroup.sessions,
            !selectionState.isSelected,
          )
        }
      />
    );
  };

  const renderDirectoryGroupCheckbox = (
    directoryGroup: SessionDirectoryGroup,
    selectionState: GroupSelectionState,
  ) => {
    if (!selectionMode) return null;

    return (
      <Checkbox
        checked={selectionState.checked}
        disabled={selectionState.selectableCount === 0}
        aria-label={t("sessionManager.selectDirectoryGroupForBatch", {
          defaultValue: "选择 {{directory}} 目录分组内会话",
          directory: directoryGroup.label,
        })}
        onClick={(event) => event.stopPropagation()}
        onCheckedChange={() =>
          toggleSessionGroupChecked(
            directoryGroup.sessions,
            !selectionState.isSelected,
          )
        }
      />
    );
  };

  const handleToggleSelectAll = () => {
    setSelectedSessionKeys((current) => {
      const next = new Set(current);
      if (allFilteredSelected) {
        deletableFilteredSessions.forEach((session) =>
          next.delete(getSessionKey(session)),
        );
      } else {
        deletableFilteredSessions.forEach((session) =>
          next.add(getSessionKey(session)),
        );
      }
      return next;
    });
  };

  const openBatchDeleteDialog = () => {
    if (selectedDeletableSessions.length === 0) return;
    setDeleteTargets(selectedDeletableSessions);
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedSessionKeys(new Set());
  };

  const providerEntries = useMemo(
    () =>
      (
        [
          ["claude", "Claude Code"],
          ["codex", "Codex"],
          ["agy", t("apps.agy")],
          ["opencode", "OpenCode"],
          ["grokbuild", "Grok Build"],
          ["openclaw", "OpenClaw"],
          ["gemini", "Gemini CLI"],
          ["mcode", "MiniMax Code"],
          ["pi", "Pi"],
        ] as const
      ).filter(([provider]) => visibleApps?.[provider] !== false),
    [t, visibleApps],
  );

  const activeProviderLabel = useMemo(() => {
    if (providerFilter === "all") {
      return t("sessionManager.providerFilterAll");
    }
    return (
      providerEntries.find(([provider]) => provider === providerFilter)?.[1] ??
      getProviderLabel(providerFilter, t)
    );
  }, [providerEntries, providerFilter, t]);

  const sortedPerformance = useMemo(() => {
    if (!summary.data || summary.data.length === 0) return [];
    return [...summary.data].sort(
      (a, b) =>
        Math.max(b.firstSamples, b.speedSamples) -
        Math.max(a.firstSamples, a.speedSamples),
    );
  }, [summary.data]);

  const formatCompactMs = (ms: number | null | undefined) => {
    if (ms == null) return "—";
    return ms < 1000
      ? `${Math.round(ms)}ms`
      : `${Number((ms / 1000).toFixed(1))}s`;
  };

  return (
    <TooltipProvider>
      <div
        className="flex h-full min-h-0 flex-col overflow-hidden"
        onWheel={(e) => e.stopPropagation()}
      >
        {providerFilter === "pi" &&
          piSessionDiscovery.data?.status === "requires_project_context" && (
            <div
              role="status"
              className="flex shrink-0 items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-5 py-2 text-xs text-amber-800 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {t("sessionManager.piRelativeSessionDir")}{" "}
                <code className="font-mono">
                  {piSessionDiscovery.data.configuredPath}
                </code>
              </span>
            </div>
          )}
        {providerFilter === "pi" &&
          (piSessionDiscovery.data?.status === "unavailable" ||
            piSessionDiscovery.isError) && (
            <div
              role="alert"
              className="flex shrink-0 items-start gap-2 border-b border-red-500/30 bg-red-500/10 px-5 py-2 text-xs text-red-800 dark:text-red-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {t("sessionManager.piDiscoveryUnavailable", {
                  error:
                    piSessionDiscovery.data?.status === "unavailable"
                      ? piSessionDiscovery.data.reason
                      : extractErrorMessage(piSessionDiscovery.error),
                })}
              </span>
            </div>
          )}

        {/* Full-Bleed Split Workbench: 288px Sidebar | 1px Divider | minmax(0,1fr) Reading Canvas */}
        <div className="grid flex-1 min-h-0 overflow-hidden md:grid-cols-[288px_minmax(0,1fr)]">
          {/* Left Sidebar */}
          <aside className="flex min-h-0 min-w-0 flex-col border-r border-border/80 bg-chrome">
            {/* Persistent Search + Collapsible Provider Filter */}
            <div className="shrink-0 space-y-2.5 border-b border-border/75 p-3">
              {/* Persistent Full-Text Search */}
              <div className="relative flex items-center">
                <button
                  type="button"
                  onClick={() => searchInputRef.current?.focus()}
                  aria-label={t("sessionManager.searchSessions")}
                  className="absolute left-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Search className="size-3.5" />
                </button>
                <Input
                  ref={searchInputRef}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t("sessionManager.searchPlaceholder")}
                  className="h-8 rounded-[8px] border-border/75 bg-background/85 pl-8 pr-11 text-xs"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setSearch("");
                      searchInputRef.current?.blur();
                    }
                  }}
                />
                {search ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("common.clear", { defaultValue: "清空" })}
                    className="absolute right-1 top-1/2 size-6 -translate-y-1/2 rounded-[5px]"
                    onClick={() => setSearch("")}
                  >
                    <X className="size-3" />
                  </Button>
                ) : (
                  <kbd
                    aria-hidden="true"
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 select-none text-[11px] font-medium text-muted-foreground/55"
                  >
                    {isMac() ? "⌘F" : "Ctrl F"}
                  </kbd>
                )}
              </div>

              {/* Compact Provider Select + Quiet Utility Controls */}
              <div className="flex items-center justify-between gap-1.5">
                <Select
                  value={providerFilter}
                  onValueChange={(value) =>
                    setProviderFilter(value as ProviderFilter)
                  }
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <SelectTrigger
                        className="h-8 w-auto min-w-0 flex-1 rounded-[8px] border-border/75 bg-inset/85 px-2.5 text-xs shadow-none hover:bg-elevated/60 [&>svg]:size-3.5 [&>svg]:shrink-0"
                        aria-label={t("sessionManager.providerFilterTooltip", {
                          defaultValue: "供应商筛选",
                        })}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2 pr-1">
                          <ProviderIcon
                            icon={
                              providerFilter === "all"
                                ? "apps"
                                : getProviderIconName(providerFilter)
                            }
                            name={activeProviderLabel}
                            size={14}
                            className="shrink-0"
                          />
                          <span className="truncate font-medium text-foreground">
                            {activeProviderLabel}
                          </span>
                          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">
                            {filteredSessions.length}
                            {hasMore ? "+" : ""}
                          </span>
                        </div>
                      </SelectTrigger>
                    </TooltipTrigger>
                    <TooltipContent>
                      {t("sessionManager.providerFilterTooltip", {
                        defaultValue: "供应商筛选",
                      })}
                      {" · "}
                      {filteredSessions.length}
                      {hasMore ? "+" : ""}
                    </TooltipContent>
                  </Tooltip>
                  <SelectContent>
                    <SelectItem value="all">
                      <div className="flex items-center gap-2">
                        <ProviderIcon icon="apps" name="all" size={14} />
                        <span>{t("sessionManager.providerFilterAll")}</span>
                      </div>
                    </SelectItem>
                    {providerEntries.map(([provider, label]) => (
                      <SelectItem key={provider} value={provider}>
                        <div className="flex items-center gap-2">
                          <ProviderIcon
                            icon={getProviderIconName(provider)}
                            name={label}
                            size={14}
                          />
                          <span>{label}</span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Select
                    value={listViewMode}
                    onValueChange={(value) =>
                      setListViewMode(value as SessionListViewMode)
                    }
                  >
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <SelectTrigger
                          className="size-7 justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground shadow-none hover:bg-elevated/70 hover:text-foreground [&>svg:last-child]:hidden"
                          aria-label={t("sessionManager.viewModeTooltip", {
                            defaultValue: "查看方式",
                          })}
                        >
                          <span className="sr-only">
                            {t("sessionManager.viewModeTooltip", {
                              defaultValue: "查看方式",
                            })}
                          </span>
                          {listViewMode === "grouped" ? (
                            <ListTree className="size-3.5" />
                          ) : (
                            <List className="size-3.5" />
                          )}
                        </SelectTrigger>
                      </TooltipTrigger>
                      <TooltipContent>{listViewModeLabel}</TooltipContent>
                    </Tooltip>
                    <SelectContent className="w-36">
                      <SelectItem value="flat">
                        <div className="flex items-center gap-2">
                          <List className="size-3.5" />
                          <span>
                            {t("sessionManager.viewModeFlat", {
                              defaultValue: "列表",
                            })}
                          </span>
                        </div>
                      </SelectItem>
                      <SelectItem value="grouped">
                        <div className="flex items-center gap-2">
                          <ListTree className="size-3.5" />
                          <span>
                            {t("sessionManager.viewModeGrouped", {
                              defaultValue: "分类",
                            })}
                          </span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>

                  {(selectionMode || deletableFilteredSessions.length > 0) && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className={cn(
                            "size-7 rounded-[6px] text-muted-foreground hover:text-foreground",
                            selectionMode &&
                              "border border-primary/40 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary",
                          )}
                          aria-label={
                            selectionMode
                              ? t("sessionManager.exitBatchModeTooltip", {
                                  defaultValue: "退出批量管理",
                                })
                              : t("sessionManager.manageBatchTooltip", {
                                  defaultValue: "批量管理",
                                })
                          }
                          onClick={() => {
                            if (selectionMode) {
                              exitSelectionMode();
                            } else {
                              setSelectionMode(true);
                            }
                          }}
                        >
                          <CheckSquare className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {selectionMode
                          ? t("sessionManager.exitBatchModeTooltip", {
                              defaultValue: "退出批量管理",
                            })
                          : t("sessionManager.manageBatchTooltip", {
                              defaultValue: "批量管理",
                            })}
                      </TooltipContent>
                    </Tooltip>
                  )}

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 rounded-[6px] text-muted-foreground hover:text-foreground"
                        onClick={() => {
                          void queryClient.invalidateQueries({
                            queryKey: ["sessions"],
                          });
                          if (selectedSession?.sourcePath) {
                            void queryClient.invalidateQueries({
                              queryKey: [
                                "sessionMessages",
                                selectedSession.providerId,
                                selectedSession.sourcePath,
                              ],
                            });
                          }
                          if (
                            hasPerformanceSource &&
                            (!hasPagedMessages || summary.data !== undefined)
                          )
                            void summary.refetch();
                        }}
                      >
                        <RefreshCw className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("common.refresh")}</TooltipContent>
                  </Tooltip>
                </div>
              </div>

              {listViewMode === "grouped" && (
                <div className="flex items-center justify-between pt-0.5 text-[11px] text-muted-foreground">
                  <span className="tabular-nums">
                    {filteredSessions.length}
                    {hasMore ? "+" : ""}{" "}
                    {t("sessionManager.sessionsUnit", {
                      defaultValue: "条会话",
                    })}
                  </span>
                  <button
                    type="button"
                    aria-label={t("sessionManager.collapseAllGroups", {
                      defaultValue: "全部收起",
                    })}
                    onClick={handleCollapseAllGroups}
                    className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-elevated/70 hover:text-foreground"
                  >
                    <ChevronsDownUp className="size-3" />
                    <span>
                      {t("sessionManager.collapseAllGroups", {
                        defaultValue: "全部收起",
                      })}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Batch Management Drawer */}
            {selectionMode && (
              <div className="shrink-0 space-y-2 border-b border-border/75 bg-inset/75 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[11px] font-medium text-primary tabular-nums">
                    {t("sessionManager.selectedCount", {
                      defaultValue: "已选 {{count}} 项",
                      count: selectedDeletableSessions.length,
                    })}
                  </span>
                  <div className="flex items-center gap-1">
                    {deletableFilteredSessions.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={handleToggleSelectAll}
                      >
                        {allFilteredSelected
                          ? t("sessionManager.clearFilteredSelection", {
                              defaultValue: "取消全选",
                            })
                          : t("sessionManager.selectAllFiltered", {
                              defaultValue: "全选当前",
                            })}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => setSelectedSessionKeys(new Set())}
                    >
                      {t("sessionManager.clearSelection", {
                        defaultValue: "清空已选",
                      })}
                    </Button>
                  </div>
                </div>
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-7 w-full gap-1.5 text-xs"
                  onClick={openBatchDeleteDialog}
                  disabled={
                    isDeleting || selectedDeletableSessions.length === 0
                  }
                >
                  <Trash2 className="size-3.5" />
                  <span>
                    {isBatchDeleting
                      ? t("sessionManager.batchDeleting", {
                          defaultValue: "删除中...",
                        })
                      : t("sessionManager.deleteSelected", {
                          defaultValue: "批量删除",
                        })}
                  </span>
                </Button>
              </div>
            )}

            {/* Session List Scroll Area */}
            <ScrollArea
              className="flex-1 min-h-0"
              onScrollCapture={(event) => {
                const viewport = event.target as HTMLElement;
                if (
                  hasMore &&
                  !isFetching &&
                  !listError &&
                  viewport.scrollHeight -
                    viewport.scrollTop -
                    viewport.clientHeight <
                    160
                ) {
                  void fetchMore({ cancelRefetch: false });
                }
              }}
            >
              <div className="p-2">
                {isLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <RefreshCw className="size-4 animate-spin text-muted-foreground" />
                  </div>
                ) : filteredSessions.length === 0 && !listError ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <MessageSquare className="mb-2 size-7 text-muted-foreground/35" />
                    <p className="text-xs text-muted-foreground">
                      {t("sessionManager.noSessions")}
                    </p>
                  </div>
                ) : listViewMode === "grouped" ? (
                  <div className="space-y-1.5">
                    {groupedSessions.map((providerGroup) => {
                      const providerOpen = expandedProviderGroups.has(
                        providerGroup.providerId,
                      );
                      const providerLabel = getProviderLabel(
                        providerGroup.providerId,
                        t,
                      );
                      const providerSelectionState = getGroupSelectionState(
                        providerGroup.sessions,
                      );

                      return (
                        <Collapsible
                          key={providerGroup.providerId}
                          open={providerOpen}
                          onOpenChange={() =>
                            toggleProviderGroup(providerGroup.providerId)
                          }
                        >
                          <div className="flex w-full items-center gap-2 rounded-control border border-border/70 bg-inset/75 px-2.5 py-2 transition-colors hover:bg-elevated/70">
                            {renderProviderGroupCheckbox(
                              providerGroup,
                              providerLabel,
                              providerSelectionState,
                            )}
                            <CollapsibleTrigger asChild>
                              <button
                                type="button"
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                aria-label={t(
                                  "sessionManager.toggleProviderGroup",
                                  {
                                    defaultValue:
                                      "展开或折叠 {{provider}} 供应商分组",
                                    provider: providerLabel,
                                  },
                                )}
                              >
                                {providerOpen ? (
                                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                                ) : (
                                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                                )}
                                <ProviderIcon
                                  icon={getProviderIconName(
                                    providerGroup.providerId,
                                  )}
                                  name={providerGroup.providerId}
                                  size={14}
                                />
                                <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                                  {providerLabel}
                                </span>
                                {renderGroupSelectionBadge(
                                  providerSelectionState,
                                  providerGroup.sessions.length,
                                  "secondary",
                                )}
                              </button>
                            </CollapsibleTrigger>
                          </div>
                          <CollapsibleContent className="ml-2.5 mt-1 space-y-1 border-l border-border/60 pl-2">
                            {providerGroup.directories.map((directoryGroup) => {
                              const directoryOpen = expandedDirectoryGroups.has(
                                directoryGroup.key,
                              );
                              const directorySelectionState =
                                getGroupSelectionState(directoryGroup.sessions);

                              return (
                                <Collapsible
                                  key={directoryGroup.key}
                                  open={directoryOpen}
                                  onOpenChange={() =>
                                    toggleDirectoryGroup(directoryGroup.key)
                                  }
                                >
                                  <div className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-muted-foreground transition-colors hover:bg-inset/80 hover:text-foreground">
                                    {renderDirectoryGroupCheckbox(
                                      directoryGroup,
                                      directorySelectionState,
                                    )}
                                    <CollapsibleTrigger asChild>
                                      <button
                                        type="button"
                                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                        aria-label={t(
                                          "sessionManager.toggleDirectoryGroup",
                                          {
                                            defaultValue:
                                              "展开或折叠 {{directory}} 目录分组",
                                            directory: directoryGroup.label,
                                          },
                                        )}
                                      >
                                        {directoryOpen ? (
                                          <ChevronDown className="size-3 shrink-0" />
                                        ) : (
                                          <ChevronRight className="size-3 shrink-0" />
                                        )}
                                        <FolderOpen className="size-3.5 shrink-0 opacity-75" />
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <span className="min-w-0 flex-1 truncate text-xs font-medium">
                                              {directoryGroup.label}
                                            </span>
                                          </TooltipTrigger>
                                          <TooltipContent
                                            side="bottom"
                                            className="max-w-xs"
                                          >
                                            <p className="break-all font-mono text-xs">
                                              {directoryGroup.projectDir ??
                                                t(
                                                  "sessionManager.unknownDirectory",
                                                  {
                                                    defaultValue: "未知目录",
                                                  },
                                                )}
                                            </p>
                                          </TooltipContent>
                                        </Tooltip>
                                        {renderGroupSelectionBadge(
                                          directorySelectionState,
                                          directoryGroup.sessions.length,
                                          "outline",
                                        )}
                                      </button>
                                    </CollapsibleTrigger>
                                  </div>
                                  <CollapsibleContent className="ml-2.5 mt-1 space-y-1 border-l border-border/50 pl-2">
                                    {directoryGroup.sessions.map((session) =>
                                      renderSessionItem(session),
                                    )}
                                  </CollapsibleContent>
                                </Collapsible>
                              );
                            })}
                          </CollapsibleContent>
                        </Collapsible>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {filteredSessions.map((session) =>
                      renderSessionItem(session),
                    )}
                  </div>
                )}
                {listError && (
                  <div
                    role="alert"
                    className="px-2 py-3 text-xs text-destructive"
                  >
                    {t("sessionManager.loadFailed")}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void refetch()}
                    >
                      {t("common.refresh")}
                    </Button>
                  </div>
                )}
                {hasMore && (
                  <Button
                    variant="outline"
                    className={cn(
                      "mt-2 w-full gap-2 text-xs",
                      isFetching &&
                        "sticky bottom-0 z-10 bg-chrome text-foreground disabled:opacity-100",
                    )}
                    aria-live="polite"
                    disabled={isFetching}
                    onClick={() => void fetchMore({ cancelRefetch: false })}
                  >
                    {isFetching ? (
                      <RefreshCw
                        className="size-3.5 animate-spin text-primary"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    )}
                    {isFetchingMore
                      ? t("sessionManager.loadingMore")
                      : isFetching
                        ? t("sessionManager.loadingSessions")
                        : t("sessionManager.loadMore", {
                            count: sessions.length,
                          })}
                  </Button>
                )}
                {!isLoading &&
                  !listError &&
                  !hasMore &&
                  filteredSessions.length > 0 && (
                    <p
                      role="status"
                      className="py-3 text-center text-xs text-muted-foreground"
                    >
                      {t("sessionManager.allLoaded")}
                    </p>
                  )}
              </div>
            </ScrollArea>
          </aside>

          {/* Right Detail Canvas */}
          <section
            ref={detailRef}
            className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-background"
          >
            {!selectedSession ? (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-muted-foreground">
                <MessageSquare className="mb-3 size-9 opacity-25" />
                <p className="text-xs">{t("sessionManager.selectSession")}</p>
              </div>
            ) : (
              <>
                {/* Streamlined 3-Row Detail Header (Option A) */}
                <div className="min-w-0 shrink-0 space-y-2 border-b border-border/75 bg-chrome/35 px-6 py-3.5">
                  {/* Line 1: Session Title + Quiet Icon Actions */}
                  <div className="flex min-w-0 items-center justify-between gap-3">
                    <h2 className="min-w-0 flex-1 truncate text-base font-semibold leading-snug tracking-tight text-foreground">
                      {formatSessionTitle(selectedSession)}
                    </h2>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {hasMoreMessages && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="gap-1.5 px-2.5 tabular-nums"
                          disabled={
                            isFetchingMessages && !isFetchingAllMessages
                          }
                          onClick={() => {
                            if (isFetchingAllMessages)
                              stopFetchingAllMessages();
                            else void fetchAllMessages();
                          }}
                        >
                          {isFetchingAllMessages ? (
                            <RefreshCw
                              className="size-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronsDown
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          )}
                          {isFetchingAllMessages
                            ? t("sessionManager.stopLoadingMessages", {
                                count: loadedMessageCount,
                              })
                            : messagesError
                              ? t("sessionManager.retryAllMessages")
                              : t("sessionManager.loadAllMessages")}
                        </Button>
                      )}
                      {isMac() && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              size="sm"
                              className="h-7 gap-1 px-2.5 text-xs"
                              onClick={() => void handleResume()}
                              disabled={!selectedSession.resumeCommand}
                            >
                              <Play className="size-3" />
                              <span className="hidden sm:inline">
                                {t("sessionManager.resume", {
                                  defaultValue: "恢复会话",
                                })}
                              </span>
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            {selectedSession.resumeCommand
                              ? t("sessionManager.resumeTooltip", {
                                  defaultValue: "在终端中恢复此会话",
                                })
                              : t("sessionManager.noResumeCommand", {
                                  defaultValue: "此会话无法恢复",
                                })}
                          </TooltipContent>
                        </Tooltip>
                      )}

                      {selectedSession.sourcePath && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={t("sessionManager.copySourcePath", {
                                defaultValue: "复制源文件路径",
                              })}
                              className="size-7 rounded-[7px] border border-border/75 bg-inset/50 text-muted-foreground hover:border-border hover:bg-elevated/70 hover:text-foreground"
                              onClick={() =>
                                void handleCopy(
                                  selectedSession.sourcePath!,
                                  t("sessionManager.sourcePathCopied"),
                                )
                              }
                            >
                              <FileText className="size-3.5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" className="max-w-xs">
                            <p className="break-all font-mono text-xs">
                              {selectedSession.sourcePath}
                            </p>
                            <p className="mt-1 text-muted-foreground">
                              {t("sessionManager.clickToCopyPath")}
                            </p>
                          </TooltipContent>
                        </Tooltip>
                      )}

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={
                              isDeleting
                                ? t("sessionManager.deleting", {
                                    defaultValue: "删除中...",
                                  })
                                : t("sessionManager.delete", {
                                    defaultValue: "删除会话",
                                  })
                            }
                            className="size-7 rounded-[7px] border border-border/75 bg-inset/50 text-muted-foreground hover:border-destructive/40 hover:bg-destructive/12 hover:text-destructive"
                            onClick={() => setDeleteTargets([selectedSession])}
                            disabled={
                              !canDeleteSession(selectedSession) || isDeleting
                            }
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom">
                          {t("sessionManager.deleteTooltip", {
                            defaultValue: "永久删除此本地会话记录",
                          })}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </div>

                  {/* Line 2: Frameless Inline Metadata + Single Folded Multi-Model Performance Capsule */}
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1.5 text-foreground/85">
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            getProviderDotClass(selectedSession.providerId),
                          )}
                          aria-hidden="true"
                        />
                        <span className="font-medium">
                          {getProviderLabel(selectedSession.providerId, t)}
                        </span>
                      </span>

                      {selectedSession.projectDir && (
                        <>
                          <span className="text-muted-foreground/35">·</span>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopy(
                                    selectedSession.projectDir!,
                                    t("sessionManager.projectDirCopied"),
                                  )
                                }
                                className="inline-flex min-w-0 items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-inset hover:text-foreground"
                              >
                                <FolderOpen className="size-3 shrink-0 opacity-65" />
                                <span className="max-w-[160px] truncate">
                                  {getBaseName(selectedSession.projectDir)}
                                </span>
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-xs">
                              <p className="break-all font-mono text-xs">
                                {selectedSession.projectDir}
                              </p>
                              <p className="mt-1 text-muted-foreground">
                                {t("sessionManager.clickToCopyPath")}
                              </p>
                            </TooltipContent>
                          </Tooltip>
                        </>
                      )}

                      <span className="text-muted-foreground/35">·</span>
                      <span
                        className="tabular-nums"
                        title={formatTimestamp(
                          selectedSession.lastActiveAt ??
                            selectedSession.createdAt,
                        )}
                      >
                        {formatCompactTimestamp(
                          selectedSession.lastActiveAt ??
                            selectedSession.createdAt,
                        )}
                      </span>
                    </div>

                    {sortedPerformance.length > 0 ? (
                      (() => {
                        const primaryPerf = sortedPerformance[0];
                        const extraPerfCount = sortedPerformance.length - 1;
                        return (
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/75 bg-inset/85 px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-border hover:text-foreground tabular-nums"
                              >
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                                  aria-hidden="true"
                                />
                                <span className="max-w-[136px] truncate font-medium text-foreground/90">
                                  {primaryPerf.model}
                                </span>
                                <span className="text-muted-foreground/40">
                                  ·
                                </span>
                                <span>
                                  {formatCompactMs(primaryPerf.medianFirstMs)}
                                </span>
                                <span className="text-muted-foreground/40">
                                  ·
                                </span>
                                <span>
                                  {primaryPerf.tokensPerSecond == null
                                    ? "—"
                                    : `${Number(primaryPerf.tokensPerSecond.toFixed(1))} tok/s`}
                                </span>
                                {extraPerfCount > 0 && (
                                  <span className="ml-0.5 rounded bg-elevated px-1 py-px text-[11px] font-medium leading-none text-primary">
                                    +{extraPerfCount}
                                  </span>
                                )}
                                <ChevronDown className="size-3 shrink-0 opacity-60" />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent
                              align="end"
                              className="w-[340px] max-w-[calc(100vw-2rem)] p-3"
                            >
                              <div className="mb-2 flex items-center justify-between text-xs">
                                <span className="font-medium text-foreground">
                                  {t("sessionManager.modelPerformance", {
                                    defaultValue: "模型性能详情",
                                  })}
                                </span>
                                <span className="text-[11px] text-muted-foreground tabular-nums">
                                  {sortedPerformance.length}
                                </span>
                              </div>
                              <div className="space-y-2">
                                {sortedPerformance.map((value) => (
                                  <div
                                    key={value.model}
                                    className="rounded-[7px] border border-border/70 bg-inset/70 px-2.5 py-2 text-[11px] text-muted-foreground"
                                  >
                                    <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
                                      <span
                                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                                        aria-hidden="true"
                                      />
                                      <span className="truncate">
                                        {value.model}
                                      </span>
                                    </div>
                                    <div className="leading-relaxed">
                                      <SummaryValues value={value} />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </PopoverContent>
                          </Popover>
                        );
                      })()
                    ) : hasPagedMessages &&
                      hasPerformanceSource &&
                      summary.data === undefined ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px] text-muted-foreground"
                        disabled={summary.isFetching}
                        onClick={() => void summary.refetch()}
                      >
                        {summary.isFetching
                          ? t("common.loading")
                          : t("sessionManager.loadPerformance")}
                      </Button>
                    ) : hasPerformanceSource && summary.data?.length === 0 ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border/65 bg-inset/60 px-2.5 py-0.5 text-[11px] text-muted-foreground/80 tabular-nums">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/45"
                          aria-hidden="true"
                        />
                        <span>TTFT — · TPS —</span>
                      </span>
                    ) : null}
                  </div>

                  {/* Line 3: Slim Single-Line Resume Command Bar */}
                  {selectedSession.resumeCommand && (
                    <div className="flex min-w-0 items-center gap-2 rounded-[8px] border border-border/75 bg-background/80 px-3 py-1.5">
                      <span
                        className="select-none font-mono text-xs text-primary"
                        aria-hidden="true"
                      >
                        $
                      </span>
                      <div className="min-w-0 flex-1 truncate font-mono text-xs text-foreground/85 select-text">
                        {selectedSession.resumeCommand}
                      </div>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t("sessionManager.copyCommand", {
                              defaultValue: "复制命令",
                            })}
                            className={cn(
                              "size-6 shrink-0 rounded-[6px] text-muted-foreground hover:text-foreground",
                              resumeCopied && "bg-primary/15 text-primary",
                            )}
                            onClick={async () => {
                              const copiedOk = await handleCopy(
                                selectedSession.resumeCommand!,
                                t("sessionManager.resumeCommandCopied"),
                              );
                              if (!copiedOk || !isMountedRef.current) return;
                              setResumeCopied(true);
                              if (resumeCopyTimerRef.current !== null) {
                                window.clearTimeout(resumeCopyTimerRef.current);
                              }
                              resumeCopyTimerRef.current = window.setTimeout(
                                () => {
                                  setResumeCopied(false);
                                  resumeCopyTimerRef.current = null;
                                },
                                1500,
                              );
                            }}
                          >
                            {resumeCopied ? (
                              <Check className="size-3.5" />
                            ) : (
                              <Copy className="size-3.5" />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {resumeCopied
                            ? t("common.copied", { defaultValue: "已复制" })
                            : t("sessionManager.copyCommand", {
                                defaultValue: "复制命令",
                              })}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                </div>

                {/* Conversation Reading Stream + Floating Right TOC Rail */}
                <div className="flex flex-1 min-h-0 overflow-hidden">
                  <div
                    ref={scrollContainerRef}
                    className="flex-1 min-w-0 overflow-y-auto px-6 py-5"
                    onScroll={(event) => {
                      const viewport = event.currentTarget;
                      if (
                        hasMoreMessages &&
                        !isFetchingAllMessages &&
                        !isFetchingMessages &&
                        !messagesError &&
                        viewport.scrollHeight -
                          viewport.scrollTop -
                          viewport.clientHeight <
                          160
                      ) {
                        void fetchMoreMessages({ cancelRefetch: false });
                      }
                    }}
                  >
                    {isLoadingMessages ? (
                      <div className="flex items-center justify-center py-12">
                        <RefreshCw className="size-4 animate-spin text-muted-foreground" />
                      </div>
                    ) : messages.length === 0 && !messagesError ? (
                      <div className="flex flex-col items-center justify-center py-12 text-center">
                        <MessageSquare className="mb-2 size-7 text-muted-foreground/40" />
                        <p className="text-xs text-muted-foreground">
                          {t("sessionManager.emptySession")}
                        </p>
                      </div>
                    ) : (
                      <div
                        style={{
                          height: virtualizer.getTotalSize(),
                          position: "relative",
                        }}
                      >
                        {virtualizer.getVirtualItems().map((virtualRow) => (
                          <div
                            key={virtualRow.key}
                            data-index={virtualRow.index}
                            ref={virtualizer.measureElement}
                            style={{
                              position: "absolute",
                              top: 0,
                              left: 0,
                              width: "100%",
                              transform: `translateY(${virtualRow.start}px)`,
                            }}
                          >
                            <SessionMessageItem
                              message={messages[virtualRow.index]}
                              isActive={activeMessageIndex === virtualRow.index}
                              searchQuery={search}
                              onCopy={handleMessageCopy}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    {messagesError && (
                      <div
                        role="alert"
                        className="py-3 text-xs text-destructive"
                      >
                        {t("sessionManager.loadFailed")}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void refetchMessages()}
                        >
                          {t("common.refresh")}
                        </Button>
                      </div>
                    )}
                    {hasMoreMessages && !isFetchingAllMessages && (
                      <Button
                        variant="outline"
                        className={cn(
                          "mt-3 w-full gap-2 text-xs",
                          isFetchingMessages &&
                            "sticky bottom-0 z-10 bg-background text-foreground disabled:opacity-100",
                        )}
                        aria-live="polite"
                        disabled={isFetchingMessages}
                        onClick={() =>
                          void fetchMoreMessages({ cancelRefetch: false })
                        }
                      >
                        {isFetchingMessages ? (
                          <RefreshCw
                            className="size-3.5 animate-spin text-primary"
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronDown
                            className="size-3.5"
                            aria-hidden="true"
                          />
                        )}
                        {isFetchingMoreMessages
                          ? t("sessionManager.loadingMore")
                          : isFetchingMessages
                            ? t("sessionManager.loadingMessages")
                            : t("sessionManager.loadMoreMessages", {
                                count: messages.length,
                              })}
                      </Button>
                    )}
                    {hasPagedMessages &&
                      !isLoadingMessages &&
                      !messagesError &&
                      !hasMoreMessages &&
                      messages.length > 0 && (
                        <p
                          role="status"
                          className="py-3 text-center text-xs text-muted-foreground"
                        >
                          {t("sessionManager.allLoaded")}
                        </p>
                      )}
                  </div>

                  {/* Floating Transparent Right TOC Rail */}
                  <SessionTocSidebar
                    items={userMessagesToc}
                    onItemClick={scrollToMessage}
                    activeIndex={activeMessageIndex}
                    onOpenOverview={() => setTocDialogOpen(true)}
                  />
                </div>

                {/* Floating TOC Trigger for Narrow Viewports */}
                <SessionTocDialog
                  items={userMessagesToc}
                  onItemClick={scrollToMessage}
                  open={tocDialogOpen}
                  onOpenChange={setTocDialogOpen}
                />
              </>
            )}
          </section>
        </div>
      </div>
      <ConfirmDialog
        isOpen={Boolean(deleteTargets)}
        title={
          deleteTargets && deleteTargets.length > 1
            ? t("sessionManager.batchDeleteConfirmTitle", {
                defaultValue: "批量删除会话",
              })
            : t("sessionManager.deleteConfirmTitle", {
                defaultValue: "删除会话",
              })
        }
        message={
          deleteTargets && deleteTargets.length > 1
            ? t("sessionManager.batchDeleteConfirmMessage", {
                defaultValue:
                  "将永久删除已选中的 {{count}} 个本地会话记录。\n\n此操作不可恢复。",
                count: deleteTargets.length,
              })
            : deleteTargets?.[0]
              ? t("sessionManager.deleteConfirmMessage", {
                  defaultValue:
                    "将永久删除本地会话“{{title}}”\nSession ID: {{sessionId}}\n\n此操作不可恢复。",
                  title: formatSessionTitle(deleteTargets[0]),
                  sessionId: deleteTargets[0].sessionId,
                })
              : ""
        }
        confirmText={
          deleteTargets && deleteTargets.length > 1
            ? t("sessionManager.batchDeleteConfirmAction", {
                defaultValue: "删除所选会话",
              })
            : t("sessionManager.deleteConfirmAction", {
                defaultValue: "删除会话",
              })
        }
        cancelText={t("common.cancel", { defaultValue: "取消" })}
        variant="destructive"
        onConfirm={() => void handleDeleteConfirm()}
        onCancel={() => {
          if (!isDeleting) {
            setDeleteTargets(null);
          }
        }}
      />
    </TooltipProvider>
  );
}
