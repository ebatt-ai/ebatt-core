"use client";

import React, {
  useEffect,
  useRef,
  useId,
  type RefObject,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Plate } from "./Plate";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** External heading id for aria-labelledby when the h2 lives inside children (e.g. edge-to-edge -m-6 layouts). Ignored when title is provided. */
  ariaLabelledBy?: string;
  children: ReactNode;
  returnFocusTo?: RefObject<HTMLElement | null>;
  widthClass?: string;
}

export function Modal({
  open,
  onClose,
  title,
  ariaLabelledBy,
  children,
  returnFocusTo,
  widthClass = "max-w-md",
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Body scroll-lock
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // ESC to close
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  // Focus-trap + initial focus + restoration on close
  useEffect(() => {
    if (!open) return;
    const root = dialogRef.current;
    if (!root) return;

    const focusables = (): HTMLElement[] =>
      Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute("disabled") && el.tabIndex !== -1,
      );

    const items = focusables();
    if (items.length > 0) items[0].focus();

    const trapHandler = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", trapHandler);

    return () => {
      window.removeEventListener("keydown", trapHandler);
      const target = returnFocusTo?.current;
      if (target && document.body.contains(target)) {
        target.focus();
      } else {
        document.body.focus();
      }
    };
  }, [open]); // intentionally omits returnFocusTo — stable ref on every render

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg-deep/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : ariaLabelledBy}
        className={`${widthClass} w-full`}
        onClick={(e) => e.stopPropagation()}
      >
        <Plate level={2} className="p-6 relative">
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="absolute right-3 top-3 min-w-[44px] min-h-[44px] flex items-center justify-center text-ink-3 hover:text-ink font-mono focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            &times;
          </button>

          {title && (
            <h2
              id={titleId}
              className="font-display text-ink-bright text-lg mb-4 pr-10"
            >
              {title}
            </h2>
          )}

          {children}
        </Plate>
      </div>
    </div>,
    document.body,
  );
}
