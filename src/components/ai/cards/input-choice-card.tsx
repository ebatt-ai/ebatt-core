"use client";

/**
 * InputChoiceCard — Interactive chat card for requestStructuredInput tool (choice mode).
 * Renders clickable option pills for single-select or multi-select choices.
 *
 * State machine: selecting → submitted (two states, no async operation).
 * Single select: click option → highlight → auto-submit (unless allowCustomInput → show text input + Submit).
 * Multi select: toggle options → explicit Submit button.
 */
import React, { useState, useCallback } from "react";
import { useChatAction } from "../ChatActionContext";
import { formatChoiceMessage } from "@/lib/ai/tools/input-tools";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface InputChoiceOutput {
  mode: "choice" | "fields";
  title: string;
  description?: string;
  choices?: Array<{
    label: string;
    value: string;
    description?: string;
    allowCustomInput?: boolean;
  }>;
  multiSelect?: boolean;
}

type CardState = "selecting" | "submitted";

export function InputChoiceCard({ data }: { data: InputChoiceOutput }): React.ReactElement {
  const [state, setState] = useState<CardState>("selecting");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({});

  const chatAction = useChatAction();

  const choices = data.choices ?? [];
  const isMulti = data.multiSelect === true;

  const submitSelection = useCallback((values: string[]): void => {
    if (!chatAction) return;

    // Replace values with custom text where applicable
    const finalValues = values.map((v) => {
      const choice = choices.find((c) => c.value === v);
      if (choice?.allowCustomInput && customTexts[v]) {
        return customTexts[v];
      }
      return v;
    });

    const message = formatChoiceMessage(data.title, finalValues);
    setState("submitted");
    chatAction.sendMessage(message);
  }, [chatAction, choices, customTexts, data.title]);

  const handleClick = useCallback((value: string): void => {
    if (state !== "selecting") return;

    if (isMulti) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(value)) {
          next.delete(value);
        } else {
          next.add(value);
        }
        return next;
      });
    } else {
      // Single select: auto-submit unless option allows custom input
      setSelected(new Set([value]));
      const choice = choices.find((c) => c.value === value);
      if (!choice?.allowCustomInput) {
        submitSelection([value]);
      }
    }
  }, [state, isMulti, submitSelection]);

  const handleCustomTextChange = useCallback((value: string, text: string): void => {
    setCustomTexts((prev) => ({ ...prev, [value]: text }));
  }, []);

  const handleMultiSubmit = useCallback((): void => {
    if (selected.size === 0) return;
    submitSelection(Array.from(selected));
  }, [selected, submitSelection]);

  const isDisabled = state !== "selecting";

  if (choices.length === 0) {
    return (
      <ToolCardShell toolName="requestStructuredInput">
        <p className="text-sm text-[--ink-2]">No options available.</p>
      </ToolCardShell>
    );
  }

  return (
    <ToolCardShell toolName="requestStructuredInput">
      <div className="space-y-3">
        <div>
          <h4 className="text-sm font-semibold text-[--rim]">
            {data.title}
            {state === "submitted" && (
              <span className="ml-2 text-xs font-normal text-[--ok]">Selected</span>
            )}
          </h4>
          {data.description && (
            <p className="text-xs text-[--ink-2] mt-1">{data.description}</p>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {choices.map((choice) => {
            const isSelected = selected.has(choice.value);
            return (
              <div key={choice.value} className="flex flex-col gap-1">
                <button
                  onClick={() => handleClick(choice.value)}
                  disabled={isDisabled}
                  className={`
                    px-3 py-1.5 rounded-full text-xs font-medium transition-colors text-left
                    ${isSelected
                      ? "bg-[--rim] text-[--ink] border border-[--rim]"
                      : isDisabled
                        ? "bg-[--bg-near] text-[--ink-2] border border-[--rim]/30 opacity-60"
                        : "bg-[--bg-near] text-[--ink] border border-[--rim]/30 hover:border-[--rim]/50 hover:bg-[--bg-near] cursor-pointer"
                    }
                  `}
                >
                  {choice.label}
                </button>
                {choice.description && !isDisabled && (
                  <span className="text-[10px] text-[--ink-2] pl-2">{choice.description}</span>
                )}
                {/* Custom text input for allowCustomInput options */}
                {isSelected && choice.allowCustomInput && !isDisabled && (
                  <input
                    type="text"
                    value={customTexts[choice.value] ?? ""}
                    onChange={(e) => handleCustomTextChange(choice.value, e.target.value)}
                    placeholder="Enter custom value..."
                    className="rounded-lg border border-[--rim]/30 bg-[--bg-near] px-3 py-1.5 text-xs text-[--ink] placeholder-[--ink-2] focus:border-[--rim] focus:outline-none"
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* Multi-select submit button */}
        {isMulti && state === "selecting" && (
          <button
            onClick={handleMultiSubmit}
            disabled={selected.size === 0}
            className={`
              w-full rounded-lg px-4 py-2 text-sm font-medium transition-colors
              ${selected.size > 0
                ? "bg-[--rim] text-[--ink] hover:bg-[--rim]/80"
                : "bg-[--bg-near] text-[--ink-2] cursor-not-allowed"
              }
            `}
          >
            Confirm Selection ({selected.size} chosen)
          </button>
        )}

        {/* Single-select + allowCustomInput submit button */}
        {!isMulti && state === "selecting" && selected.size > 0 && choices.some((c) => c.value === Array.from(selected)[0] && c.allowCustomInput) && (
          <button
            onClick={() => submitSelection(Array.from(selected))}
            className="w-full rounded-lg px-4 py-2 text-sm font-medium transition-colors bg-[--rim] text-[--ink] hover:bg-[--rim]/80"
          >
            Submit
          </button>
        )}

        {/* Submitted state */}
        {state === "submitted" && (
          <div className="rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-2">
            <p className="text-xs text-[--ok]">
              Selection submitted. The assistant is processing your choice.
            </p>
          </div>
        )}
      </div>
    </ToolCardShell>
  );
}
