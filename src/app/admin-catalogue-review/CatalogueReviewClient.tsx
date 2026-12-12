"use client";
/**
 * EBATT-714 Sprint 4 (spec §4.7): the reviewer console shell. Reads one queue page for the chosen
 * table/status/manufacturer, shows stored counts and lists rows through QueueList. Status words come
 * from stored values; manufacturer options are `queue.brands` with a non-null id, and a table or
 * status change clears the manufacturer so the shown value always equals the one sent.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { QueueBrand, ReviewQueue, ReviewQueueRow } from "@/lib/catalogue-review/queue";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import EvidenceUploadForm from "./EvidenceUploadForm";
import QueueList from "./QueueList";
import ReviewActionForm from "./ReviewActionForm";
import RowDetail from "./RowDetail";

const DEFAULT_TABLE = "power_components";
/** Equal to REVIEW_STATUSES (types.ts:20). A literal because the client imports types only (§4.7). */
const STATUS_OPTIONS = ["unreviewed", "verified", "flagged"] as const;

interface QueueFilters { table: string; status: string; manufacturerId: string }

export default function CatalogueReviewClient(): React.ReactElement {
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [filters, setFilters] = useState<QueueFilters>({ table: DEFAULT_TABLE, status: "unreviewed", manufacturerId: "" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastStored, setLastStored] = useState<EvidenceDocument | null>(null);
  const [documentsKey, setDocumentsKey] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [selected, setSelected] = useState<ReadonlyMap<string, ReviewQueueRow>>(new Map());
  const requestSeq = useRef(0);

  const load = useCallback(async (current: QueueFilters): Promise<void> => {
    const request = ++requestSeq.current;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ table: current.table, status: current.status, offset: "0" });
    if (current.manufacturerId !== "") params.set("manufacturerId", current.manufacturerId);
    try {
      const res = await fetch(`/api/v1/admin/catalogue/queue?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (request !== requestSeq.current) return;
      const data = (await res.json().catch(() => null)) as { result?: ReviewQueue; error?: { message?: string } } | null;
      if (!res.ok) {
        setQueue(null);
        setError(data?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setQueue(data?.result ?? null);
    } catch (err) {
      if (request !== requestSeq.current) return;
      setQueue(null);
      setError(err instanceof Error ? err.message : "Failed to read the queue");
    } finally {
      if (request === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filters);
  }, [load, filters]);

  /** Ticked rows as they were displayed when ticked: the action must be sent what was seen (spec §2.1). */
  const toggle = useCallback((row: ReviewQueueRow): void => {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(row.id)) next.delete(row.id);
      else if (next.size < (queue?.actionRowsMax ?? 0)) next.set(row.id, row);
      return next;
    });
  }, [queue?.actionRowsMax]);

  /** A recorded review clears the selection before re-reading, so nothing re-ticks (§5 case 7). */
  const recorded = useCallback((): void => {
    setSelected(new Map());
    setRefreshKey((key) => key + 1);
    void load(filters);
  }, [load, filters]);

  const change = (patch: Partial<QueueFilters>): void => {
    if (patch.table !== undefined && patch.table !== filters.table) setSelected(new Map());
    setOpenId(null);
    setFilters((current) => ({ ...current, ...patch }));
  };
  const tableOptions = queue?.counts.map((entry) => ({ value: entry.table, label: entry.label })) ?? [{ value: DEFAULT_TABLE, label: "Power components" }];
  const manufacturerOptions = (queue?.brands ?? []).filter((brand): brand is QueueBrand & { rows: number } => brand.manufacturerId !== null);
  const openRow = openId === null || queue === null ? null : queue.rows.find((row) => row.id === openId) ?? null;

  return (
    <div className="min-h-screen bg-slate-950 p-6 text-slate-200">
      <h1 className="text-xl font-semibold">Catalogue review</h1>
      <dl className="mt-4 flex flex-wrap gap-4 text-sm">
        {(queue?.counts ?? []).map((counts) => (
          <div key={counts.table} data-testid={`counts-${counts.table}`} className="flex gap-3">
            <dt className="font-medium">{counts.label}</dt>
            <dd>Verified: {counts.verified}</dd>
            <dd>Flagged: {counts.flagged}</dd>
            <dd>Unreviewed: {counts.unreviewed}</dd>
            <dd>Review lapsed: {counts.lapsed}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        <label>
          Table
          <select aria-label="Table" value={filters.table} onChange={(event) => change({ table: event.target.value, manufacturerId: "" })}>
            {tableOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select aria-label="Status" value={filters.status} onChange={(event) => change({ status: event.target.value, manufacturerId: "" })}>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>{status}</option>
            ))}
          </select>
        </label>
        <label>
          Manufacturer
          <select aria-label="Manufacturer" value={filters.manufacturerId} onChange={(event) => change({ manufacturerId: event.target.value })}>
            <option value="">Any manufacturer</option>
            {manufacturerOptions.map((brand) => (
              <option key={brand.manufacturerId} value={brand.manufacturerId ?? ""}>
                {brand.name ?? brand.manufacturerId}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loading ? <p className="mt-4 text-slate-400">Reading the queue…</p> : null}
      {error === null ? null : <p className="mt-4 text-red-300">{error}</p>}
      {queue === null ? null : (
        <QueueList queue={queue} openId={openId} onOpen={setOpenId} selected={new Set(selected.keys())}
          onToggle={toggle} selectionFull={selected.size >= queue.actionRowsMax} />
      )}
      {queue === null || openRow === null ? null : (
        <RowDetail table={queue.table} columns={queue.columns} row={openRow} sets={queue.sets} refreshKey={refreshKey} />
      )}
      <EvidenceUploadForm onStored={(document) => { setLastStored(document); setDocumentsKey((key) => key + 1); }} />
      {lastStored === null ? null : <p className="mt-2 text-sm">{`Last stored document: ${lastStored.title} · sha256 ${lastStored.sha256}`}</p>}
      {queue === null ? null : (
        <ReviewActionForm table={queue.table} rows={[...selected.values()]} rowsMax={queue.actionRowsMax}
          documentsKey={documentsKey} onRecorded={recorded} />
      )}
    </div>
  );
}
