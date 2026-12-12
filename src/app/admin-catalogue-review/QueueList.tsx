"use client";
/**
 * EBATT-714 Sprint 4 (spec §4.7): the queue list. Consecutive rows of one brand form a group because
 * the server already ordered rows by brand (§4.4). Every status word shown is `row.reviewStatus`,
 * verbatim from the database (Claim and effect). The "showing N of total" line replaces paging
 * controls (A3(c)); the route keeps limit and offset.
 */
import type { ReviewQueue, ReviewQueueRow } from "@/lib/catalogue-review/queue";

export interface QueueListProps {
  queue: ReviewQueue;
  openId: string | null;
  onOpen(id: string): void;
  /** Sprint 6: ids ticked for the action; absent = no checkboxes. */
  selected?: ReadonlySet<string>;
  onToggle?(row: ReviewQueueRow): void;
  /** Sprint 6: true when queue.actionRowsMax rows are ticked; unticked boxes are disabled. */
  selectionFull?: boolean;
}

/** Consecutive rows of one brand form a group; the server already ordered them by brand (§4.4). */
function groupByBrand(rows: readonly ReviewQueueRow[]): { key: string; label: string; rows: ReviewQueueRow[] }[] {
  const groups: { key: string; label: string; rows: ReviewQueueRow[] }[] = [];
  for (const row of rows) {
    const key = row.brand.manufacturerId ?? "";
    const label = row.brand.name ?? (row.brand.manufacturerId === null ? "No manufacturer" : `Manufacturer ${row.brand.manufacturerId}`);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) last.rows.push(row);
    else groups.push({ key, label, rows: [row] });
  }
  return groups;
}

const LAPSE_SENTENCE = "Review lapsed: an attested value changed after the last review";

export default function QueueList({ queue, openId, onOpen, selected, onToggle, selectionFull }: QueueListProps): React.ReactElement {
  if (queue.rows.length === 0) {
    return <p className="mt-4 text-slate-400">No rows match this filter.</p>;
  }
  return (
    <div className="mt-4 text-sm">
      <p className="text-slate-400">{`Showing ${queue.rows.length} of ${queue.total} rows; narrow by manufacturer.`}</p>
      {groupByBrand(queue.rows).map((group) => (
        <section key={group.key} className="mt-3">
          <h2 className="text-base font-semibold">{`${group.label} (${group.rows.length})`}</h2>
          <ul className="divide-y divide-slate-800">
            {group.rows.map((row) => (
              <li key={row.id} className="flex items-center gap-3 py-2">
                {onToggle === undefined ? null : (
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.name}`}
                    checked={selected?.has(row.id) ?? false}
                    disabled={selectionFull === true && !(selected?.has(row.id) ?? false)}
                    onChange={() => onToggle(row)}
                  />
                )}
                <span className="flex-1">{row.name}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5">{row.reviewStatus}</span>
                {row.lapsed ? <span className="text-amber-300">{LAPSE_SENTENCE}</span> : null}
                <button type="button" aria-pressed={openId === row.id} onClick={() => onOpen(row.id)}>
                  {openId === row.id ? "Opened" : "Open"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
