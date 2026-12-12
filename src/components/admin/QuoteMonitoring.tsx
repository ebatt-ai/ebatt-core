"use client";

import { useEffect, useState, useCallback } from "react";

interface QuoteSummary {
  id: string;
  title: string;
  userEmail: string;
  sourceType: string;
  chemistry: string | null;
  systemVoltage: number | null;
  status: string;
  urgency: string;
  responseCount: number;
  manufacturerCount: number;
  createdAt: number;
}

interface PaginationInfo {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-slate-700 border-slate-500 text-slate-300",
  submitted: "bg-blue-900/40 border-blue-600/40 text-blue-200",
  sent: "bg-cyan-900/40 border-cyan-600/40 text-cyan-200",
  responses_received: "bg-green-900/40 border-green-600/40 text-green-200",
  completed: "bg-emerald-900/40 border-emerald-600/40 text-emerald-200",
  expired: "bg-amber-900/40 border-amber-600/40 text-amber-200",
  cancelled: "bg-red-900/40 border-red-600/40 text-red-200",
};

const formatDate = (ts: number): string =>
  new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const formatSource = (source: string): string =>
  source.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function QuoteMonitoring(): React.ReactElement {
  const [quotes, setQuotes] = useState<QuoteSummary[]>([]);
  const [pagination, setPagination] = useState<PaginationInfo | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("");

  const fetchQuotes = useCallback(async (targetPage: number, status: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "50" });
      if (status) params.set("status", status);
      const res = await fetch(`/api/v1/admin/quotes?${params}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      const data = await res.json();
      setQuotes(data.result.quotes);
      setPagination(data.result.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchQuotes(page, statusFilter);
  }, [page, statusFilter, fetchQuotes]);

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold">
          Quotes{" "}
          {pagination && <span className="text-sm font-normal text-slate-400">({pagination.total} total)</span>}
        </h2>
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-sm text-slate-300"
        >
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="submitted">Submitted</option>
          <option value="sent">Sent</option>
          <option value="responses_received">Responses Received</option>
          <option value="completed">Completed</option>
          <option value="expired">Expired</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">{error}</div>
      )}

      {loading ? (
        <div className="p-8 text-center text-slate-400">Loading quotes...</div>
      ) : quotes.length === 0 ? (
        <div className="p-8 text-center text-slate-400">No quotes found.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 text-left text-slate-400">
                <th className="px-3 py-2">Title</th>
                <th className="px-3 py-2">User</th>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2">Chemistry</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Responses</th>
                <th className="px-3 py-2">Manufacturers</th>
                <th className="px-3 py-2">Created</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id} className="border-b border-slate-800 hover:bg-slate-800/50">
                  <td className="px-3 py-2 text-slate-100 max-w-[200px] truncate">{q.title}</td>
                  <td className="px-3 py-2 text-slate-300 text-xs">{q.userEmail}</td>
                  <td className="px-3 py-2 text-slate-400 text-xs">{formatSource(q.sourceType)}</td>
                  <td className="px-3 py-2 text-slate-300">{q.chemistry ?? "—"}</td>
                  <td className="px-3 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded border ${STATUS_COLORS[q.status] ?? STATUS_COLORS.draft}`}>
                      {q.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-300">{q.responseCount}</td>
                  <td className="px-3 py-2 text-slate-300">{q.manufacturerCount}</td>
                  <td className="px-3 py-2 text-slate-400">{formatDate(q.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="mt-3 flex items-center justify-between text-sm">
          <span className="text-slate-400">Page {pagination.page} of {pagination.totalPages}</span>
          <div className="flex gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              disabled={page >= pagination.totalPages}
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
