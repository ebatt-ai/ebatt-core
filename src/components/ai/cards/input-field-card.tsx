"use client";

/**
 * InputFieldCard — Interactive chat card for requestStructuredInput tool (fields mode).
 * Renders a labeled form with number/text/select fields, units, and validation.
 *
 * State machine: editing → submitted (two states, no async operation).
 * On submit, field values are formatted and injected into chat via ChatActionContext.
 */
import React, { useState, useCallback } from "react";
import { useChatAction } from "../ChatActionContext";
import { formatFieldMessage } from "@/lib/ai/tools/input-tools";
import type { FieldSpec } from "@/lib/ai/tools/input-tools";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface InputFieldOutput {
  mode: "fields";
  title: string;
  description?: string;
  fields?: FieldSpec[];
  /** EBATT-542: fields the tool removed because the project already holds them. */
  heldFromProject?: Array<{ id: string; label: string; value: string }>;
}

type CardState = "editing" | "submitted";

/** Validate a single field value. Returns error message or null. */
export function validateField(
  field: FieldSpec,
  value: string,
): string | null {
  if (field.required && value.trim() === "") {
    return `${field.label} is required`;
  }
  if (field.type === "number" && value.trim() !== "") {
    const num = Number(value);
    if (isNaN(num)) {
      return `${field.label} must be a number`;
    }
    if (field.min !== undefined && num < Number(field.min)) {
      return `${field.label} must be at least ${field.min}`;
    }
    if (field.max !== undefined && num > Number(field.max)) {
      return `${field.label} must be at most ${field.max}`;
    }
  }
  return null;
}

/** Build initial values map from field defaults. */
export function buildInitialValues(
  fields: FieldSpec[],
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    values[field.id] = field.defaultValue ?? "";
  }
  return values;
}

/** EBATT-542: "Label: value" for each value taken from the project. */
export function heldLines(data: InputFieldOutput): string[] {
  return (data.heldFromProject ?? []).map((h) => `${h.label}: ${h.value}`);
}

/** Read-only list of values the card did not ask for because the project holds them. */
function HeldFromProject({ lines }: { lines: string[] }): React.ReactElement | null {
  if (lines.length === 0) return null;
  return (
    <div data-testid="held-from-project" className="rounded border border-[--rim]/20 p-2 text-xs text-[--ink-2]">
      <p className="font-medium text-[--ink]">From the project</p>
      <ul className="mt-1 space-y-0.5">
        {lines.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </div>
  );
}

export function InputFieldCard({ data }: { data: InputFieldOutput }): React.ReactElement {
  const fields = data.fields ?? [];
  const held = heldLines(data);

  const [state, setState] = useState<CardState>("editing");
  const [values, setValues] = useState<Record<string, string>>(
    () => buildInitialValues(fields),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const chatAction = useChatAction();

  const handleChange = useCallback((id: string, value: string): void => {
    setValues((prev) => ({ ...prev, [id]: value }));
    // Clear error on change
    setErrors((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const handleSubmit = useCallback((): void => {
    if (!chatAction) return;

    // Validate all fields
    const newErrors: Record<string, string> = {};
    for (const field of fields) {
      const error = validateField(field, values[field.id] ?? "");
      if (error) {
        newErrors[field.id] = error;
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    // Build message from filled fields
    const filledFields = fields.map((f) => ({
      label: f.label,
      value: values[f.id] ?? "",
      unit: f.unit,
    }));

    const message = formatFieldMessage(data.title, filledFields);
    setState("submitted");
    chatAction.sendMessage(message);
  }, [chatAction, fields, values, data.title]);

  const isDisabled = state !== "editing";

  if (fields.length === 0) {
    return (
      <ToolCardShell toolName="requestStructuredInput">
        {held.length > 0 ? (
          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-[--rim]">{data.title}</h4>
            <HeldFromProject lines={held} />
          </div>
        ) : (
          <p className="text-sm text-[--ink-2]">No fields to display.</p>
        )}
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
              <span className="ml-2 text-xs font-normal text-[--ok]">Submitted</span>
            )}
          </h4>
          {data.description && (
            <p className="text-xs text-[--ink-2] mt-1">{data.description}</p>
          )}
        </div>

        <HeldFromProject lines={held} />

        <div className="space-y-2.5">
          {fields.map((field) => (
            <FieldRow
              key={field.id}
              field={field}
              value={values[field.id] ?? ""}
              error={errors[field.id]}
              disabled={isDisabled}
              onChange={(v) => handleChange(field.id, v)}
            />
          ))}
        </div>

        {/* Submit button */}
        {state === "editing" && (
          <button
            onClick={handleSubmit}
            className="w-full rounded-lg px-4 py-2 text-sm font-medium transition-colors bg-[--rim] text-[--ink] hover:bg-[--rim]/80"
          >
            Submit Parameters
          </button>
        )}

        {/* Submitted state */}
        {state === "submitted" && (
          <div className="rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-2">
            <p className="text-xs text-[--ok]">
              Parameters submitted. The assistant is processing your input.
            </p>
          </div>
        )}
      </div>
    </ToolCardShell>
  );
}

/** Render a single form field row. */
function FieldRow({
  field,
  value,
  error,
  disabled,
  onChange,
}: {
  field: FieldSpec;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}): React.ReactElement {
  const inputBase =
    "rounded-lg border bg-[--bg-near] px-3 py-1.5 text-xs text-[--ink] placeholder-[--ink-2] focus:outline-none";
  const inputBorder = error
    ? "border-[--fault] focus:border-[--fault]"
    : "border-[--rim]/30 focus:border-[--rim]";

  return (
    <div className="space-y-0.5">
      <label className="flex items-center gap-1 text-xs font-medium text-[--ink]">
        {field.label}
        {field.required && <span className="text-[--fault]">*</span>}
        {field.unit && (
          <span className="text-[--ink-2] font-normal">({field.unit})</span>
        )}
      </label>

      <div className="flex items-center gap-1.5">
        {field.type === "select" ? (
          <select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled}
            className={`${inputBase} ${inputBorder} flex-1 ${disabled ? "opacity-60" : ""}`}
          >
            <option value="">{field.placeholder ?? "Select..."}</option>
            {(field.options ?? []).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            type={field.type === "number" ? "number" : "text"}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled}
            placeholder={field.placeholder}
            min={field.type === "number" && field.min ? field.min : undefined}
            max={field.type === "number" && field.max ? field.max : undefined}
            step={field.type === "number" && field.step ? field.step : undefined}
            className={`${inputBase} ${inputBorder} flex-1 ${disabled ? "opacity-60" : ""}`}
          />
        )}
      </div>

      {error && (
        <p className="text-[10px] text-[--fault]">{error}</p>
      )}
      {!error && field.validationHint && !disabled && (
        <p className="text-[10px] text-[--ink-2]">{field.validationHint}</p>
      )}
    </div>
  );
}
