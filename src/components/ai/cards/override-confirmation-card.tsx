"use client";

import React, { useState } from "react";
import { useChatAction } from "../ChatActionContext";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import {
  OVERRIDE_LABELS, confirmChoices, shownValue, type NeedsConfirmation,
} from "@/lib/ai/tools/held-input-model-facing";

/**
 * EBATT-559 (#1239 part 3): in a project chat a sizing tool did not compute because a value the model
 * passed differs from the project's saved sizing basis. Each button sends a USER message, which is
 * the explicit agreement the model needs. The card never calls a tool itself.
 */
export function OverrideConfirmationCard({
  data,
  hasLaterUserTurn = false,
}: {
  data: NeedsConfirmation;
  /**
   * EBATT-972: a later user turn exists in the loaded conversation, so this
   * card's turn has already been answered (e.g. after a reload). Additive to the
   * no-provider guard so a card outside a provider stays disabled too.
   */
  hasLaterUserTurn?: boolean;
}): React.ReactElement {
  const chatAction = useChatAction();
  const [sent, setSent] = useState<string | null>(null);
  const { use, keep } = confirmChoices(data.overrides);
  const answered = sent !== null || hasLaterUserTurn;
  const disabled = !chatAction || answered;
  const send = (text: string): void => {
    if (disabled || !chatAction) return;
    setSent(text);
    void chatAction.sendMessage(text);
  };
  const button = (testId: string, text: string): React.ReactElement => (
    <button type="button" data-testid={testId} disabled={disabled} onClick={() => send(text)}
      className="w-full whitespace-normal break-words rounded-lg px-4 py-2 text-left text-sm font-medium transition-colors bg-[--rim] text-[--ink] hover:bg-[--rim]/80 disabled:opacity-50">
      {text}
    </button>
  );
  return (
    <ToolCardShell toolName="Project value check" status={answered ? "idle" : "warn"} kicker={answered ? "Answered" : "Not calculated"} testIdPrefix="override-confirmation"
      actions={<div className="flex flex-col gap-2">{button("override-confirm-use", use)}{button("override-confirm-keep", keep)}</div>}>
      <div data-testid="override-confirmation-card" data-answered={answered ? "true" : "false"}>
        <p className="text-sm text-[--ink]">
          {answered
            ? "A later message was sent after this value check, so these options are no longer active."
            : "This differs from the project's saved value. Which should this calculation use?"}
        </p>
        <table className="mt-2 w-full table-fixed text-xs">
          <thead><tr><th className="text-left">Value</th><th className="text-left">Project</th><th className="text-left">This calculation</th></tr></thead>
          <tbody>
            {data.overrides.map((o) => (
              <tr key={o.key} data-testid={`override-row-${o.key}`}>
                <td className="break-words">{OVERRIDE_LABELS[o.key]?.[0] ?? o.key}</td>
                <td className="break-words">{shownValue(o.key, o.project)}</td>
                <td className="break-words">{shownValue(o.key, o.proposed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ToolCardShell>
  );
}
