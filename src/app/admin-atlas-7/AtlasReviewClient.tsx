"use client";

/**
 * EBATT-242 Sprint 3 — Atlas review queue (read-only, super_admin only).
 * Lists under_review manufacturers with name search + pagination, and drills
 * into AtlasReviewDetailView. Gated to super_admin: useAdminAuth() state==="ready"
 * marks plain admin too, so we additionally require user.role==="super_admin"
 * (defense-in-depth; the Sprint-2 API already 403s a non-super_admin).
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import type { AtlasReviewListItem } from "@/lib/atlas/review-types";
import AtlasReviewDetailView from "./AtlasReviewDetail";
import { stageBadgeClass, ageDays, promotedBadge } from "./reviewHelpers";

const PAGE_SIZE = 20;

export default function AtlasReviewClient(): React.ReactElement {
  const { state, user } = useAdminAuth();

  const [items, setItems] = useState<AtlasReviewListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const isSuperAdmin = state === "ready" && user?.role === "super_admin";

  const fetchList = useCallback(
    async (targetPage: number, q: string) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          stage: "under_review",
          sort: "created_at",
          page: String(targetPage),
          pageSize: String(PAGE_SIZE),
        });
        if (q) params.set("q", q);
        const res = await fetch(`/api/v1/admin/atlas/review?${params.toString()}`, {
          credentials: "include",
          cache: "no-store",
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setError(data?.error?.message ?? `Error ${res.status}`);
          return;
        }
        setItems(data.result.items as AtlasReviewListItem[]);
        setTotal(data.result.total as number);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to fetch queue");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (isSuperAdmin && !selectedId) {
      fetchList(page, search);
    }
  }, [isSuperAdmin, selectedId, page, search, fetchList]);

  if (state === "loading") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-slate-400">Loading...</div>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4">
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-6 max-w-md text-center">
          <h2 className="text-lg font-semibold text-red-200 mb-2">Access Denied</h2>
          <p className="text-slate-300">
            Atlas review requires super_admin privileges.
          </p>
        </div>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 px-4 py-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">Atlas Review</h1>
          <Link
            href="/admin-13"
            className="text-sm text-cyan-300 hover:text-cyan-200 min-h-[44px]"
          >
            ← Admin Dashboard
          </Link>
        </div>

        {selectedId ? (
          <AtlasReviewDetailView
            manufacturerId={selectedId}
            onBack={() => setSelectedId(null)}
          />
        ) : (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                setSearch(query.trim());
              }}
              className="flex gap-2 mb-4"
            >
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name..."
                className="flex-1 bg-slate-900 border border-slate-700 rounded px-3 py-2 text-sm text-slate-100 placeholder-slate-500 min-h-[44px]"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-cyan-700 hover:bg-cyan-600 text-white rounded text-sm min-h-[44px]"
              >
                Search
              </button>
            </form>

            {error && (
              <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">
                {error}
              </div>
            )}

            <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-700">
                <h2 className="text-lg font-semibold">
                  Under review{" "}
                  <span className="text-sm font-normal text-slate-400">
                    ({total} total)
                  </span>
                </h2>
              </div>

              {loading ? (
                <div className="p-8 text-center text-slate-400">Loading queue...</div>
              ) : items.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  No manufacturers under review
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-slate-400 text-left">
                    <tr className="border-b border-slate-700">
                      <th className="px-4 py-2 font-medium">Name</th>
                      <th className="px-4 py-2 font-medium">Country</th>
                      <th className="px-4 py-2 font-medium">Products</th>
                      <th className="px-4 py-2 font-medium">Certs</th>
                      <th className="px-4 py-2 font-medium">Promoted</th>
                      <th className="px-4 py-2 font-medium">Source bal.</th>
                      <th className="px-4 py-2 font-medium">Stage</th>
                      <th className="px-4 py-2 font-medium">Age</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((m) => (
                      <tr
                        key={m.manufacturer_id}
                        onClick={() => setSelectedId(m.manufacturer_id)}
                        className="border-b border-slate-800 cursor-pointer hover:bg-slate-800/50"
                      >
                        <td className="px-4 py-2 text-cyan-300">{m.name}</td>
                        <td className="px-4 py-2">{m.country ?? "—"}</td>
                        <td className="px-4 py-2">{m.product_count}</td>
                        <td className="px-4 py-2">{m.certificate_count}</td>
                        <td className="px-4 py-2">
                          {(() => {
                            const b = promotedBadge(
                              m.promoted_product_count,
                              m.product_count,
                            );
                            return (
                              <span
                                className={`text-xs px-2 py-1 rounded border ${b.className}`}
                              >
                                {b.label}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-2">
                          {m.source_balance_satisfied === 1 ? (
                            <span className="text-emerald-300">ok</span>
                          ) : (
                            <span className="text-amber-300">unsatisfied</span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <span
                            className={`text-xs px-2 py-1 rounded border ${stageBadgeClass(m.atlas_stage)}`}
                          >
                            {m.atlas_stage}
                          </span>
                        </td>
                        <td className="px-4 py-2">{ageDays(m.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {totalPages > 1 && (
                <div className="px-4 py-3 border-t border-slate-700 flex items-center justify-between text-sm">
                  <span className="text-slate-400">
                    Page {page} of {totalPages}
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
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={page >= totalPages}
                      className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
