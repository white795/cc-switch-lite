import { List, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

interface TocItem {
  index: number;
  preview: string;
  ts?: number;
}

interface SessionTocSidebarProps {
  items: TocItem[];
  onItemClick: (index: number) => void;
  activeIndex?: number | null;
  onOpenOverview?: () => void;
}

export function SessionTocSidebar({
  items,
  onItemClick,
  activeIndex,
  onOpenOverview,
}: SessionTocSidebarProps) {
  const { t } = useTranslation();
  if (items.length <= 2) return null;

  return (
    <aside
      aria-label={t("sessionManager.tocTitle")}
      className="hidden w-11 shrink-0 select-none flex-col items-center py-4 md:flex"
    >
      <ScrollArea className="w-full flex-1 min-h-0">
        <div className="flex flex-col items-center gap-1.5 px-1">
          {items.map((item, tocIndex) => {
            const isCurrent = activeIndex === item.index;
            return (
              <Tooltip key={item.index} delayDuration={120}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => onItemClick(item.index)}
                    aria-label={`#${tocIndex + 1} ${item.preview}`}
                    className={cn(
                      "relative flex h-6 w-6 items-center justify-center rounded-full border text-[11px] tabular-nums transition-all duration-150 active:scale-[0.94]",
                      isCurrent
                        ? "border-border/85 bg-elevated font-semibold text-foreground shadow-sm"
                        : "border-transparent font-medium text-muted-foreground/65 hover:bg-elevated/60 hover:text-foreground",
                    )}
                  >
                    {isCurrent && (
                      <span
                        className="absolute -left-2 h-1 w-1 rounded-full bg-primary shadow-[0_0_6px_rgba(var(--accent-rgb),0.75)]"
                        aria-hidden="true"
                      />
                    )}
                    {tocIndex + 1}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="left" className="max-w-[240px]">
                  <p className="mb-1 text-[11px] font-medium text-primary tabular-nums">
                    #{String(tocIndex + 1).padStart(2, "0")}
                  </p>
                  <p className="line-clamp-4 text-xs leading-relaxed">
                    {item.preview}
                  </p>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </ScrollArea>

      {onOpenOverview && (
        <div className="pt-2">
          <Tooltip delayDuration={120}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onOpenOverview}
                aria-label={t("sessionManager.tocTitle")}
                className="flex h-6 w-6 items-center justify-center rounded-[6px] text-muted-foreground/65 transition-colors hover:bg-elevated/70 hover:text-foreground"
              >
                <List className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left">
              {t("sessionManager.tocTitle")} ({items.length})
            </TooltipContent>
          </Tooltip>
        </div>
      )}
    </aside>
  );
}

interface SessionTocDialogProps {
  items: TocItem[];
  onItemClick: (index: number) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SessionTocDialog({
  items,
  onItemClick,
  open,
  onOpenChange,
}: SessionTocDialogProps) {
  const { t } = useTranslation();
  if (items.length <= 2) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button
          size="icon"
          variant="outline"
          className="fixed bottom-12 right-4 z-30 size-9 rounded-full border-border bg-elevated/95 shadow-xl backdrop-blur-md md:hidden"
        >
          <List className="size-4 text-primary" />
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex max-h-[70vh] max-w-md flex-col gap-0 p-0"
        zIndex="alert"
        onInteractOutside={() => onOpenChange(false)}
        onEscapeKeyDown={() => onOpenChange(false)}
      >
        <DialogHeader className="relative border-b border-border px-4 py-3">
          <DialogTitle className="flex items-center gap-2 text-[13px] font-semibold">
            <List className="size-4 text-primary" />
            {t("sessionManager.tocTitle")}
            <span className="ml-1 font-mono text-xs font-normal text-muted-foreground tabular-nums">
              ({items.length})
            </span>
          </DialogTitle>
          <DialogClose
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-control p-1.5 transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
            aria-label={t("common.close")}
          >
            <X className="size-4 text-muted-foreground" />
          </DialogClose>
        </DialogHeader>
        <div className="max-h-[calc(70vh-72px)] overflow-y-auto">
          <div className="space-y-1 p-3 pb-4">
            {items.map((item, tocIndex) => (
              <button
                key={item.index}
                type="button"
                onClick={() => onItemClick(item.index)}
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-control px-3 py-2 text-left text-xs transition-colors",
                  "text-foreground/90 hover:bg-elevated",
                  "focus:outline-none focus:ring-1 focus:ring-primary/50",
                )}
              >
                <span className="mt-0.5 shrink-0 rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary tabular-nums">
                  {String(tocIndex + 1).padStart(2, "0")}
                </span>
                <span className="line-clamp-2 leading-relaxed">
                  {item.preview}
                </span>
              </button>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
