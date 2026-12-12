"use client";

/**
 * Technical Schedules panel for the buyer's quote detail page (EBATT-333 Sprint 3).
 *
 * Surfaces the RFQ's technical-schedule documents on `/quotes/[id]` (Details tab):
 * - lists attached blank schedules with a remove (✕) affordance;
 * - lets the RFQ owner attach a blank via multipart POST;
 * - lists vendor-completed schedules grouped by vendor, each with a download link.
 *
 * All endpoints are already live (Sprint 2 buyer API + the existing doc-register
 * download route). The panel is disabled with a hint when the RFQ is not
 * project-linked (its own `project_id`, `quote.projectId` from GET /api/v1/quotes/[id], is null),
 * because the schedules API files under `qr.project_id`, so attach and completed downloads both need it.
 */
import React, { useState, useEffect, useCallback, useRef } from "react";
import type { ScheduleDocRow } from "@/lib/quotes/schedule-queries";

interface TechnicalSchedulesPanelProps {
  quoteId: string;
  /** The RFQ's own project_contexts.id (quote.projectId from GET /api/v1/quotes/[id]), or null. */
  projectId: string | null;
}

const CARD_CLASS = "rounded-lg border border-slate-700 bg-slate-800/50 p-4";

/** Group completed schedules by resolved vendor name (fallback "Vendor"). */
function groupByVendor(rows: ScheduleDocRow[]): Map<string, ScheduleDocRow[]> {
  const groups = new Map<string, ScheduleDocRow[]>();
  for (const row of rows) {
    const key = row.manufacturerName ?? "Vendor";
    const existing = groups.get(key);
    if (existing) existing.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function BlankRow({
  row,
  onRemove,
}: {
  row: ScheduleDocRow;
  onRemove: (linkId: string) => void;
}): React.ReactElement {
  const label = row.title || row.filename || "Schedule";
  return (
    <li className="flex items-center justify-between text-sm py-1">
      <span className="text-slate-200 truncate">{label}</span>
      <button
        type="button"
        onClick={() => onRemove(row.linkId)}
        aria-label={`Remove ${label}`}
        className="ml-3 text-slate-400 hover:text-red-400 shrink-0"
      >
        ✕
      </button>
    </li>
  );
}

function CompletedGroup({
  vendor,
  rows,
  projectId,
}: {
  vendor: string;
  rows: ScheduleDocRow[];
  projectId: string | null;
}): React.ReactElement {
  return (
    <div className="mt-2">
      <p className="text-xs font-medium text-slate-400 mb-1">{vendor}</p>
      <ul className="space-y-1">
        {rows.map((row) => {
          const label = row.title || row.filename || "Schedule";
          return (
            <li key={row.linkId} className="text-sm py-0.5">
              {projectId ? (
                <a
                  href={`/api/v1/doc-register/${row.docId}/download?projectId=${encodeURIComponent(projectId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-400 hover:text-blue-300"
                >
                  {label}
                </a>
              ) : (
                <span className="text-slate-300">{label}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function TechnicalSchedulesPanel({
  quoteId,
  projectId,
}: TechnicalSchedulesPanelProps): React.ReactElement {
  const projectLinked = projectId != null && projectId !== "";
  const [schedules, setSchedules] = useState<ScheduleDocRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadSchedules = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}/schedules`, {
        credentials: "include",
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Failed to load schedules");
      }
      setSchedules(data?.result?.schedules ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load schedules");
    } finally {
      setLoading(false);
    }
  }, [quoteId]);

  useEffect(() => {
    loadSchedules();
  }, [loadSchedules]);

  const handleAttach = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
      const file = event.target.files?.[0];
      event.target.value = ""; // allow re-selecting the same file
      if (!file) return;
      setUploading(true);
      setError(null);
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch(`/api/v1/quotes/${quoteId}/schedules`, {
          method: "POST",
          credentials: "include",
          body: formData, // no Content-Type — browser sets the multipart boundary
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(data?.error?.message ?? "Upload failed");
        }
        await loadSchedules();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading(false);
      }
    },
    [quoteId, loadSchedules],
  );

  const handleRemove = useCallback(
    async (linkId: string): Promise<void> => {
      setError(null);
      try {
        const res = await fetch(`/api/v1/quotes/${quoteId}/schedules/${linkId}`, {
          method: "DELETE",
          credentials: "include",
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(data?.error?.message ?? "Failed to remove schedule");
        }
        await loadSchedules();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to remove schedule");
      }
    },
    [quoteId, loadSchedules],
  );

  const blanks = schedules.filter((s) => s.direction === "blank");
  const completed = schedules.filter((s) => s.direction === "completed");
  const completedByVendor = groupByVendor(completed);

  return (
    <div className={CARD_CLASS}>
      <h2 className="text-sm font-medium text-slate-300 mb-3">Technical Schedules</h2>

      {error && (
        <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Attach control */}
      <div className="mb-3">
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={handleAttach}
          disabled={!projectLinked || uploading}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={!projectLinked || uploading}
          className="text-sm px-3 py-1.5 rounded-md border border-slate-600 text-slate-200 hover:border-slate-500 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {uploading ? "Attaching…" : "Attach blank schedule"}
        </button>
        {!projectLinked && (
          <p className="mt-1 text-xs text-slate-500">
            Attach this RFQ to a project to add schedules
          </p>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-slate-400">Loading schedules…</p>
      ) : schedules.length === 0 ? (
        <p className="text-sm text-slate-500">No technical schedules yet.</p>
      ) : (
        <>
          {blanks.length > 0 && (
            <div className="mb-3">
              <p className="text-xs font-medium text-slate-400 mb-1">Blank schedules</p>
              <ul className="space-y-1">
                {blanks.map((row) => (
                  <BlankRow key={row.linkId} row={row} onRemove={handleRemove} />
                ))}
              </ul>
            </div>
          )}

          {completed.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-400 mb-1">Completed schedules</p>
              {Array.from(completedByVendor.entries()).map(([vendor, rows]) => (
                <CompletedGroup
                  key={vendor}
                  vendor={vendor}
                  rows={rows}
                  projectId={projectId}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
