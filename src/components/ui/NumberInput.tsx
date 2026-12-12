import React from "react";

type NumberInputVariant = "default" | "error" | "disabled";

interface NumberInputProps {
  variant?: NumberInputVariant;
  value: number | "";
  onChange: (n: number | "") => void;
  placeholder?: string;
  suffix?: string;
  error?: string;
  id: string;
  name: string;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
}

// pr-12 = 48px — covers common numeric units (Ah, V, °C, %)
const SUFFIX_PADDING = "pr-12";

export function NumberInput({
  variant = "default",
  value,
  onChange,
  placeholder,
  suffix,
  error,
  id,
  name,
  min,
  max,
  step,
  className = "",
}: NumberInputProps) {
  const hasError = variant === "error" || Boolean(error);
  const isDisabled = variant === "disabled";
  const errorId = `${id}-error`;

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    if (raw === "") {
      onChange("");
    } else {
      const parsed = Number(raw);
      onChange(isNaN(parsed) ? "" : parsed);
    }
  }

  return (
    <div className="flex flex-col">
      <div className="relative">
        <input
          id={id}
          name={name}
          type="number"
          inputMode="decimal"
          value={value}
          onChange={handleChange}
          placeholder={placeholder}
          disabled={isDisabled}
          min={min}
          max={max}
          step={step}
          aria-invalid={hasError ? "true" : undefined}
          aria-describedby={hasError ? errorId : undefined}
          className={[
            "w-full min-h-[44px] px-3 bg-surface border text-ink font-mono tabular-nums text-right rounded-sm",
            "transition-colors placeholder:text-ink-4",
            "focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 focus-visible:outline-none",
            hasError ? "border-fault" : "border-rim-hair",
            isDisabled ? "opacity-50 cursor-not-allowed" : "",
            suffix ? SUFFIX_PADDING : "",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
        />
        {suffix && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3 font-mono text-sm pointer-events-none">
            {suffix}
          </span>
        )}
      </div>
      {hasError && error && (
        <span id={errorId} className="text-fault text-sm mt-1">
          {error}
        </span>
      )}
    </div>
  );
}
