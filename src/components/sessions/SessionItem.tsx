import { Folder } from "lucide-react";
import { motion } from "framer-motion";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { SPRING_RAIL } from "@/lib/motion";
import type { SessionMeta } from "@/types";
import {
  formatRelativeTime,
  formatSessionTitle,
  getBaseName,
  getProviderDotClass,
  getProviderLabel,
  getSessionKey,
  highlightText,
} from "./utils";

interface SessionItemProps {
  session: SessionMeta;
  isSelected: boolean;
  selectionMode: boolean;
  isChecked: boolean;
  isCheckDisabled?: boolean;
  searchQuery?: string;
  onSelect: (key: string) => void;
  onToggleChecked: (checked: boolean) => void;
}

export function SessionItem({
  session,
  isSelected,
  selectionMode,
  isChecked,
  isCheckDisabled = false,
  searchQuery,
  onSelect,
  onToggleChecked,
}: SessionItemProps) {
  const { t } = useTranslation();
  const title = formatSessionTitle(session);
  const lastActive = session.lastActiveAt || session.createdAt || undefined;
  const sessionKey = getSessionKey(session);
  const dirLabel = getBaseName(session.projectDir);
  const dotClass = getProviderDotClass(session.providerId);

  return (
    <div
      className={cn(
        "group relative flex items-start gap-2 overflow-hidden rounded-[9px] border px-3 py-3 transition-colors duration-150",
        isSelected
          ? "border-border/85 bg-elevated/95 surface-specular"
          : "border-transparent hover:bg-foreground/[0.035]",
      )}
    >
      {isSelected && (
        <motion.span
          layoutId="session-active-rail"
          transition={SPRING_RAIL}
          className="absolute bottom-0 left-0 top-0 w-[3px] bg-primary shadow-[0_0_10px_rgba(var(--accent-rgb),0.6)]"
          aria-hidden="true"
        />
      )}

      {selectionMode && (
        <div className="shrink-0 pt-0.5">
          <Checkbox
            checked={isChecked}
            disabled={isCheckDisabled}
            aria-label={t("sessionManager.selectForBatch", {
              defaultValue: "选择会话",
            })}
            onCheckedChange={(checked) => onToggleChecked(Boolean(checked))}
          />
        </div>
      )}

      <button
        type="button"
        onClick={() => onSelect(sessionKey)}
        className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                "mt-[6px] h-[7px] w-[7px] shrink-0 rounded-full transition-transform duration-150",
                dotClass,
                isSelected
                  ? "scale-110 ring-2 ring-primary/25"
                  : "opacity-80 group-hover:opacity-100",
              )}
              aria-hidden="true"
            />
          </TooltipTrigger>
          <TooltipContent side="right">
            {getProviderLabel(session.providerId, t)}
          </TooltipContent>
        </Tooltip>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div
            className={cn(
              "line-clamp-2 text-[13px] font-medium leading-[1.4]",
              isSelected
                ? "text-foreground"
                : "text-foreground/85 group-hover:text-foreground",
            )}
          >
            {searchQuery ? highlightText(title, searchQuery) : title}
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span
              className="inline-flex min-w-0 items-center gap-1.5 truncate"
              title={session.projectDir ?? undefined}
            >
              {dirLabel ? (
                <>
                  <Folder className="size-3 shrink-0 opacity-60" />
                  <span className="truncate">{dirLabel}</span>
                </>
              ) : (
                <span className="truncate opacity-70">
                  {getProviderLabel(session.providerId, t)}
                </span>
              )}
            </span>
            <span className="shrink-0 tabular-nums opacity-75">
              {lastActive
                ? formatRelativeTime(lastActive, t)
                : t("common.unknown")}
            </span>
          </div>
        </div>
      </button>
    </div>
  );
}
