"use client";
import React, { useCallback, useEffect, useState } from "react";
import type { AdminStatementVendor } from "@/lib/statements/admin-queries";
import { lastCompleteMonth, periodLabel } from "@/lib/statements/period";
const ENDPOINT = "/api/v1/admin/statements";
const CELL = "text-left px-4 py-2 align-top";
const percent = (ratio: number): string => `${Math.round(ratio * 100)}%`;

/** Operator view: one month's vendor statements, counts, confirm rate and challenge reasons. */
export default function StatementsAdmin(): React.ReactElement {
  const [period, setPeriod] = useState(lastCompleteMonth());
  const [vendors, setVendors] = useState<AdminStatementVendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const res = await fetch(`${ENDPOINT}?period=${encodeURIComponent(period)}`, {
        credentials: "include", cache: "no-store",
      });
      if (res.status === 404) { setOff(true); setVendors([]); setError(null); return; }
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(body?.error?.message ?? `Error ${res.status}`); return; }
      setOff(false); setVendors(body?.result?.vendors ?? []); setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load statements");
    } finally { setLoading(false); }
  }, [period]);
  useEffect(() => { void load(); }, [load]);
  if (off) return <div className="p-8 text-center text-slate-500">Statements are not switched on.</div>;
  return (
    <div className="space-y-4">
      <label className="text-sm text-slate-400">Month
        <input type="month" aria-label="Month" value={period} onChange={(e) => setPeriod(e.target.value)}
          className="block mt-1 px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100" />
      </label>
      {error ? <div role="alert" className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm">{error}</div> : null}
      {loading ? <div className="text-sm text-slate-400">Loading statements...</div> : null}
      {!loading && !error ? (
        <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
          {vendors.length === 0 ? <div className="p-8 text-center text-slate-500">No statement lines for {periodLabel(period)}.</div> : (
            <table className="w-full text-sm">
              <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide"><tr>
                <th className={CELL}>Vendor</th><th className={CELL}>Lines</th><th className={CELL}>Confirmed</th><th className={CELL}>Challenged</th><th className={CELL}>Unanswered</th><th className={CELL}>Confirm rate</th><th className={CELL}>Reasons</th>
              </tr></thead>
              <tbody>{vendors.map((vendor) => (
                <tr key={vendor.vendorKey} className="border-t border-slate-800">
                  <td className={CELL}>{vendor.vendorLabel}</td><td className={CELL}>{vendor.lines}</td><td className={CELL}>{vendor.confirmed}</td><td className={CELL}>{vendor.challenged}</td>
                  <td className={CELL}>{vendor.unanswered}</td><td className={CELL}>{percent(vendor.confirmRate)}</td><td className={CELL}>{vendor.reasons.length === 0 ? "—" : vendor.reasons.join("; ")}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </section>
      ) : null}
    </div>
  );
}
