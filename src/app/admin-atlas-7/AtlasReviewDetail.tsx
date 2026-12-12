"use client";

/**
 * EBATT-242 Sprint 3 — Atlas manufacturer review detail (read-only).
 * Renders header + data-quality flags + products + certificates (with source
 * links). Approve/Reject write-path is Sprint 4 — not present here.
 */
import { useCallback, useEffect, useState } from "react";
import type { AtlasReviewDetail } from "@/lib/atlas/review-types";
import AtlasProductRow from "./AtlasProductRow";
import {
  flagChipClass,
  stageBadgeClass,
  formatDate,
} from "./reviewHelpers";

interface Props {
  manufacturerId: string;
  onBack: () => void;
}

export default function AtlasReviewDetailView({
  manufacturerId,
  onBack,
}: Props): React.ReactElement {
  const [detail, setDetail] = useState<AtlasReviewDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [override, setOverride] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [approvedNote, setApprovedNote] = useState<string | null>(null);
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);

  // Reusable loader so a curation Save (onSaved) can refetch the detail and
  // refresh the readiness chips without a manual reload. The optional `signal`
  // guards against setState after unmount (mirrors the prior inline effect).
  const loadDetail = useCallback(
    (signal?: { cancelled: boolean }): void => {
      setLoading(true);
      setError(null);
      fetch(`/api/v1/admin/atlas/review/${encodeURIComponent(manufacturerId)}`, {
        credentials: "include",
        cache: "no-store",
      })
        .then(async (res) => {
          const data = await res.json().catch(() => null);
          if (!res.ok) {
            throw new Error(data?.error?.message ?? `Error ${res.status}`);
          }
          if (!signal?.cancelled) setDetail(data.result as AtlasReviewDetail);
        })
        .catch((err) => {
          if (!signal?.cancelled) {
            setError(err instanceof Error ? err.message : "Failed to load detail");
          }
        })
        .finally(() => {
          if (!signal?.cancelled) setLoading(false);
        });
    },
    [manufacturerId],
  );

  useEffect(() => {
    const signal = { cancelled: false };
    loadDetail(signal);
    return () => {
      signal.cancelled = true;
    };
  }, [loadDetail]);

  async function submitDecision(decision: "approve" | "reject"): Promise<void> {
    setSubmitting(true);
    setDecisionError(null);
    setApprovedNote(null);
    try {
      const res = await fetch(
        `/api/v1/admin/atlas/review/${encodeURIComponent(manufacturerId)}/decision`,
        {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            decision === "approve"
              ? { decision, override }
              : { decision, reason },
          ),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Error ${res.status}`);
      }
      if (decision === "reject") {
        onBack();
        return;
      }
      setApprovedNote(
        "Approval pending — the manufacturer's stage flips after the atlas reactor emit. Refresh the queue to confirm.",
      );
    } catch (err) {
      setDecisionError(
        err instanceof Error ? err.message : "Decision failed",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <button
        onClick={onBack}
        className="mb-4 text-sm text-cyan-300 hover:text-cyan-200 min-h-[44px]"
      >
        ← Back to queue
      </button>

      {loading && <div className="p-8 text-center text-slate-400">Loading detail...</div>}

      {error && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">
          {error}
        </div>
      )}

      {detail && !loading && (
        <div className="space-y-6">
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-lg font-semibold">{detail.name}</h2>
              <span
                className={`text-xs px-2 py-1 rounded border ${stageBadgeClass(detail.atlas_stage)}`}
              >
                {detail.atlas_stage}
              </span>
            </div>
            <div className="text-sm text-slate-400 flex flex-wrap gap-x-6 gap-y-1">
              <span>ID: {detail.manufacturer_id}</span>
              <span>Country: {detail.country ?? "—"}</span>
              <span>Region: {detail.region ?? "—"}</span>
              <span>Tier: {detail.manufacturer_tier ?? "—"}</span>
              <span>
                Source balance:{" "}
                {detail.source_balance_satisfied === 1 ? "satisfied" : "unsatisfied"}
              </span>
              <span>Created: {formatDate(detail.created_at)}</span>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold">Decision</h3>

            {detail.source_balance_satisfied === 0 && (
              <div className="bg-amber-900/30 border border-amber-600/40 rounded p-2 text-amber-200 text-xs">
                source_balance_satisfied=0 — /query will refuse this
                manufacturer (no_independent_source). Approving is a serving
                no-op; tick override to force.
                <label className="flex items-center gap-2 mt-2 text-amber-100">
                  <input
                    type="checkbox"
                    checked={override}
                    onChange={(e) => setOverride(e.target.checked)}
                  />
                  Override and approve anyway
                </label>
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Reason (required to reject)
              </label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                maxLength={2000}
                className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm text-slate-100"
                placeholder="Why is this being rejected?"
              />
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                onClick={() => submitDecision("approve")}
                disabled={
                  submitting ||
                  (detail.source_balance_satisfied === 0 && !override)
                }
                className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm min-h-[44px]"
              >
                Approve
              </button>
              <button
                onClick={() => submitDecision("reject")}
                disabled={submitting || reason.trim().length === 0}
                className="px-4 py-2 rounded bg-red-700 hover:bg-red-600 disabled:opacity-40 disabled:cursor-not-allowed text-sm min-h-[44px]"
              >
                Reject
              </button>
            </div>

            {decisionError && (
              <div className="bg-red-900/30 border border-red-600/40 rounded p-2 text-red-200 text-sm">
                {decisionError}
              </div>
            )}
            {approvedNote && (
              <div className="bg-cyan-900/30 border border-cyan-600/40 rounded p-2 text-cyan-200 text-sm">
                {approvedNote}
              </div>
            )}
          </div>

          {detail.flags.length > 0 && (
            <div className="bg-slate-900 border border-slate-700 rounded-lg p-4">
              <h3 className="text-sm font-semibold mb-3">Data-quality flags</h3>
              <div className="flex flex-wrap gap-2">
                {detail.flags.map((flag, i) => (
                  <span
                    key={`${flag.code}-${flag.ref ?? i}`}
                    className={`text-xs px-2 py-1 rounded border ${flagChipClass(flag.severity)}`}
                    title={flag.code}
                  >
                    {flag.message}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-700">
              <h3 className="text-sm font-semibold">
                Products{" "}
                <span className="font-normal text-slate-400">
                  ({detail.products.length})
                </span>
              </h3>
            </div>
            {detail.products.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">No products</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-slate-400 text-left">
                  <tr className="border-b border-slate-700">
                    <th className="px-4 py-2 font-medium">Model</th>
                    <th className="px-4 py-2 font-medium">Chemistry</th>
                    <th className="px-4 py-2 font-medium">Application</th>
                    <th className="px-4 py-2 font-medium">Voltage</th>
                    <th className="px-4 py-2 font-medium">Capacity (Ah)</th>
                    <th className="px-4 py-2 font-medium">Form factor</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.products.map((p) => (
                    <AtlasProductRow
                      key={p.product_id}
                      product={p}
                      certificates={detail.certificates}
                      manufacturerId={detail.manufacturer_id}
                      sourceBalanceSatisfied={detail.source_balance_satisfied === 1}
                      expanded={expandedProductId === p.product_id}
                      onToggle={() =>
                        setExpandedProductId((id) =>
                          id === p.product_id ? null : p.product_id,
                        )
                      }
                      onSaved={() => loadDetail()}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-700">
              <h3 className="text-sm font-semibold">
                Certificates{" "}
                <span className="font-normal text-slate-400">
                  ({detail.certificates.length})
                </span>
              </h3>
            </div>
            {detail.certificates.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">No certificates</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-slate-400 text-left">
                  <tr className="border-b border-slate-700">
                    <th className="px-4 py-2 font-medium">Type</th>
                    <th className="px-4 py-2 font-medium">Issuer</th>
                    <th className="px-4 py-2 font-medium">Issued</th>
                    <th className="px-4 py-2 font-medium">Expires</th>
                    <th className="px-4 py-2 font-medium">Witnessed</th>
                    <th className="px-4 py-2 font-medium">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.certificates.map((c) => (
                    <tr key={c.certificate_id} className="border-b border-slate-800">
                      <td className="px-4 py-2">{c.cert_type}</td>
                      <td className="px-4 py-2">{c.issuer}</td>
                      <td className="px-4 py-2">{formatDate(c.issued_date)}</td>
                      <td className="px-4 py-2">{formatDate(c.expires_date)}</td>
                      <td className="px-4 py-2">
                        {c.third_party_witnessed === 1 ? "yes" : "no"}
                      </td>
                      <td className="px-4 py-2">
                        {c.document_url ? (
                          <a
                            href={c.document_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-cyan-300 hover:text-cyan-200 underline"
                          >
                            datasheet
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
