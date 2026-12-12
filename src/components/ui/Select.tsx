import React from "react";
import { fieldClassName } from "./control-classes";

type SelectVariant = "default" | "error" | "disabled";

interface SelectOption {
  label: string;
  value: string;
}

interface SelectProps {
  variant?: SelectVariant;
  value: string;
  onChange: (v: string) => void;
  options: SelectOption[];
  placeholder?: string;
  error?: string;
  id: string;
  name: string;
  className?: string;
}

export function Select({
  variant = "default",
  value,
  onChange,
  options,
  placeholder,
  error,
  id,
  name,
  className = "",
}: SelectProps) {
  const hasError = variant === "error" || Boolean(error);
  const isDisabled = variant === "disabled";
  const errorId = `${id}-error`;

  return (
    <div className="flex flex-col">
      <div className="relative">
        <select
          id={id}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={isDisabled}
          aria-invalid={hasError ? "true" : undefined}
          aria-describedby={hasError ? errorId : undefined}
          className={[
            fieldClassName({ invalid: hasError }),
            "pr-10 appearance-none",
            isDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {placeholder && (
            <option value="" disabled hidden>
              {placeholder}
            </option>
          )}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {/* Monospace chevron glyph — CSS pseudo via sibling span, no SVG */}
        <span
          aria-hidden="true"
          className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 font-mono pointer-events-none select-none"
        >
          ▾
        </span>
      </div>
      {hasError && error && (
        <span id={errorId} className="text-fault text-sm mt-1">
          {error}
        </span>
      )}
    </div>
  );
}
