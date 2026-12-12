"use client";

/**
 * DocumentsCardFilterPills (EBATT-224 Sprint 4 — FR-quote-5).
 *
 * Renders a single-select group of 5 pills above DocumentsCard's table:
 * All / Calculations / Drawings / Manuals / Quotes & Communications.
 *
 * Uses the ARIA radiogroup pattern (single-select, mutually exclusive) so
 * assistive tech announces the active filter and grouping. Pure presentation:
 * the parent owns `value` + persists it in sessionStorage.
 */
import React from "react";

export type DocumentsFilter =
  | "all"
  | "calculations"
  | "drawings"
  | "manuals"
  | "quotes-comms";

interface PillDef {
  value: DocumentsFilter;
  label: string;
}

const PILLS: readonly PillDef[] = [
  { value: "all", label: "All" },
  { value: "calculations", label: "Calculations" },
  { value: "drawings", label: "Drawings" },
  { value: "manuals", label: "Manuals" },
  { value: "quotes-comms", label: "Quotes & Communications" },
] as const;

interface Props {
  value: DocumentsFilter;
  onChange: (next: DocumentsFilter) => void;
}

export default function DocumentsCardFilterPills({
  value,
  onChange,
}: Props): React.ReactElement {
  return (
    <div
      role="radiogroup"
      aria-label="Filter documents by category"
      data-testid="documents-card-filter-pills"
      className="flex flex-wrap gap-1.5"
    >
      {PILLS.map((pill) => {
        const checked = pill.value === value;
        return (
          <button
            key={pill.value}
            type="button"
            role="radio"
            aria-checked={checked}
            data-filter-value={pill.value}
            onClick={() => onChange(pill.value)}
            className={
              "text-xs px-2.5 py-1 rounded-full border transition-colors focus:outline focus:outline-2 focus:outline-cyan-400 " +
              (checked
                ? "border-cyan-400 bg-cyan-600/30 text-cyan-100"
                : "border-slate-600 bg-slate-800/40 text-slate-300 hover:bg-slate-700/40")
            }
          >
            {pill.label}
          </button>
        );
      })}
    </div>
  );
}
