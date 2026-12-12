"use client";

import React from "react";
import type { DeletionLogView } from "@/lib/account-deletion/types";

const CELL = "text-left px-4 py-2";
const DASH = "—";

export interface AccountDeletionLogProps {
  deletions: DeletionLogView[];
  loading: boolean;
}

/** The deletion log, rendered only from `DeletionLogView` (no email, name or subject id). */
export default function AccountDeletionLog({
  deletions,
  loading,
}: AccountDeletionLogProps): React.ReactElement {
  return (
    <div data-testid="account-deletion-log">
      {loading ? (
        <p className="text-sm text-slate-400">Loading deletions...</p>
      ) : deletions.length === 0 ? (
        <p className="text-sm text-slate-400">No deletions yet.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
            <tr>
              <th className={CELL}>Deletion id</th>
              <th className={CELL}>Account type</th>
              <th className={CELL}>Status</th>
              <th className={CELL}>Delete</th>
              <th className={CELL}>Scrub</th>
              <th className={CELL}>Keep</th>
              <th className={CELL}>Overrides</th>
              <th className={CELL}>Previewed</th>
              <th className={CELL}>Executed</th>
              <th className={CELL}>Completed</th>
            </tr>
          </thead>
          <tbody>
            {deletions.map((row) => {
              const overrides = [
                row.overrides.openOrder ? "open order" : null,
                row.overrides.unspentCredits ? "credits" : null,
              ].filter((value): value is string => value !== null);
              return (
                <tr key={row.id} className="border-t border-slate-800">
                  <td className={CELL}>{row.id}</td>
                  <td className={CELL}>{row.subjectKind}</td>
                  <td className={CELL}>{row.status}</td>
                  <td className={CELL}>{row.counts.delete}</td>
                  <td className={CELL}>{row.counts.scrub}</td>
                  <td className={CELL}>{row.counts.keep}</td>
                  <td className={CELL}>{overrides.length > 0 ? overrides.join(", ") : DASH}</td>
                  <td className={CELL}>{row.previewedAt}</td>
                  <td className={CELL}>{row.executedAt ?? DASH}</td>
                  <td className={CELL}>{row.completedAt ?? DASH}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
