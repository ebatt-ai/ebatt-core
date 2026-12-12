"use client";
/**
 * EBATT-967 (testimonials-2026-12, TM_S4) — the operator Testimonials panel (PRD T4).
 * Lists the submitted and approved rows with the PRD's five columns and offers Approve,
 * Decline and Take down. Every cell comes from the API row; the author's email is returned
 * to the operator route only and is never rendered. The tally section counts the ticks across
 * every testimonial sent, published or not, and lists only the non-zero features.
 */
import React, { useCallback, useEffect, useState } from "react";
import type { AdminTestimonial, FeatureTally } from "@/lib/testimonials/operator";
import { TESTIMONIAL_FEATURES } from "@/lib/testimonials/features";

const LIST_ENDPOINT = "/api/v1/admin/testimonials";
const TALLY_ENDPOINT = "/api/v1/admin/testimonials/tally";
const CELL = "text-left px-4 py-2 align-top";
const ACTION = "text-xs px-3 py-1.5 rounded min-h-[44px] disabled:opacity-50";
const APPROVE = `${ACTION} bg-green-800 hover:bg-green-700 text-green-200`;
const DECLINE = `${ACTION} bg-red-900/60 hover:bg-red-800 text-red-200`;
const TAKE_DOWN = `${ACTION} bg-amber-900/60 hover:bg-amber-800 text-amber-200`;

const LABELS = new Map<string, string>(
  TESTIMONIAL_FEATURES.map((feature) => [feature.id, feature.label] as [string, string]),
);

/** Known feature labels joined in feature-list order; unknown ids drop, an empty list is "". */
const labelsOf = (ids: readonly string[]): string =>
  ids
    .flatMap((id) => {
      const label = LABELS.get(id);
      return label === undefined ? [] : [label];
    })
    .join(", ");

type DecisionAction = "approve" | "decline" | "take_down";

/** Operator view: the actionable testimonials, their five columns and the three decisions. */
export default function TestimonialsAdmin(): React.ReactElement | null {
  const [rows, setRows] = useState<AdminTestimonial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const [tally, setTally] = useState<FeatureTally[]>([]);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const [listRes, tallyRes] = await Promise.all([
        fetch(LIST_ENDPOINT, { credentials: "include", cache: "no-store" }),
        fetch(TALLY_ENDPOINT, { credentials: "include", cache: "no-store" }),
      ]);
      if (listRes.status === 404 || tallyRes.status === 404) {
        setOff(true);
        setRows([]);
        setTally([]);
        setError(null);
        return;
      }
      const failed = [listRes, tallyRes].find((res) => !res.ok);
      if (failed) {
        const body = await failed.json().catch(() => null);
        setError(body?.error?.message ?? `Error ${failed.status}`);
        setRows([]);
        setTally([]);
        setOff(false);
        return;
      }
      const body = await listRes.json().catch(() => null);
      const tallyBody = await tallyRes.json().catch(() => null);
      setOff(false);
      setRows(body?.result?.testimonials ?? []);
      setTally(tallyBody?.result?.tally ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load testimonials");
      setTally([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const decide = useCallback(
    async (id: string, action: DecisionAction): Promise<void> => {
      setPendingId(id);
      try {
        const res = await fetch(`${LIST_ENDPOINT}/${encodeURIComponent(id)}/decision`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        // Reload before surfacing the failure so a 409's message is not cleared by it.
        await load();
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          setError(body?.error?.message ?? `Error ${res.status}`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save the decision");
      } finally {
        setPendingId(null);
      }
    },
    [load],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (off) return null;
  if (loading) return null;

  return (
    <div className="space-y-4">
      {error ? (
        <div
          role="alert"
          className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm"
        >
          {error}
        </div>
      ) : null}
      {tally.some((entry) => entry.count > 0) ? (
        <section className="bg-slate-900 border border-slate-700 rounded-lg p-4">
          <h2 className="text-sm font-semibold text-slate-200 mb-2">
            Features ticked as happy with (every testimonial sent, published or not)
          </h2>
          <ul className="text-sm text-slate-400">
            {tally
              .filter((entry) => entry.count > 0)
              .map((entry) => (
                <li key={entry.id}>
                  {entry.label} ({entry.count})
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      {rows.length > 0 || !error ? (
        <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
          {rows.length === 0 ? (
            <div className="p-8 text-center text-slate-500">No testimonials waiting.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
                <tr>
                  <th className={CELL}>Words</th>
                  <th className={CELL}>Name</th>
                  <th className={CELL}>Ticked</th>
                  <th className={CELL}>Proven</th>
                  <th className={CELL}>Sent</th>
                  <th className={CELL} aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-800">
                    <td className={CELL}>{row.body ?? ""}</td>
                    <td className={CELL}>{row.byline ?? ""}</td>
                    <td className={CELL}>{labelsOf(row.featuresTicked)}</td>
                    <td className={CELL}>{labelsOf(row.featuresProven)}</td>
                    <td className={CELL}>{row.submittedAt.slice(0, 10)}</td>
                    <td className={CELL}>
                      {row.status === "submitted" ? (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            className={APPROVE}
                            onClick={() => void decide(row.id, "approve")}
                            disabled={pendingId !== null}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className={DECLINE}
                            onClick={() => void decide(row.id, "decline")}
                            disabled={pendingId !== null}
                          >
                            Decline
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className={TAKE_DOWN}
                          onClick={() => void decide(row.id, "take_down")}
                          disabled={pendingId !== null}
                        >
                          Take down
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}
    </div>
  );
}
