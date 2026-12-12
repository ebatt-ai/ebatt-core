"use client";

import React from "react";
import type { CountRow, CountTotals } from "@/lib/account-deletion/types";

const CELL = "text-left px-4 py-2";

export interface AccountDeletionCountsProps {
  counts: CountTotals;
  tables: CountRow[];
}

/**
 * The preview's three totals plus the non-zero per-table rows. It never fetches:
 * the totals are the complete answer, so zero-row tables are omitted.
 */
export default function AccountDeletionCounts({
  counts,
  tables,
}: AccountDeletionCountsProps): React.ReactElement {
  const shown = tables.filter((row) => row.rows > 0);
  const hasDetail = shown.some((row) => row.detail !== undefined);
  return (
    <div className="space-y-3">
      <div data-testid="deletion-totals" className="flex flex-wrap gap-4 text-sm text-slate-300">
        <span data-testid="deletion-total-delete">Delete: {counts.delete}</span>
        <span data-testid="deletion-total-scrub">Scrub: {counts.scrub}</span>
        <span data-testid="deletion-total-keep">Keep: {counts.keep}</span>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-slate-400">No rows reached.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
            <tr>
              <th className={CELL}>Table</th>
              <th className={CELL}>Outcome</th>
              <th className={CELL}>Rows</th>
              {hasDetail ? <th className={CELL}>Detail</th> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={`${row.table}-${index}`} className="border-t border-slate-800">
                <td className={CELL}>{row.table}</td>
                <td className={CELL}>{row.outcome}</td>
                <td className={CELL}>{row.rows}</td>
                {hasDetail ? <td className={CELL}>{row.detail ?? ""}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
