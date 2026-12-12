"use client";

/**
 * Vendor "Technical Schedules" section for the manufacturer RFQ detail page
 * (EBATT-333 Sprint 5).
 *
 * Surfaces the RFQ's technical schedules on `/manufacturer/portal/rfq/[id]`:
 * - lists the buyer's BLANK schedules with portal-authorized download links
 *   (`GET .../schedules/{linkId}/download` — the Sprint-4 route);
 * - lets a targeted vendor upload a COMPLETED schedule via multipart POST
 *   (`POST .../schedules` — the Sprint-5 route), which files the file into the
 *   buyer's project register attributed to this vendor;
 * - lists THIS vendor's own completed uploads (read-only — the vendor download
 *   route serves blanks only by design, and the vendor already holds the file).
 *
 * The list endpoint (Sprint 4) already filters to blanks + this vendor's own
 * completions, so no other vendor's schedules are ever shown here. A `viewer`
 * role is refused server-side (403); that message surfaces in the error banner.
 *
 * `ScheduleDocRow` is a type-only import — erased at build, safe in a client
 * component (the Sprint-3 buyer panel uses the same idiom).
 */
import React, { useState, useEffect, useCallback, useRef } from "react";
import type { ScheduleDocRow } from "@/lib/quotes/schedule-queries";

interface VendorSchedulesSectionProps {
  rfqId: string;
}

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function BlankLink({
  rfqId,
  row,
}: {
  rfqId: string;
  row: ScheduleDocRow;
}): React.ReactElement {
  const label = row.title || row.filename || "Schedule";
  return (
    <li className="text-sm py-0.5">
      <a
        href={`/api/v1/manufacturer/rfqs/${rfqId}/schedules/${row.linkId}/download`}
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-400 hover:text-blue-300"
      >
        {label}
      </a>
    </li>
  );
}

function CompletedRow({ row }: { row: ScheduleDocRow }): React.ReactElement {
  // No download link: the vendor download route serves blanks only (a completed
  // link → 404 by design), and the vendor already holds the file they uploaded.
  const label = row.title || row.filename || "Schedule";
  return (
    <li className="flex items-center justify-between text-sm py-0.5">
      <span className="text-slate-300 truncate">{label}</span>
      <span className="ml-3 shrink-0 text-xs text-slate-500">
        {formatDate(row.createdAt)}
      </span>
    </li>
  );
}

export default function VendorSchedulesSection({
  rfqId,
}: VendorSchedulesSectionProps): React.ReactElement {
  const [schedules, setSchedules] = useState<ScheduleDocRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadSchedules = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/manufacturer/rfqs/${rfqId}/schedules`, {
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
  }, [rfqId]);

  useEffect(() => {
    loadSchedules();
  }, [loadSchedules]);

  const handleUpload = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
      const file = event.target.files?.[0];
      event.target.value = ""; // allow re-selecting the same file
      if (!file) return;
      setUploading(true);
      setError(null);
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch(`/api/v1/manufacturer/rfqs/${rfqId}/schedules`, {
          method: "POST",
          credentials: "include",
          body: formData, // no Content-Type — browser sets the multipart boundary
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          // Surfaces the server's 403 (viewer) / 413 (too large) / 404 messages.
          throw new Error(data?.error?.message ?? "Upload failed");
        }
        await loadSchedules();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading(false);
      }
    },
    [rfqId, loadSchedules],
  );

  const blanks = schedules.filter((s) => s.direction === "blank");
  const completed = schedules.filter((s) => s.direction === "completed");

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
      <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider mb-3">
        Technical Schedules
      </h2>

      {error && (
        <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-slate-400">Loading schedules…</p>
      ) : (
        <>
          {blanks.length > 0 && (
            <div className="mb-3">
              <p className="text-xs font-medium text-slate-400 mb-1">
                Blank schedules
              </p>
              <ul className="space-y-1">
                {blanks.map((row) => (
                  <BlankLink key={row.linkId} rfqId={rfqId} row={row} />
                ))}
              </ul>
            </div>
          )}

          {/* Upload completed schedule */}
          <div className="mb-3">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleUpload}
              disabled={uploading}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="text-sm px-3 py-1.5 rounded-md border border-slate-600 text-slate-200 hover:border-slate-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {uploading ? "Uploading…" : "Upload completed schedule"}
            </button>
          </div>

          {completed.length > 0 ? (
            <div>
              <p className="text-xs font-medium text-slate-400 mb-1">
                Your completed schedules
              </p>
              <ul className="space-y-1">
                {completed.map((row) => (
                  <CompletedRow key={row.linkId} row={row} />
                ))}
              </ul>
            </div>
          ) : blanks.length === 0 ? (
            <p className="text-sm text-slate-500">No technical schedules yet.</p>
          ) : null}
        </>
      )}
    </div>
  );
}
