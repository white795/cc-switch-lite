import React from "react";
import { useTranslation } from "react-i18next";
import { Edit3, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Prompt } from "@/lib/api";
import PromptToggle from "./PromptToggle";

interface PromptListItemProps {
  id: string;
  prompt: Prompt;
  onToggle: (id: string, enabled: boolean) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  disabled?: boolean;
  deleteDisabled?: boolean;
  deleteTitle?: string;
}

const PromptListItem: React.FC<PromptListItemProps> = ({
  id,
  prompt,
  onToggle,
  onEdit,
  onDelete,
  disabled = false,
  deleteDisabled = false,
  deleteTitle,
}) => {
  const { t } = useTranslation();

  const enabled = prompt.enabled === true;

  return (
    <div
      className={`surface-card group relative overflow-hidden rounded-card px-4 py-3.5 transition-all duration-200 hover:border-foreground/15 hover:bg-elevated/35 ${
        enabled
          ? "border-primary/40 shadow-[var(--specular-top),0_8px_24px_-12px_rgba(0,0,0,0.45)]"
          : ""
      }`}
    >
      {enabled && (
        <>
          <span
            className="pointer-events-none absolute bottom-0 left-0 top-0 w-[2px] bg-primary shadow-[0_0_8px_rgba(var(--accent-rgb),0.55)]"
            aria-hidden="true"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-primary/[0.07] via-primary/[0.02] to-transparent" />
        </>
      )}
      <div className="relative flex items-center gap-3.5">
        {/* Toggle 开关 */}
        <div className="flex-shrink-0">
          <PromptToggle
            enabled={enabled}
            onChange={(newEnabled) => onToggle(id, newEnabled)}
            disabled={disabled}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[13px] font-semibold text-foreground">
              {prompt.name}
            </h3>
            {enabled && (
              <span className="led-dot !h-[5px] !w-[5px]" aria-hidden="true" />
            )}
          </div>
          {prompt.description && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {prompt.description}
            </p>
          )}
        </div>

        <div className="flex flex-shrink-0 items-center gap-1 opacity-45 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onEdit(id)}
            disabled={disabled}
            className="h-7 w-7 disabled:opacity-100"
            title={t("common.edit")}
          >
            <Edit3 size={13} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onDelete(id)}
            disabled={disabled || deleteDisabled}
            className="h-7 w-7 hover:bg-destructive/12 hover:text-destructive disabled:opacity-100"
            title={deleteTitle ?? t("common.delete")}
          >
            <Trash2 size={13} />
          </Button>
        </div>
      </div>
    </div>
  );
};

export default PromptListItem;
