"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Toast, type ToastAction } from "./Toast";

export type ToastVariant = "ok" | "warn" | "fault" | "info";

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  body?: string;
  action?: ToastAction;
  dismissible?: boolean;
  durationMs?: number;
}

type Action = { type: "ADD"; toast: ToastItem } | { type: "REMOVE"; id: string };

function reducer(state: ToastItem[], action: Action): ToastItem[] {
  if (action.type === "ADD") return [...state, action.toast];
  if (action.type === "REMOVE") return state.filter((t) => t.id !== action.id);
  return state;
}

function genId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface ToastContextValue {
  ok: (title: string, body?: string) => void;
  warn: (title: string, body?: string) => void;
  fault: (title: string, body?: string, action?: ToastAction) => void;
  info: (title: string, body?: string) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, dispatch] = useReducer(reducer, []);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const dismiss = useCallback((id: string) => {
    dispatch({ type: "REMOVE", id });
  }, []);

  const add = useCallback(
    (variant: ToastVariant, title: string, body?: string, action?: ToastAction) => {
      dispatch({
        type: "ADD",
        toast: { id: genId(), variant, title, body, action, dismissible: true, durationMs: 4000 },
      });
    },
    [],
  );

  const value: ToastContextValue = {
    ok: (t, b) => add("ok", t, b),
    warn: (t, b) => add("warn", t, b),
    fault: (t, b, a) => add("fault", t, b, a),
    info: (t, b) => add("info", t, b),
    dismiss,
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      {mounted &&
        createPortal(
          <div
            className="fixed z-[9999] flex flex-col gap-2 top-4 inset-x-4 sm:top-auto sm:inset-x-auto sm:bottom-4 sm:right-4"
          >
            {toasts.map((t) => (
              <Toast key={t.id} {...t} onDismiss={() => dismiss(t.id)} />
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
