"use client";

/**
 * ClarifyingQuestionsCard — Interactive chat card for askClarifyingQuestions tool.
 * Users click radio-style option pills to answer questions about missing
 * project spec fields, then submit all answers as a chat message.
 *
 * State machine: answering → submitted (one-shot, no back navigation).
 */
import React, { useState, useCallback } from "react";
import { useChatAction } from "../ChatActionContext";
import { formatAnswerMessage } from "@/lib/ai/tools/clarifying-tools";
import type { ClarifyingQuestion } from "@/lib/ai/tools/clarifying-tools";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface ClarifyingQuestionsOutput {
  questions: Array<{
    id: string;
    text: string;
    type: "single_select" | "text_input";
    options: Array<{
      label: string;
      value: string;
      allowInput?: boolean;
    }>;
    required: boolean;
    field: string;
  }>;
}

type CardState = "answering" | "submitting" | "submitted" | "error";

function QuestionItem({
  question,
  selectedValue,
  customText,
  onSelect,
  onCustomTextChange,
  disabled,
}: {
  question: ClarifyingQuestionsOutput["questions"][number];
  selectedValue: string | undefined;
  customText: string;
  onSelect: (questionId: string, value: string) => void;
  onCustomTextChange: (questionId: string, text: string) => void;
  disabled: boolean;
}): React.ReactElement {
  const isCustomSelected = selectedValue !== undefined
    && question.options.some((o) => o.allowInput && o.value === selectedValue);

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-1.5">
        <span className="text-sm text-[--ink]">{question.text}</span>
        {question.required && (
          <span className="text-[--warn] text-xs shrink-0">*</span>
        )}
      </div>

      {question.type === "single_select" ? (
        <div className="flex flex-wrap gap-1.5">
          {question.options.map((option) => {
            const isSelected = selectedValue === option.value;
            return (
              <button
                key={option.value}
                onClick={() => onSelect(question.id, option.value)}
                disabled={disabled}
                className={`
                  px-3 py-1.5 rounded-full text-xs font-medium transition-colors
                  ${isSelected
                    ? "bg-[--rim] text-[--ink] border border-[--rim]"
                    : "bg-[--bg-near] text-[--ink] border border-[--rim]/30 hover:border-[--rim]/50 hover:bg-[--bg-near]"
                  }
                  ${disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}
                `}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : (
        <input
          type="text"
          value={customText}
          onChange={(e) => {
            onCustomTextChange(question.id, e.target.value);
            onSelect(question.id, e.target.value);
          }}
          disabled={disabled}
          placeholder="Type your answer..."
          className="w-full rounded-lg border border-[--rim]/30 bg-[--bg-near] px-3 py-2 text-xs text-[--ink] placeholder-[--ink-2] focus:border-[--rim] focus:outline-none disabled:opacity-60"
        />
      )}

      {/* Custom text input for allowInput options */}
      {isCustomSelected && (
        <input
          type="text"
          value={customText}
          onChange={(e) => onCustomTextChange(question.id, e.target.value)}
          disabled={disabled}
          placeholder="Enter custom value..."
          className="w-full rounded-lg border border-[--rim]/30 bg-[--bg-near] px-3 py-2 text-xs text-[--ink] placeholder-[--ink-2] focus:border-[--rim] focus:outline-none disabled:opacity-60"
        />
      )}
    </div>
  );
}

export function ClarifyingQuestionsCard({ data }: { data: ClarifyingQuestionsOutput }): React.ReactElement {
  const [state, setState] = useState<CardState>("answering");
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const chatAction = useChatAction();

  const handleSelect = useCallback((questionId: string, value: string): void => {
    setSelections((prev) => ({ ...prev, [questionId]: value }));
  }, []);

  const handleCustomTextChange = useCallback((questionId: string, text: string): void => {
    setCustomTexts((prev) => ({ ...prev, [questionId]: text }));
  }, []);

  const getEffectiveAnswer = useCallback((question: ClarifyingQuestionsOutput["questions"][number]): string | undefined => {
    const selected = selections[question.id];
    if (!selected) return undefined;

    const option = question.options.find((o) => o.value === selected);
    if (option?.allowInput && customTexts[question.id]) {
      return customTexts[question.id];
    }
    return selected;
  }, [selections, customTexts]);

  const requiredUnanswered = data.questions
    .filter((q) => q.required)
    .filter((q) => !getEffectiveAnswer(q));

  const canSubmit = state === "answering" && requiredUnanswered.length === 0;

  const handleSubmit = useCallback(async (): Promise<void> => {
    if (!canSubmit) return;

    const effectiveAnswers: Record<string, string> = {};
    for (const q of data.questions) {
      const answer = getEffectiveAnswer(q);
      if (answer) {
        effectiveAnswers[q.id] = answer;
      }
    }

    const message = formatAnswerMessage(
      effectiveAnswers,
      data.questions as ClarifyingQuestion[],
    );

    if (!chatAction) {
      setErrorMsg("Chat context unavailable — please type your answers in the chat input instead.");
      setState("error");
      return;
    }

    setState("submitting");
    try {
      await chatAction.sendMessage(message);
      setState("submitted");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send answers");
      setState("error");
    }
  }, [canSubmit, data.questions, getEffectiveAnswer, chatAction]);

  const isDisabled = state !== "answering";

  if (data.questions.length === 0) {
    return (
      <ToolCardShell toolName="askClarifyingQuestions" status="ok">
        <p className="text-sm text-[--ok]">All required information has been captured. No clarifying questions needed.</p>
      </ToolCardShell>
    );
  }

  return (
    <ToolCardShell toolName="askClarifyingQuestions">
      <div className="space-y-3">
        <div className="rounded-lg border border-[--rim]/30 bg-[--bg-near]/50 p-3">
          <h4 className="text-sm font-semibold text-[--rim] mb-3">
            Clarifying Questions
            {state === "submitted" && (
              <span className="ml-2 text-xs font-normal text-[--ok]">Submitted</span>
            )}
          </h4>

          <div className="space-y-4">
            {data.questions.map((question) => (
              <QuestionItem
                key={question.id}
                question={question}
                selectedValue={selections[question.id]}
                customText={customTexts[question.id] ?? ""}
                onSelect={handleSelect}
                onCustomTextChange={handleCustomTextChange}
                disabled={isDisabled}
              />
            ))}
          </div>
        </div>

        {/* Submit button */}
        {state === "answering" && (
          <button
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={`
              w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors
              ${canSubmit
                ? "bg-[--rim] text-[--ink] hover:bg-[--rim]/90"
                : "bg-[--bg-near] text-[--ink-2] cursor-not-allowed"
              }
            `}
          >
            Submit Answers
            {requiredUnanswered.length > 0 && (
              <span className="ml-1 text-xs opacity-70">
                ({requiredUnanswered.length} required remaining)
              </span>
            )}
          </button>
        )}

        {/* Submitting state */}
        {state === "submitting" && (
          <div className="flex items-center gap-2 text-sm text-[--rim]">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[--rim]" />
            Sending answers...
          </div>
        )}

        {/* Submitted state */}
        {state === "submitted" && (
          <div className="rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-2.5">
            <p className="text-xs text-[--ok]">
              Answers submitted. The assistant is processing your responses.
            </p>
          </div>
        )}

        {/* Error state */}
        {state === "error" && errorMsg && (
          <div className="rounded-lg border border-[--fault]/30 bg-[--fault]/10 p-2.5">
            <p className="text-xs text-[--fault]">{errorMsg}</p>
          </div>
        )}
      </div>
    </ToolCardShell>
  );
}
