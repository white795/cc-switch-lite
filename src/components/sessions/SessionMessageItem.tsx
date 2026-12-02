import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { SessionMessage } from "@/types";
import {
  formatCompactTimestamp,
  formatTimestamp,
  getRoleLabel,
  getRoleTone,
  highlightText,
  splitMessageSegments,
} from "./utils";

const COLLAPSE_THRESHOLD = 3000;
const COLLAPSED_LENGTH = 1500;

interface SessionMessageItemProps {
  message: SessionMessage;
  isActive: boolean;
  searchQuery?: string;
  onCopy: (content: string) => Promise<boolean> | boolean | void;
}

function formatCharSize(length: number) {
  if (length >= 1000) {
    return `${(length / 1000).toFixed(1)}k`;
  }
  return `${length}`;
}

export const SessionMessageItem = memo(function SessionMessageItem({
  message,
  isActive,
  searchQuery,
  onCopy,
}: SessionMessageItemProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const codeCopyTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (codeCopyTimerRef.current !== null) {
        window.clearTimeout(codeCopyTimerRef.current);
      }
    };
  }, []);

  const handleCopyClick = async () => {
    try {
      const copiedOk = await onCopy(message.content);
      if (copiedOk === false || !isMountedRef.current) return;
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1500);
    } catch {
      // Clipboard write rejected; do not flip button icon to checkmark.
    }
  };

  const handleCopyCodeBlock = async (code: string, blockIdx: number) => {
    try {
      const copiedOk = await onCopy(code);
      if (copiedOk === false || !isMountedRef.current) return;
      setCopiedCodeIdx(blockIdx);
      if (codeCopyTimerRef.current !== null) {
        window.clearTimeout(codeCopyTimerRef.current);
      }
      codeCopyTimerRef.current = window.setTimeout(() => {
        setCopiedCodeIdx(null);
        codeCopyTimerRef.current = null;
      }, 1500);
    } catch {
      // Clipboard write rejected; do not flip code block icon to checkmark.
    }
  };

  const role = message.role.toLowerCase();
  const isUser = role === "user";
  const isAssistant = role === "assistant";
  const isSystemLike = !isUser && !isAssistant;

  const hasSearchMatch =
    !!searchQuery &&
    message.content.toLowerCase().includes(searchQuery.toLowerCase());

  // Non-dialogue system / developer / tool prompts collapse to 1 line by default
  // so real User <-> Assistant messages take focus immediately.
  const isSystemCollapsed = isSystemLike && !expanded && !hasSearchMatch;

  const isLong = !isSystemLike && message.content.length > COLLAPSE_THRESHOLD;
  const collapsed = isLong && !expanded && !hasSearchMatch;
  const displayContent = collapsed
    ? message.content.slice(0, COLLAPSED_LENGTH) + "…"
    : message.content;

  const segments = useMemo(
    () => (isSystemCollapsed ? [] : splitMessageSegments(displayContent)),
    [displayContent, isSystemCollapsed],
  );

  const compactTime = formatCompactTimestamp(message.ts);
  const fullTime = formatTimestamp(message.ts);

  if (isSystemCollapsed) {
    return (
      <div
        className={cn(
          "group flex min-w-0 items-center justify-between gap-3 rounded-[8px] border border-border/60 bg-chrome/65 px-3.5 py-2 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-inset/60",
          isActive &&
            "border-primary/60 ring-1 ring-primary/65 shadow-[0_0_0_3px_rgba(var(--accent-rgb),0.14)]",
        )}
      >
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronRight className="size-3.5 shrink-0 opacity-65 transition-transform group-hover:translate-x-0.5" />
          <span
            className={cn(
              "shrink-0 font-medium tracking-wide",
              getRoleTone(message.role),
            )}
          >
            {getRoleLabel(message.role, t)}
          </span>
          <span className="truncate text-[11px] text-muted-foreground/80">
            ·{" "}
            {t("sessionManager.systemContextCollapsed", {
              defaultValue: "系统上下文已自动折叠，点击展开",
            })}{" "}
            <span className="tabular-nums opacity-75">
              ({formatCharSize(message.content.length)})
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {compactTime && (
            <span
              className="text-[11px] text-muted-foreground/65 tabular-nums"
              title={fullTime}
            >
              {compactTime}
            </span>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "size-6 rounded-[6px] transition-opacity duration-150",
                  copied
                    ? "bg-primary/15 text-primary opacity-100"
                    : "opacity-0 group-hover:opacity-100",
                )}
                onClick={handleCopyClick}
              >
                {copied ? (
                  <Check className="size-3" />
                ) : (
                  <Copy className="size-3" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {copied
                ? t("common.copied", { defaultValue: "已复制" })
                : t("sessionManager.copyMessage", {
                    defaultValue: "复制内容",
                  })}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group relative min-w-0 rounded-[10px] border px-4 py-3.5 transition-all duration-200",
        isUser
          ? "border-border/75 bg-inset/80 surface-specular"
          : isAssistant
            ? "border-border/60 border-l-2 border-l-primary/70 bg-card/85"
            : "border-border/65 bg-chrome/70",
        isActive &&
          "border-primary/60 ring-1 ring-primary/65 shadow-[0_0_0_3px_rgba(var(--accent-rgb),0.14)]",
      )}
    >
      {/* Message Header */}
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          {isAssistant && (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
              aria-hidden="true"
            />
          )}
          <span
            className={cn(
              "font-semibold tracking-wide",
              getRoleTone(message.role),
            )}
          >
            {getRoleLabel(message.role, t)}
          </span>
          {isAssistant && compactTime && (
            <span
              className="text-[11px] text-muted-foreground/70 tabular-nums"
              title={fullTime}
            >
              · {compactTime}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isAssistant && compactTime && (
            <span
              className="text-[11px] text-muted-foreground/70 tabular-nums"
              title={fullTime}
            >
              {compactTime}
            </span>
          )}

          {isSystemLike && !hasSearchMatch && (
            <button
              type="button"
              aria-expanded={true}
              onClick={() => setExpanded(false)}
              className="inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground"
            >
              <ChevronUp className="size-3" />
              <span>
                {t("sessionManager.collapseContent", {
                  defaultValue: "收起",
                })}
              </span>
            </button>
          )}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "size-6 rounded-[6px] text-muted-foreground transition-all duration-150 hover:text-foreground",
                  copied
                    ? "bg-primary/15 text-primary opacity-100"
                    : "opacity-0 group-hover:opacity-100",
                )}
                onClick={handleCopyClick}
              >
                {copied ? (
                  <Check className="size-3.5" />
                ) : (
                  <Copy className="size-3" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {copied
                ? t("common.copied", { defaultValue: "已复制" })
                : t("sessionManager.copyMessage", {
                    defaultValue: "复制内容",
                  })}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Message Body (Text + Lightweight Fenced Code Blocks) */}
      <div className="min-w-0 space-y-2.5">
        {segments.map((segment, idx) =>
          segment.type === "code" ? (
            <div
              key={idx}
              className="overflow-hidden rounded-[8px] border border-border/75 bg-background/90"
            >
              <div className="flex items-center justify-between border-b border-border/60 bg-chrome/70 px-3 py-1 text-[11px] text-muted-foreground">
                <span className="font-mono text-[11px] opacity-80">
                  {segment.language || "code"}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyCodeBlock(segment.content, idx)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-elevated hover:text-foreground",
                    copiedCodeIdx === idx && "text-primary",
                  )}
                >
                  {copiedCodeIdx === idx ? (
                    <>
                      <Check className="size-3" />
                      <span>
                        {t("common.copied", { defaultValue: "已复制" })}
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      <span>{t("common.copy", { defaultValue: "复制" })}</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto px-3 py-2.5 font-mono text-xs leading-[1.6] text-foreground/90">
                <code>
                  {searchQuery
                    ? highlightText(segment.content, searchQuery)
                    : segment.content}
                </code>
              </pre>
            </div>
          ) : (
            <div
              key={idx}
              className={cn(
                "min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[13px] text-foreground/92",
                isAssistant ? "leading-[1.7]" : "leading-[1.65]",
                isSystemLike &&
                  "text-xs leading-[1.65] text-muted-foreground/90",
              )}
            >
              {searchQuery
                ? highlightText(segment.content, searchQuery)
                : segment.content}
            </div>
          ),
        )}
      </div>

      {isLong && !hasSearchMatch && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-primary transition-opacity hover:underline"
        >
          {expanded ? (
            <>
              <ChevronUp className="size-3.5" />
              {t("sessionManager.collapseContent", {
                defaultValue: "收起",
              })}
            </>
          ) : (
            <>
              <ChevronDown className="size-3.5" />
              {t("sessionManager.expandContent", {
                defaultValue: "展开完整内容",
              })}
              <span className="text-[11px] text-muted-foreground tabular-nums">
                ({formatCharSize(message.content.length)})
              </span>
            </>
          )}
        </button>
      )}
    </div>
  );
});
