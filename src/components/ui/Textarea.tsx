"use client";

import React, { useRef, useEffect } from "react";
import { fieldClassName } from "./control-classes";

type TextareaVariant = "default" | "error" | "disabled";

interface TextareaProps {
  variant?: TextareaVariant;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  maxHeight?: number;
  error?: string;
  id: string;
  name: string;
  className?: string;
}

export function Textarea({
  variant = "default",
  value,
  onChange,
  placeholder,
  maxHeight = 200,
  error,
  id,
  name,
  className = "",
}: TextareaProps) {
  const hasError = variant === "error" || Boolean(error);
  const isDisabled = variant === "disabled";
  const errorId = `${id}-error`;
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [value, maxHeight]);

  return (
    <div className="flex flex-col">
      <textarea
        ref={ref}
        id={id}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={isDisabled}
        aria-invalid={hasError ? "true" : undefined}
        aria-describedby={hasError ? errorId : undefined}
        style={{ maxHeight }}
        className={[
          fieldClassName({ invalid: hasError }),
          "py-2 resize-none",
          isDisabled ? "opacity-50 cursor-not-allowed" : "",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
      />
      {hasError && error && (
        <span id={errorId} className="text-fault text-sm mt-1">
          {error}
        </span>
      )}
    </div>
  );
}
