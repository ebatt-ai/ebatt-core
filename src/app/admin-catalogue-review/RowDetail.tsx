"use client";
/**
 * EBATT-714 Sprint 5 (spec §4.7): one opened row — its attested values in descriptor order, the
 * latest record's evidence and the row's review history (`GET …/catalogue/reviews`). A3(b): the
 * latest evidence is `history.records[0]`, with no separate latest-review block. A5: link the
 * evidence file only for an operator evidence id, otherwise show the title and date and link an
 * https source only, so no link 404s and no relative source is treated as external. The document
 * date is shown beside the title on both branches (spec §5 case 2: every record shows it).
 */
import { useEffect, useState } from "react";
import type { CatalogueReviewHistory, CatalogueReviewRecord } from "@/lib/catalogue-review/history";
import type { ReviewQueueRow } from "@/lib/catalogue-review/queue";
import type { AttestedColumn, AttestedSet, ReviewableTable } from "@/lib/catalogue-review/types";
import { EVIDENCE_ID_PREFIX, evidenceFilePath } from "@/lib/products/evidence-types";
import BatteryComparisonPanel from "./BatteryComparisonPanel";

export interface RowDetailProps {
  table: ReviewableTable;
  columns: readonly AttestedColumn[];
  row: ReviewQueueRow;
  /** EBATT-718: the table's attested sets (labels and units); empty for a table without one. */
  sets: readonly AttestedSet[];
  /** Bumped after a recorded review so the history is re-read. */
  refreshKey: number;
}

const NOT_STATED = "not stated";

/** A5: an evidence id links to the operator file route; anything else is shown, https linked only. */
function Evidence({ record }: { record: CatalogueReviewRecord }): React.ReactElement {
  const { documentId, title, documentDate, sourceUrl } = record.evidence;
  if (documentId !== null && documentId.startsWith(EVIDENCE_ID_PREFIX)) {
    return (
      <span>
        <a href={evidenceFilePath(documentId)} target="_blank" rel="noopener noreferrer">{title ?? documentId}</a>
        {documentDate === null ? "" : ` · ${documentDate}`}
      </span>
    );
  }
  const external = sourceUrl !== null && sourceUrl.startsWith("https://");
  return (
    <span>
      {title ?? NOT_STATED}
      {documentDate === null ? "" : ` · ${documentDate}`}
      {external ? <a href={sourceUrl} target="_blank" rel="noopener noreferrer"> source</a> : null}
    </span>
  );
}

export default function RowDetail({ table, columns, row, sets, refreshKey }: RowDetailProps): React.ReactElement {
  const [history, setHistory] = useState<CatalogueReviewHistory | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ table, id: row.id });
    let cancelled = false;
    setHistory(null);
    setError(null);
    fetch(`/api/v1/admin/catalogue/reviews?${params.toString()}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as { result?: CatalogueReviewHistory; error?: { message?: string } } | null;
        if (cancelled) return;
        if (!res.ok) setError(data?.error?.message ?? `Error ${res.status}`);
        else setHistory(data?.result ?? null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to read the history");
      });
    return () => {
      cancelled = true;
    };
  }, [table, row.id, refreshKey]);

  return (
    <section className="mt-4 rounded border border-slate-700 p-3 text-sm">
      <h3 className="font-semibold">{row.name}</h3>
      <table className="mt-2 w-full text-left">
        <thead>
          <tr>
            <th>Label</th>
            <th>Value</th>
            <th>Unit</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((column) => {
            const value = row.attested[column.column] ?? null;
            return (
              <tr key={column.column}>
                <td>{column.label}</td>
                <td>{value === null ? NOT_STATED : String(value)}</td>
                <td>{column.unit ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {sets.map((set) => {
        const tuples = row.sets?.[set.key] ?? [];
        return (
          <div key={set.key} className="mt-3">
            <h4 className="font-semibold">{`${set.key.replace(/_/g, " ")}, sent with the review as shown`}</h4>
            {tuples.length === 0 ? <p>No rows stored</p> : (
              <table className="mt-1 w-full text-left">
                <thead>
                  <tr>{set.columns.map((column) => <th key={column.column}>{column.unit === null ? column.label : `${column.label} (${column.unit})`}</th>)}</tr>
                </thead>
                <tbody>
                  {tuples.map((tuple, index) => (
                    <tr key={`${tuple.slice(0, set.keyColumnCount).join("|")}-${index}`}>
                      {tuple.map((value, columnIndex) => <td key={columnIndex}>{String(value)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
      {table === "batteries" ? <BatteryComparisonPanel batteryId={row.id} /> : null}
      {error === null ? null : <p className="mt-2 text-red-300">{error}</p>}
      {history === null ? null : (
        <div className="mt-2">
          <h4 className="font-semibold">Reviews</h4>
          {history.records.length === 0 ? <p>No reviews recorded.</p> : null}
          <ol>
            {history.records.map((record) => (
              <li key={record.id} className="mt-1">
                <span>{`${record.action}: ${record.statusBefore} to ${record.statusAfter}`}</span>
                {record.reviewer === null ? null : <span className="ml-2">{record.reviewer.email ?? record.reviewer.userId}</span>}
                <span className="ml-2"><Evidence record={record} /></span>
                {record.note === null ? null : <span className="ml-2">{record.note}</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
