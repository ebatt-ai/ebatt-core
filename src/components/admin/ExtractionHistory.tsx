"use client";

import { useEffect, useState, useCallback } from "react";
import type { DatasheetExtractionRow } from "../../../generated/types";
import type { ExtractionStatus } from "@/lib/import-export/extraction-schemas";

interface ExtractionHistoryProps {
  onViewExtraction: (row: DatasheetExtractionRow) => void;
}

interface PaginationInfo {
  page: number;
  limit: number;
  total: number;
  total_pages: number;
}

const STATUS_BADGE: Record<ExtractionStatus, string> = {
  pending: "bg-slate-700 border-slate-500 text-slate-300 animate-pulse",
  extracting: "bg-blue-900/40 border-blue-600/40 text-blue-200 animate-pulse",
  review: "bg-amber-900/40 border-amber-600/40 text-amber-200",
  approved: "bg-green-900/40 border-green-600/40 text-green-200",
  rejected: "bg-red-900/40 border-red-600/40 text-red-200",
  failed: "bg-red-900/40 border-red-600/40 text-red-200",
};

const STATUS_OPTIONS: ExtractionStatus[] = [
  "pending", "extracting", "review", "approved", "rejected", "failed",
];

const formatDate = (ts: number): string =>
  new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export default function ExtractionHistory({
  onViewExtraction,
}: ExtractionHistoryProps): React.ReactElement {
  const [extractions, setExtractions] = useState<DatasheetExtractionRow[]>([]);
  const [pagination, setPagination] = useState<PaginationInfo | null>(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchExtractions = useCallback(async (targetPage: number, status: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "20" });
      if (status) params.set("status", status);
      const res = await fetch(`/api/v1/admin/extractions?${params}`, {
        credentials: "include", cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      const data = await res.json();
      setExtractions(data.result.extractions);
      setPagination(data.result.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchExtractions(page, statusFilter);
  }, [page, statusFilter, fetchExtractions]);

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-base font-semibold">
          Extraction History{" "}
          {pagination && <span className="text-sm font-normal text-slate-400">({pagination.total} total)</span>}
        </h3>
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-sm text-slate-300"
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">{error}</div>
      )}

      {loading ? (
        <div className="p-6 text-center text-slate-400">Loading extractions...</div>
      ) : extractions.length === 0 ? (
        <div className="p-6 text-center text-slate-400">No extractions found.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 text-left text-slate-400">
                <th className="px-3 py-2">Filename</th>
                <th className="px-3 py-2">Mfr ID</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Confidence</th>
                <th className="px-3 py-2">Batteries</th>
                <th className="px-3 py-2">Created</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {extractions.map((ex) => (
                <tr key={ex.id} className="border-b border-slate-800 hover:bg-slate-800/50">
                  <td className="px-3 py-2 text-slate-100 max-w-[200px] truncate">{ex.filename}</td>
                  <td className="px-3 py-2 text-slate-400">#{ex.manufacturer_id}</td>
                  <td className="px-3 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded border ${STATUS_BADGE[ex.status] ?? ""}`}>
                      {ex.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-300">
                    {ex.extraction_confidence != null ? `${(ex.extraction_confidence * 100).toFixed(0)}%` : "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-300">{ex.batteries_extracted}</td>
                  <td className="px-3 py-2 text-slate-400">{formatDate(ex.created_at)}</td>
                  <td className="px-3 py-2">
                    {ex.status === "review" && ex.extracted_data_json && (
                      <button onClick={() => onViewExtraction(ex)}
                        className="text-xs px-2 py-1 bg-amber-800 hover:bg-amber-700 text-amber-200 rounded min-h-[44px]">
                        Review
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pagination && pagination.total_pages > 1 && (
        <div className="mt-3 flex items-center justify-between text-sm">
          <span className="text-slate-400">Page {pagination.page} of {pagination.total_pages}</span>
          <div className="flex gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pagination.total_pages, p + 1))}
              disabled={page >= pagination.total_pages}
              className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
