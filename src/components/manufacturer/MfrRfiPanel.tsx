"use client";

/**
 * MfrRfiPanel — Manufacturer portal component showing RFIs on projects
 * where the manufacturer has received transmittals. Includes response form.
 *
 * EBATT-029D Sprint 3.
 */
import React, { useState, useEffect, useCallback } from "react";

interface RfiSummary {
  id: string;
  rfiNo: string;
  title: string;
  status: string;
  raisedByPartyId: string;
  raisedAt: number;
  dueAt: number | null;
  closedAt: number | null;
}

const RFI_FILTER_TABS = [
  { value: "", label: "All" },
  { value: "OPEN", label: "Open" },
  { value: "ANSWERED", label: "Answered" },
  { value: "CLOSED", label: "Closed" },
] as const;

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function RfiStatusBadge({ status }: { status: string }): React.ReactElement {
  const colors: Record<string, string> = {
    OPEN: "bg-blue-500/20 text-blue-300",
    ANSWERED: "bg-green-500/20 text-green-300",
    CLOSED: "bg-slate-700 text-slate-400",
    VOID: "bg-red-500/20 text-red-300",
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[status] ?? "bg-slate-700 text-slate-400"}`}>
      {status}
    </span>
  );
}

interface MfrRfiPanelProps {
  manufacturerId: number;
}

export default function MfrRfiPanel({ manufacturerId }: MfrRfiPanelProps): React.ReactElement {
  const [rfis, setRfis] = useState<RfiSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [responseBody, setResponseBody] = useState("");
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [submitResult, setSubmitResult] = useState<string | null>(null);

  const fetchRfis = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);

      const res = await fetch(
        `/api/v1/manufacturer/rfis${params.toString() ? `?${params}` : ""}`,
        { credentials: "include", cache: "no-store" },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }
      const data = await res.json();
      setRfis(data.result?.rfis ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load RFIs");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    fetchRfis();
  }, [fetchRfis]);

  async function handleRespond(rfi: RfiSummary): Promise<void> {
    if (!responseBody.trim()) return;
    setSubmittingId(rfi.id);
    setSubmitResult(null);
    try {
      const res = await fetch(`/api/v1/manufacturer/rfis/${rfi.id}/respond`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: responseBody.trim() }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Response failed (${res.status})`);
      }
      setResponseBody("");
      setSubmitResult("Response submitted successfully.");
      // Refresh list to show updated status
      await fetchRfis();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit response");
    } finally {
      setSubmittingId(null);
    }
  }

  if (loading) {
    return <div className="text-center py-12 text-slate-400">Loading RFIs...</div>;
  }

  return (
    <div>
      {/* Filter tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {RFI_FILTER_TABS.map((tab) => {
          const count = tab.value
            ? rfis.filter((r) => r.status === tab.value).length
            : rfis.length;
          return (
            <button
              key={tab.value}
              onClick={() => setStatusFilter(tab.value)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                statusFilter === tab.value
                  ? "bg-blue-500/20 text-blue-300 border border-blue-500/40"
                  : "bg-slate-800 text-slate-400 border border-slate-700 hover:text-slate-300"
              }`}
            >
              {tab.label}
              {count > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-slate-700/50 text-xs">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm">
          {error}
        </div>
      )}

      {rfis.length === 0 && (
        <div className="text-center py-16 space-y-3">
          <p className="text-slate-400">
            {statusFilter
              ? `No ${statusFilter.toLowerCase()} RFIs found.`
              : "No RFIs related to your projects yet."}
          </p>
          <p className="text-slate-500 text-sm">
            RFIs raised on projects where you have received transmittals will appear here.
          </p>
        </div>
      )}

      {rfis.length > 0 && (
        <div className="space-y-3">
          {rfis.map((rfi) => (
            <div
              key={rfi.id}
              className="rounded-lg border border-slate-700 bg-slate-800/50 overflow-hidden"
            >
              <button
                onClick={() => {
                  setExpandedId(expandedId === rfi.id ? null : rfi.id);
                  setResponseBody("");
                  setSubmitResult(null);
                }}
                className="w-full p-4 text-left hover:bg-slate-800/80 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs text-slate-500 font-mono">{rfi.rfiNo}</span>
                      <h3 className="text-white font-medium truncate">{rfi.title}</h3>
                      <RfiStatusBadge status={rfi.status} />
                    </div>
                    <div className="flex flex-wrap gap-x-4 text-sm text-slate-400">
                      <span>Raised {formatDate(rfi.raisedAt)}</span>
                      {rfi.dueAt && <span className="text-amber-400">Due {formatDate(rfi.dueAt)}</span>}
                    </div>
                  </div>
                  <span className="text-slate-500 text-sm">{expandedId === rfi.id ? "▲" : "▼"}</span>
                </div>
              </button>

              {expandedId === rfi.id && (
                <div className="px-4 pb-4 border-t border-slate-700/50 pt-3">
                  {rfi.closedAt && (
                    <p className="text-sm text-slate-400 mb-3">
                      Closed on {formatDate(rfi.closedAt)}
                    </p>
                  )}

                  {submitResult && (
                    <div className="mb-3 rounded-md border border-green-500/30 bg-green-500/10 px-3 py-2 text-green-300 text-xs">
                      {submitResult}
                    </div>
                  )}

                  {rfi.status === "OPEN" || rfi.status === "ANSWERED" ? (
                    <div className="space-y-3">
                      <textarea
                        value={responseBody}
                        onChange={(e) => setResponseBody(e.target.value)}
                        placeholder="Type your response..."
                        rows={3}
                        className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none resize-none"
                      />
                      <button
                        onClick={() => handleRespond(rfi)}
                        disabled={submittingId === rfi.id || !responseBody.trim()}
                        className="px-4 py-2 text-sm rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {submittingId === rfi.id ? "Submitting..." : "Submit Response"}
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">
                      This RFI is {rfi.status.toLowerCase()} and cannot be responded to.
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
