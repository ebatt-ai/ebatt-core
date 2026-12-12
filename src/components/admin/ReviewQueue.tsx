"use client";

/**
 * ReviewQueue — Cross-project staff review queue showing pending transmittal acks,
 * open RFIs, and IFA (S2) documents from all projects.
 *
 * EBATT-029D Sprint 4.
 */
import { useEffect, useState, useCallback } from "react";

interface ReviewQueueItem {
  id: string;
  type: "transmittal" | "rfi" | "approval";
  projectId: string;
  title: string;
  reference: string;
  status: string;
  createdAt: number;
}

interface ReviewCounts {
  transmittals: number;
  rfis: number;
  approvals: number;
}

type FilterType = "all" | "transmittal" | "rfi" | "approval";

const FILTER_TABS: { key: FilterType; label: string }[] = [
  { key: "all", label: "All" },
  { key: "transmittal", label: "Transmittals" },
  { key: "rfi", label: "RFIs" },
  { key: "approval", label: "Approvals" },
];

const TYPE_BADGES: Record<string, string> = {
  transmittal: "bg-blue-900/40 border-blue-600/40 text-blue-200",
  rfi: "bg-amber-900/40 border-amber-600/40 text-amber-200",
  approval: "bg-purple-900/40 border-purple-600/40 text-purple-200",
};

function formatAge(unixTs: number): string {
  const diffMs = Date.now() - unixTs * 1000;
  const days = Math.floor(diffMs / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "1 day";
  return `${days} days`;
}

function formatDate(unixTs: number): string {
  return new Date(unixTs * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function ReviewQueue(): React.ReactElement {
  const [items, setItems] = useState<ReviewQueueItem[]>([]);
  const [counts, setCounts] = useState<ReviewCounts>({ transmittals: 0, rfis: 0, approvals: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterType>("all");

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/admin/review-queue", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Error ${res.status}`);
      }
      const data = await res.json();
      setItems(data.result.items);
      setCounts(data.result.counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load review queue");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  const filtered = filter === "all" ? items : items.filter((i) => i.type === filter);
  const total = counts.transmittals + counts.rfis + counts.approvals;

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
        <h2 className="text-lg font-semibold">
          Review Queue{" "}
          <span className="text-sm font-normal text-slate-400">
            ({total} pending)
          </span>
        </h2>
        <button
          onClick={fetchQueue}
          disabled={loading}
          className="px-3 py-1 text-xs bg-slate-800 border border-slate-600 rounded text-slate-300 hover:bg-slate-700 disabled:opacity-50 min-h-[36px]"
        >
          Refresh
        </button>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-1 px-4 py-2 border-b border-slate-700/50">
        {FILTER_TABS.map((tab) => {
          const count =
            tab.key === "all"
              ? total
              : tab.key === "transmittal"
                ? counts.transmittals
                : tab.key === "rfi"
                  ? counts.rfis
                  : counts.approvals;
          return (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                filter === tab.key
                  ? "bg-cyan-600 text-white"
                  : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-300"
              }`}
            >
              {tab.label} ({count})
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mx-4 mt-3 bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-slate-400">Loading review queue...</div>
      ) : filtered.length === 0 ? (
        <div className="p-8 text-center text-slate-400">
          {total === 0
            ? "No pending items across all projects."
            : "No items match the selected filter."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 bg-slate-800/50 text-left text-slate-400">
                <th className="py-2.5 px-3 font-medium">Type</th>
                <th className="py-2.5 px-3 font-medium">Reference</th>
                <th className="py-2.5 px-3 font-medium">Title</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Age</th>
                <th className="py-2.5 px-3 font-medium text-right">Date</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr
                  key={`${item.type}-${item.id}`}
                  className="border-b border-slate-700/50 hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-2.5 px-3">
                    <span
                      className={`inline-block px-2 py-0.5 text-xs rounded border ${TYPE_BADGES[item.type] ?? ""}`}
                    >
                      {item.type}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-300 text-xs">
                    {item.reference}
                  </td>
                  <td className="py-2.5 px-3 text-slate-200 max-w-[300px] truncate">
                    {item.title}
                  </td>
                  <td className="py-2.5 px-3 text-slate-400 text-xs">
                    {item.status}
                  </td>
                  <td className="py-2.5 px-3 text-slate-400 text-xs">
                    {formatAge(item.createdAt)}
                  </td>
                  <td className="py-2.5 px-3 text-slate-500 text-xs text-right">
                    {formatDate(item.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
