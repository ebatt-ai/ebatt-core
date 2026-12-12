"use client";

import React, { useEffect, useState } from "react";
import { EXPERT_REQUEST_STATUSES, type ExpertRequestStatus } from "@/lib/expert/types";

/**
 * Read-only admin oversight of expert requests (EBATT-286 / P03).
 *
 * Self-fetching, no props — mirrors VendorListingsTab. Fetches
 * GET /api/v1/admin/expert-requests on mount and on page/status change and
 * renders a paginated, status-filterable, read-only table. There are NO
 * mutation handlers and NO action buttons by design: claim/answer is the
 * separate sibling P04 (/expert-queue). This tab is oversight only.
 */
interface AdminExpertRequestView {
  id: string;
  status: ExpertRequestStatus;
  questionExcerpt: string;
  creditsCharged: number;
  submittedAt: number;
  askerEmail: string | null;
  expertEmail: string | null;
  project: { projectId: string; projectName: string | null; projectCode: string | null };
}

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const formatDate = (ts: number): string =>
  new Date(ts * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

const STATUS_BADGE: Record<ExpertRequestStatus, string> = {
  pending: "bg-amber-900/40 text-amber-200 border-amber-600/40",
  "in-progress": "bg-cyan-900/40 text-cyan-200 border-cyan-600/40",
  answered: "bg-green-900/40 text-green-200 border-green-600/40",
  cancelled: "bg-slate-800 text-slate-400 border-slate-600/40",
  refunded: "bg-purple-900/40 text-purple-200 border-purple-600/40",
};

export default function ExpertRequestsAdmin(): React.ReactElement {
  const [requests, setRequests] = useState<AdminExpertRequestView[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<ExpertRequestStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const qs = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (statusFilter) qs.set("status", statusFilter);
    fetch(`/api/v1/admin/expert-requests?${qs.toString()}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) {
          const e = await res.json().catch(() => null);
          if (!cancelled) setError(e?.error?.message ?? `Error ${res.status}`);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        setRequests(data.result?.requests ?? []);
        setPagination(data.result?.pagination ?? null);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-slate-400">
          {pagination && (
            <>
              Expert requests:{" "}
              <span className="text-slate-100 font-medium">{pagination.total}</span> total
            </>
          )}
        </div>
        <label className="text-sm text-slate-400 flex items-center gap-2">
          Status
          <select
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value as ExpertRequestStatus | "");
            }}
            className="text-sm px-3 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100 min-h-[44px]"
          >
            <option value="">All</option>
            {EXPERT_REQUEST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm">
          {error}
        </div>
      )}

      <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-slate-400">Loading expert requests...</div>
        ) : requests.length === 0 ? (
          <div className="p-8 text-center text-slate-500">No expert requests</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
              <tr>
                <th className="text-left px-4 py-2">Asker</th>
                <th className="text-left px-4 py-2">Project</th>
                <th className="text-left px-4 py-2">Status</th>
                <th className="text-left px-4 py-2">Submitted</th>
                <th className="text-left px-4 py-2">Credits</th>
                <th className="text-left px-4 py-2">Expert</th>
                <th className="text-left px-4 py-2">Question</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id} className="border-t border-slate-700 align-top">
                  <td className="px-4 py-2 text-slate-100">{r.askerEmail ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-300">
                    {r.project.projectName ?? "—"}
                    {r.project.projectCode && (
                      <span className="text-slate-500"> ({r.project.projectCode})</span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <span
                      className={`text-xs px-2 py-1 rounded border ${STATUS_BADGE[r.status]}`}
                    >
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-slate-400">{formatDate(r.submittedAt)}</td>
                  <td className="px-4 py-2 text-slate-300">{r.creditsCharged}</td>
                  <td className="px-4 py-2 text-slate-400">{r.expertEmail ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-300 max-w-md">{r.questionExcerpt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {pagination && pagination.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-700 flex items-center justify-between text-sm">
            <span className="text-slate-400">
              Page {pagination.page} of {pagination.totalPages}
            </span>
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
      </section>
    </div>
  );
}
