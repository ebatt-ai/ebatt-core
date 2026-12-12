"use client";

/**
 * Filter row + CSV export control for the admin AI-feedback tab (EBATT-480
 * Sprint 5). Presentational: it owns no state and issues no request.
 *
 * Split out of `AiFeedbackTab` so that file stays inside the 300-line maximum in
 * `.claude/rules/quality-gates.md` — the same reason the aggregate strip is its
 * own file.
 */
import React from "react";
import { FEEDBACK_QUALIFIERS } from "@/lib/ai/feedback-schemas";
import { ADMIN_FEEDBACK_ROW_CAP } from "./AiFeedbackAggregateStrip";

/** The five filters as the admin types them — raw control values, not the
 *  parsed query the routes receive. `AiFeedbackTab.buildParams` is what
 *  converts them (dates in particular; see that file's header). */
export interface AiFeedbackFilterValues {
  from: string;
  to: string;
  vote: string;
  qualifier: string;
  manufacturer: string;
}

export const EMPTY_FILTERS: AiFeedbackFilterValues = {
  from: "",
  to: "",
  vote: "",
  qualifier: "",
  manufacturer: "",
};

const CONTROL_CLASS =
  "text-sm px-3 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100 min-h-[44px]";

interface Props {
  filters: AiFeedbackFilterValues;
  /** Applies a patch. The container also resets paging to page 1 here. */
  onChange: (patch: Partial<AiFeedbackFilterValues>) => void;
  exportHref: string;
  exportTruncated: boolean;
}

export default function AiFeedbackFilterBar({
  filters,
  onChange,
  exportHref,
  exportTruncated,
}: Props): React.ReactElement {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm text-slate-400 flex flex-col gap-1">
        From
        <input
          type="date"
          aria-label="From date"
          value={filters.from}
          onChange={(e) => onChange({ from: e.target.value })}
          className={CONTROL_CLASS}
        />
      </label>
      <label className="text-sm text-slate-400 flex flex-col gap-1">
        To
        <input
          type="date"
          aria-label="To date"
          value={filters.to}
          onChange={(e) => onChange({ to: e.target.value })}
          className={CONTROL_CLASS}
        />
      </label>
      <label className="text-sm text-slate-400 flex flex-col gap-1">
        Vote
        <select
          aria-label="Vote"
          value={filters.vote}
          onChange={(e) => onChange({ vote: e.target.value })}
          className={CONTROL_CLASS}
        >
          <option value="">All</option>
          <option value="1">👍 up</option>
          <option value="-1">👎 down</option>
        </select>
      </label>
      <label className="text-sm text-slate-400 flex flex-col gap-1">
        Qualifier
        <select
          aria-label="Qualifier"
          value={filters.qualifier}
          onChange={(e) => onChange({ qualifier: e.target.value })}
          className={CONTROL_CLASS}
        >
          <option value="">All</option>
          {FEEDBACK_QUALIFIERS.map((q) => (
            <option key={q} value={q}>
              {q}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm text-slate-400 flex flex-col gap-1">
        Manufacturer
        <input
          type="text"
          aria-label="Manufacturer"
          value={filters.manufacturer}
          onChange={(e) => onChange({ manufacturer: e.target.value })}
          className={CONTROL_CLASS}
        />
      </label>

      <div className="flex flex-col gap-1">
        {/* Plain navigation, NOT fetch + blob: the session cookie and the
            browser's download path both apply, and the route's
            Content-Disposition already names the file, so no `download`
            attribute either (it would override the server's filename). */}
        <a
          href={exportHref}
          className="text-sm px-3 py-1.5 rounded bg-cyan-900/40 border border-cyan-600/40 text-cyan-200 min-h-[44px] flex items-center"
        >
          Export CSV
        </a>
        {exportTruncated && (
          <span className="text-xs text-amber-300">
            Export will be truncated to the newest{" "}
            {ADMIN_FEEDBACK_ROW_CAP.toLocaleString("en-US")} rows.
          </span>
        )}
      </div>
    </div>
  );
}
