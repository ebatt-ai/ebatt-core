"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import QuoteStatusBadge from "./QuoteStatusBadge";

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "submitted", label: "Submitted" },
  { value: "sent", label: "Sent" },
  { value: "responses_received", label: "Responded" },
  { value: "completed", label: "Completed" },
  { value: "expired", label: "Expired" },
] as const;

interface QuoteRow {
  id: string;
  title: string;
  status: string;
  chemistry: string | null;
  sourceType: string;
  urgency: string;
  responseCount: number;
  createdAt: number;
  // EBATT-334 Sprint 4: linked project (null for orphan quotes).
  projectId: string | null;
  projectName: string | null;
}

interface PaginationData {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function QuoteDashboardClient(): React.ReactElement {
  const { state: authState } = useAuthCheck();
  const searchParams = useSearchParams();
  const router = useRouter();

  const [quotes, setQuotes] = useState<QuoteRow[]>([]);
  const [pagination, setPagination] = useState<PaginationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currentStatus = searchParams.get("status") ?? "";
  const currentProjectId = searchParams.get("projectId");
  const currentPage = parseInt(searchParams.get("page") ?? "1", 10);

  const fetchQuotes = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (currentStatus) params.set("status", currentStatus);
      if (currentProjectId) params.set("projectId", currentProjectId);
      params.set("page", String(currentPage));
      params.set("limit", "20");

      const res = await fetch(`/api/v1/quotes?${params}`, {
        credentials: "include",
        cache: "no-store",
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }

      const data = await res.json();
      setQuotes(data.result?.quotes ?? []);
      setPagination(data.result?.pagination ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load quotes");
    } finally {
      setLoading(false);
    }
  }, [currentStatus, currentProjectId, currentPage]);

  useEffect(() => {
    if (authState === "authenticated") {
      fetchQuotes();
    }
  }, [authState, fetchQuotes]);

  function setFilter(status: string): void {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (currentProjectId) params.set("projectId", currentProjectId);
    router.push(`/quotes${params.toString() ? `?${params}` : ""}`);
  }

  function goToPage(page: number): void {
    const params = new URLSearchParams();
    if (currentStatus) params.set("status", currentStatus);
    if (currentProjectId) params.set("projectId", currentProjectId);
    if (page > 1) params.set("page", String(page));
    router.push(`/quotes${params.toString() ? `?${params}` : ""}`);
  }

  if (authState === "loading") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-slate-400">Loading...</div>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="max-w-md text-center space-y-4">
          <div className="text-amber-400 text-lg font-medium">Sign in required</div>
          <p className="text-slate-400">
            Create a free account to manage your battery quote requests.
          </p>
          <div className="flex gap-3 justify-center">
            <Link href="/auth/signup" className="btn-primary">
              Create Free Account
            </Link>
            <Link href="/auth/login" className="text-blue-400 hover:text-blue-300 px-4 py-2">
              Log in
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">My Quotes</h1>
            <p className="text-sm text-slate-400 mt-1">
              Manage your battery quote requests and track manufacturer responses.
            </p>
          </div>
          <Link
            href="/quotes/new"
            className="btn-primary whitespace-nowrap"
          >
            New Quote Request
          </Link>
        </div>

        {/* Status filter tabs */}
        <div className="flex flex-wrap gap-2 mb-6">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                currentStatus === f.value
                  ? "bg-blue-500/20 text-blue-300 border border-blue-500/40"
                  : "bg-slate-800 text-slate-400 border border-slate-700 hover:text-slate-300"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Active project filter chip (EBATT-334 Sprint 4) */}
        {currentProjectId && (
          <div className="mb-4 flex items-center gap-2 text-sm">
            <span className="text-slate-400">Filtered by project</span>
            <button
              onClick={() =>
                router.push(
                  currentStatus ? `/quotes?status=${currentStatus}` : "/quotes",
                )
              }
              className="rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/40 px-3 py-1 hover:bg-blue-500/30"
            >
              Clear ✕
            </button>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm">
            {error}
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="text-center py-12 text-slate-400">Loading quotes...</div>
        )}

        {/* Empty state */}
        {!loading && !error && quotes.length === 0 && (
          <div className="text-center py-16 space-y-3">
            <p className="text-slate-400">
              {currentStatus
                ? `No ${currentStatus} quotes found.`
                : "You haven't created any quote requests yet."}
            </p>
            {!currentStatus && (
              <Link href="/quotes/new" className="inline-block text-blue-400 hover:text-blue-300 text-sm">
                Create your first quote request
              </Link>
            )}
          </div>
        )}

        {/* Quote table */}
        {!loading && quotes.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-slate-700">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-700 bg-slate-800/50">
                  <th className="text-left px-4 py-3 text-slate-300 font-medium">Title</th>
                  <th className="text-left px-4 py-3 text-slate-300 font-medium">Status</th>
                  <th className="text-left px-4 py-3 text-slate-300 font-medium hidden sm:table-cell">Chemistry</th>
                  <th className="text-left px-4 py-3 text-slate-300 font-medium hidden lg:table-cell">Project</th>
                  <th className="text-left px-4 py-3 text-slate-300 font-medium hidden md:table-cell">Created</th>
                  <th className="text-left px-4 py-3 text-slate-300 font-medium hidden md:table-cell">Responses</th>
                  <th className="text-right px-4 py-3 text-slate-300 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.id} className="border-b border-slate-700/50 hover:bg-slate-800/30">
                    <td className="px-4 py-3 text-white font-medium max-w-[200px] truncate">
                      {q.title}
                    </td>
                    <td className="px-4 py-3">
                      <QuoteStatusBadge status={q.status} />
                    </td>
                    <td className="px-4 py-3 text-slate-300 hidden sm:table-cell">
                      {q.chemistry ?? "—"}
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell">
                      {q.projectName && q.projectId ? (
                        <button
                          onClick={() =>
                            router.push(
                              `/quotes?projectId=${encodeURIComponent(q.projectId!)}`,
                            )
                          }
                          className="text-blue-400 hover:text-blue-300 max-w-[160px] truncate text-left block"
                        >
                          {q.projectName}
                        </button>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-400 hidden md:table-cell">
                      {formatDate(q.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-slate-300 hidden md:table-cell">
                      {q.responseCount}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/quotes/${q.id}`}
                        className="text-blue-400 hover:text-blue-300 text-sm font-medium"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-slate-400">
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => goToPage(pagination.page - 1)}
                disabled={pagination.page <= 1}
                className="px-3 py-1.5 rounded text-sm bg-slate-800 text-slate-300 border border-slate-700 disabled:opacity-40 hover:bg-slate-700"
              >
                Previous
              </button>
              <button
                onClick={() => goToPage(pagination.page + 1)}
                disabled={pagination.page >= pagination.totalPages}
                className="px-3 py-1.5 rounded text-sm bg-slate-800 text-slate-300 border border-slate-700 disabled:opacity-40 hover:bg-slate-700"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
