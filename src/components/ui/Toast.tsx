"use client";

import React, { useEffect, useRef } from "react";
import { Plate } from "./Plate";

export type ToastVariant = "ok" | "warn" | "fault" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastProps {
  id: string;
  variant: ToastVariant;
  title: string;
  body?: string;
  action?: ToastAction;
  dismissible?: boolean;
  durationMs?: number;
  onDismiss: () => void;
}

const DOT_CLASS: Record<ToastVariant, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  fault: "bg-fault",
  info: "bg-rim",
};

const LABEL_CLASS: Record<ToastVariant, string> = {
  ok: "text-ok",
  warn: "text-warn",
  fault: "text-fault",
  info: "text-rim",
};

export function Toast({
  variant,
  title,
  body,
  action,
  dismissible = true,
  durationMs = 4000,
  onDismiss,
}: ToastProps) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    const id = setTimeout(() => onDismissRef.current(), durationMs);
    return () => clearTimeout(id);
  }, [durationMs]);

  const role = variant === "fault" ? "alert" : "status";

  return (
    <div
      role={role}
      className="w-full max-w-xs sm:max-w-sm transition-transform duration-200 motion-reduce:transition-none motion-reduce:transform-none"
    >
      <Plate level={1} className="px-4 py-3 flex items-start gap-3">
        <span
          aria-hidden="true"
          className={`mt-1.5 flex-shrink-0 inline-block w-[5px] h-[5px] rounded-full ${DOT_CLASS[variant]}`}
        />
        <div className="flex-1 min-w-0">
          <p className={`font-mono uppercase tracking-wider text-xs ${LABEL_CLASS[variant]}`}>
            {title}
          </p>
          {body && <p className="mt-0.5 text-xs text-ink-2">{body}</p>}
          {action && (
            <button
              type="button"
              onClick={() => { action.onClick(); onDismiss(); }}
              className="mt-1 font-mono text-xs uppercase tracking-wider text-rim underline hover:opacity-80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-rim"
            >
              {action.label}
            </button>
          )}
        </div>
        {dismissible && (
          <button
            type="button"
            aria-label="Dismiss"
            onClick={onDismiss}
            className="flex-shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center text-ink-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-1 -mr-2"
          >
            &times;
          </button>
        )}
      </Plate>
    </div>
  );
}
