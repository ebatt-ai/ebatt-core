"use client";

/**
 * SuggestedActionsCard — Interactive chat card for suggestNextActions tool.
 * Renders 2-4 contextual follow-up action buttons after a tool result.
 *
 * State: one-shot — all buttons disable after any click.
 * Message actions: injects text into chat via useChatAction().
 * URL actions: opens target page in new tab via window.open().
 */
import React, { useState, useCallback } from "react";
import { useChatAction } from "../ChatActionContext";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface SuggestedActionsOutput {
  context: string;
  actions: Array<{
    id: string;
    label: string;
    message?: string;
    href?: string;
    variant?: "primary" | "secondary" | "outline";
    icon?: string;
  }>;
}

/** Map variant name to cosmic token classes. */
export function getVariantClasses(
  variant: string | undefined,
  disabled: boolean,
): string {
  if (disabled) {
    return "bg-[--bg-near]/50 text-[--ink-2] border border-[--rim]/20 cursor-not-allowed opacity-60";
  }

  switch (variant) {
    case "primary":
      return "bg-[--rim] text-white border border-[--rim] hover:bg-[--rim]/80 cursor-pointer";
    case "outline":
      return "bg-transparent text-[--ink-2] border border-[--rim]/30 hover:border-[--rim] hover:text-[--rim] cursor-pointer";
    case "secondary":
    default:
      return "bg-[--bg-near] text-[--ink-2] border border-[--rim]/30 hover:border-[--rim]/60 hover:bg-[--bg-near] cursor-pointer";
  }
}

export function SuggestedActionsCard({ data }: { data: SuggestedActionsOutput }): React.ReactElement {
  const [clicked, setClicked] = useState(false);

  const chatAction = useChatAction();

  const handleClick = useCallback((action: SuggestedActionsOutput["actions"][0]): void => {
    if (clicked) return;
    setClicked(true);

    if (action.href) {
      window.open(action.href, "_blank");
      return;
    }

    if (action.message && chatAction) {
      chatAction.sendMessage(action.message);
    }
  }, [clicked, chatAction]);

  const actions = data.actions ?? [];

  if (actions.length === 0) {
    return (
      <ToolCardShell toolName="suggestNextActions" status="ok">
        <div className="rounded-lg border border-[--rim]/20 bg-[--bg-near]/50 p-3">
          <p className="text-sm text-[--ink-2]">No actions available.</p>
        </div>
      </ToolCardShell>
    );
  }

  return (
    <ToolCardShell toolName="suggestNextActions" status="ok">
    <div className="rounded-lg border border-[--rim]/20 bg-[--bg-near]/30 p-3 space-y-2">
      {data.context && (
        <p className="text-xs text-[--ink-2]">{data.context}</p>
      )}

      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <button
            key={action.id}
            onClick={() => handleClick(action)}
            disabled={clicked}
            className={`
              px-3 py-1.5 rounded-lg text-xs font-medium transition-colors
              ${getVariantClasses(action.variant, clicked)}
            `}
          >
            {action.label}
          </button>
        ))}
      </div>

      {clicked && (
        <p className="text-[10px] text-[--ink-2]">Action selected.</p>
      )}
    </div>
    </ToolCardShell>
  );
}
