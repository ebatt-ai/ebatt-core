"use client";

/**
 * TransmittalInbox — Manufacturer portal component showing transmittals
 * addressed to the authenticated manufacturer, with acknowledge functionality.
 *
 * EBATT-029D Sprint 3.
 */
import React, { useState, useEffect, useCallback } from "react";

interface TransmittalSummary {
  id: string;
  transmittalNo: string;
  subject: string;
  purposeCode: string;
  issuedAt: number;
  dueAckAt: number | null;
  recipientId: string;
  ackStatus: string;
  ackedAt: number | null;
  supersededAt: number | null; // EBATT-289 — epoch set by the NO_RESPONSE sweep, else null
  issuedByName: string;
}

const ACK_FILTER_TABS = [
  { value: "", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "ACKED", label: "Acknowledged" },
] as const;

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function AckStatusBadge({ status }: { status: string }): React.ReactElement {
  const colors: Record<string, string> = {
    PENDING: "bg-yellow-500/20 text-yellow-300",
    ACKED: "bg-green-500/20 text-green-300",
    REJECTED: "bg-red-500/20 text-red-300",
    NO_RESPONSE: "bg-slate-700 text-slate-400",
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[status] ?? "bg-slate-700 text-slate-400"}`}>
      {status}
    </span>
  );
}

function PurposeCodeLabel({ code }: { code: string }): React.ReactElement {
  const labels: Record<string, string> = {
    IFI: "For Information",
    IFR: "For Review",
    IFA: "For Approval",
    IFC: "For Construction",
    AS_BUILT: "As-Built",
  };
  return <span className="text-xs text-slate-400">{labels[code] ?? code}</span>;
}

interface TransmittalInboxProps {
  manufacturerId: number;
}

export default function TransmittalInbox({ manufacturerId }: TransmittalInboxProps): React.ReactElement {
  const [transmittals, setTransmittals] = useState<TransmittalSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ackFilter, setAckFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const fetchTransmittals = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/manufacturer/transmittals", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }
      const data = await res.json();
      setTransmittals(data.result?.transmittals ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load transmittals");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTransmittals();
  }, [fetchTransmittals]);

  async function handleAcknowledge(transmittal: TransmittalSummary): Promise<void> {
    setAckingId(transmittal.id);
    try {
      const res = await fetch(`/api/v1/manufacturer/transmittals/${transmittal.id}/ack`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientId: transmittal.recipientId,
          ackStatus: "ACKED",
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Acknowledge failed (${res.status})`);
      }
      // Refresh list to show updated status
      await fetchTransmittals();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to acknowledge transmittal");
    } finally {
      setAckingId(null);
    }
  }

  const filtered = ackFilter
    ? transmittals.filter((t) => t.ackStatus === ackFilter)
    : transmittals;

  if (loading) {
    return <div className="text-center py-12 text-slate-400">Loading transmittals...</div>;
  }

  return (
    <div>
      {/* Filter tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {ACK_FILTER_TABS.map((tab) => {
          const count = tab.value
            ? transmittals.filter((t) => t.ackStatus === tab.value).length
            : transmittals.length;
          return (
            <button
              key={tab.value}
              onClick={() => setAckFilter(tab.value)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                ackFilter === tab.value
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

      {filtered.length === 0 && (
        <div className="text-center py-16 space-y-3">
          <p className="text-slate-400">
            {ackFilter
              ? `No ${ackFilter.toLowerCase()} transmittals found.`
              : "No transmittals have been sent to your company yet."}
          </p>
          <p className="text-slate-500 text-sm">
            When project owners issue document transmittals to your company, they will appear here.
          </p>
        </div>
      )}

      {filtered.length > 0 && (
        <div className="space-y-3">
          {filtered.map((t) => (
            <div
              key={t.id}
              className="rounded-lg border border-slate-700 bg-slate-800/50 overflow-hidden"
            >
              <button
                onClick={() => setExpandedId(expandedId === t.id ? null : t.id)}
                className="w-full p-4 text-left hover:bg-slate-800/80 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs text-slate-500 font-mono">{t.transmittalNo}</span>
                      <h3 className="text-white font-medium truncate">{t.subject}</h3>
                      <AckStatusBadge status={t.ackStatus} />
                      {t.supersededAt != null && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-orange-500/20 text-orange-300 whitespace-nowrap">
                          No response
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-4 text-sm text-slate-400">
                      <PurposeCodeLabel code={t.purposeCode} />
                      <span>Issued {formatDate(t.issuedAt)}</span>
                      {t.dueAckAt && <span className="text-amber-400">Due {formatDate(t.dueAckAt)}</span>}
                    </div>
                  </div>
                  <span className="text-slate-500 text-sm">{expandedId === t.id ? "▲" : "▼"}</span>
                </div>
              </button>

              {expandedId === t.id && (
                <div className="px-4 pb-4 border-t border-slate-700/50 pt-3">
                  <div className="grid grid-cols-2 gap-2 text-sm mb-3">
                    <div>
                      <span className="text-slate-500">Issued by:</span>{" "}
                      <span className="text-slate-300">{t.issuedByName}</span>
                    </div>
                    {t.ackedAt && (
                      <div>
                        <span className="text-slate-500">Acknowledged:</span>{" "}
                        <span className="text-slate-300">{formatDate(t.ackedAt)}</span>
                      </div>
                    )}
                  </div>

                  {t.ackStatus === "PENDING" && (
                    <button
                      onClick={() => handleAcknowledge(t)}
                      disabled={ackingId === t.id}
                      className="px-4 py-2 text-sm rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {ackingId === t.id ? "Acknowledging..." : "Acknowledge Receipt"}
                    </button>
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
