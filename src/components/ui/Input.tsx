import React, { ReactNode } from "react";
import { fieldClassName } from "./control-classes";

type InputVariant = "default" | "error" | "disabled";

interface InputProps {
  variant?: InputVariant;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  suffix?: ReactNode;
  error?: string;
  id: string;
  name: string;
  type?: "text" | "email" | "password" | "search" | "tel" | "url";
  className?: string;
}

export function Input({
  variant = "default",
  value,
  onChange,
  placeholder,
  suffix,
  error,
  id,
  name,
  type = "text",
  className = "",
}: InputProps) {
  const hasError = variant === "error" || Boolean(error);
  const isDisabled = variant === "disabled";
  const errorId = `${id}-error`;

  return (
    <div className="flex flex-col">
      <div className="relative">
        <input
          id={id}
          name={name}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          disabled={isDisabled}
          aria-invalid={hasError ? "true" : undefined}
          aria-describedby={hasError ? errorId : undefined}
          className={[
            fieldClassName({ invalid: hasError }),
            isDisabled ? "opacity-50 cursor-not-allowed" : "",
            suffix ? "pr-10" : "",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
        />
        {suffix && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-2 pointer-events-none">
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
