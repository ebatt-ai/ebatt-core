"use client";

/**
 * PublisherSystemsTable (EBATT-680 Sprint 1) — a publisher's own catalogue rows.
 * The History handler is wired in Sprint 2, and Sprint 3 adds an optional
 * trailing actions column (withdraw; edit joins it in Sprint 5).
 */
import type { DcSystemRow, DcSystemStatus } from "@/lib/dc-systems/types";

export interface PublisherSystemsTableProps {
  rows: DcSystemRow[];
  truncated: boolean;
  onHistory: (systemCode: string) => void;
  /** Per-row actions; absent → no actions column at all. */
  renderActions?: (row: DcSystemRow) => React.ReactNode;
}

export const STATUS_LABEL: Record<DcSystemStatus, string> = {
  draft: "Draft",
  pending_review: "Pending review",
  published: "Published",
  superseded: "Superseded",
  withdrawn: "Withdrawn",
};

/** Mirrors PUBLISHER_LIST_LIMIT (publisher-console-queries.ts:29); a lib test pins equality.
 *  Importing the server constant here would pull publisher-queries into the client bundle. */
export const PUBLISHER_LIST_LIMIT_TEXT = 1000;

const cellClass = "px-3 py-2";

/** Ghost/sm from src/components/ui/Button.tsx, reproduced inline because that
 *  component's props interface is closed and silently drops `aria-label`
 *  (the ThumbFeedback.tsx precedent). The per-row accessible name needs it. */
const historyButtonClass =
  "inline-flex min-h-[44px] items-center justify-center rounded-sm bg-transparent " +
  "px-3 py-1.5 font-sans text-sm text-ink transition-colors hover:bg-surface " +
  "focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2";

function SystemRow({
  row,
  onHistory,
  renderActions,
}: {
  row: DcSystemRow;
  onHistory: (systemCode: string) => void;
  renderActions?: (row: DcSystemRow) => React.ReactNode;
}): React.ReactElement {
  const code = row.system_code;
  return (
    <tr className="border-t border-slate-700">
      <td className={cellClass}>{code}</td>
      <td className={cellClass}>{row.version}</td>
      <td className={cellClass}>{STATUS_LABEL[row.status]}</td>
      <td className={cellClass}>{row.battery_voltage}</td>
      <td className={cellClass}>{row.battery_capacity_amp_hours}</td>
      <td className={cellClass}>{row.charger_amps}</td>
      <td className={cellClass}>{`${row.total_price} ${row.currency_type}`}</td>
      <td className={cellClass}>{row.data_vintage}</td>
      <td className={cellClass}>{row.published_at?.slice(0, 10) ?? "—"}</td>
      <td className={cellClass}>
        {code !== null && (
          <button
            type="button"
            className={historyButtonClass}
            aria-label={`History of ${code}`}
            onClick={() => onHistory(code)}
          >
            History
          </button>
        )}
      </td>
      {renderActions !== undefined && <td className={cellClass}>{renderActions(row)}</td>}
    </tr>
  );
}

export default function PublisherSystemsTable({
  rows,
  truncated,
  onHistory,
  renderActions,
}: PublisherSystemsTableProps): React.ReactElement {
  if (rows.length === 0) {
    return <p className="mt-4 text-slate-400">No live standard systems.</p>;
  }

  return (
    <>
      {truncated && <p className="mt-4 text-slate-400">Showing the first 1000 rows.</p>}
      <table className="mt-4 w-full border-collapse text-left text-sm">
        <thead>
          <tr className="text-slate-400">
            <th scope="col" className={cellClass}>System code</th>
            <th scope="col" className={cellClass}>Version</th>
            <th scope="col" className={cellClass}>Status</th>
            <th scope="col" className={cellClass}>Battery V</th>
            <th scope="col" className={cellClass}>Ah</th>
            <th scope="col" className={cellClass}>Charger A</th>
            <th scope="col" className={cellClass}>List price</th>
            <th scope="col" className={cellClass}>Data vintage</th>
            <th scope="col" className={cellClass}>Published</th>
            <th scope="col" className={cellClass} aria-label="History" />
            {renderActions !== undefined && (
              <th scope="col" className={cellClass}>Actions</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <SystemRow key={row.id} row={row} onHistory={onHistory} renderActions={renderActions} />
          ))}
        </tbody>
      </table>
    </>
  );
}
