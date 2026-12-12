"use client";
/**
 * ChipListInput — tag-style multi-string controlled input (EBATT-231 Sprint 5, spec §5).
 * Enter or comma adds a chip after optional validateChip + transform.
 * Backspace on empty input removes the last chip. × button removes a specific chip.
 */
import React, { useState } from "react";

export interface ChipListInputProps {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  validateChip?: (chip: string) => string | null;
  transform?: "upper" | "lower";
  disabled?: boolean;
  ariaLabel?: string;
}

export default function ChipListInput(props: ChipListInputProps): React.ReactElement {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  function tryAdd(raw: string): void {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const transformed =
      props.transform === "upper"
        ? trimmed.toUpperCase()
        : props.transform === "lower"
        ? trimmed.toLowerCase()
        : trimmed;
    const validationError = props.validateChip?.(transformed) ?? null;
    if (validationError) {
      setError(validationError);
      return;
    }
    if (props.value.includes(transformed)) {
      setDraft("");
      return;
    }
    props.onChange([...props.value, transformed]);
    setDraft("");
    setError(null);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (props.disabled) return;
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      tryAdd(draft);
    } else if (e.key === "Backspace" && draft === "" && props.value.length > 0) {
      props.onChange(props.value.slice(0, -1));
    }
  }

  function removeChip(idx: number): void {
    if (props.disabled) return;
    props.onChange(props.value.filter((_, i) => i !== idx));
  }

  return (
    <div>
      <div className="flex flex-wrap gap-1.5 rounded bg-slate-800 border border-slate-700 px-2 py-1.5 min-h-[36px]">
        {props.value.map((chip, idx) => (
          <span
            key={`${chip}-${idx}`}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600/30 text-blue-200 text-xs"
          >
            {chip}
            {!props.disabled && (
              <button
                type="button"
                onClick={() => removeChip(idx)}
                aria-label={`Remove ${chip}`}
                className="text-blue-300 hover:text-white"
              >
                ×
              </button>
            )}
          </span>
        ))}
        <input
          type="text"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onKeyDown={handleKeyDown}
          placeholder={props.placeholder}
          disabled={props.disabled}
          aria-label={props.ariaLabel}
          className="flex-1 min-w-[60px] bg-transparent text-white text-sm outline-none disabled:opacity-50"
        />
      </div>
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
    </div>
  );
}
