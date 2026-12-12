"use client";
import React, { useCallback, useEffect, useState } from "react";
import type { UsageCountRow, UsageReport } from "@/lib/usage/types";
const ENDPOINT = "/api/v1/admin/usage";
const CSV_HEADER = "month,tenant,segment,kind,count";
const CELL = "text-left px-4 py-2";
function escapeCsv(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
/** The CSV contract, exported so a test can assert it without a DOM blob. */
export function toUsageCsv(rows: UsageCountRow[]): string {
  const lines = rows.map((row) =>
    [row.month, row.tenantId, row.segment, row.kind, String(row.count)].map(escapeCsv).join(","),
  );
  return [CSV_HEADER, ...lines].join("\n");
}
export default function UsageCountsAdmin(): React.ReactElement {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [tenant, setTenant] = useState("");
  const [report, setReport] = useState<UsageReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ month });
      if (tenant) query.set("tenant", tenant);
      const res = await fetch(`${ENDPOINT}?${query}`, { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setReport(body?.result ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load usage");
    } finally {
      setLoading(false);
    }
  }, [month, tenant]);
  useEffect(() => {
    void load();
  }, [load]);
  function downloadCsv(): void {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([toUsageCsv(report.rows)], { type: "text/csv" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = `usage-${report.month}.csv`; anchor.click();
    URL.revokeObjectURL(url);
  }
  const tenantIds = report ? Array.from(new Set(report.rows.map((row) => row.tenantId))) : [];
  if (tenant && !tenantIds.includes(tenant)) tenantIds.push(tenant);
  const quotesIssued = report ? report.quotesByTenant.reduce((sum, row) => sum + row.quotesIssued, 0) : 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-slate-400">Month
          <input type="month" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className="block mt-1 px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100" />
        </label>
        <label className="text-sm text-slate-400">Tenant
          <select aria-label="Tenant" value={tenant} onChange={(e) => setTenant(e.target.value)} className="block mt-1 px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100">
            <option value="">All tenants</option>
            {tenantIds.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <button type="button" onClick={downloadCsv} disabled={report === null} className="px-3 py-1.5 rounded bg-cyan-600 text-white text-sm disabled:opacity-50">Download CSV</button>
      </div>
      {error ? <div role="alert" className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm">{error}</div> : null}
      {loading ? <div className="text-sm text-slate-400">Loading usage...</div> : null}
      {report ? (
        <>
          <div className="text-sm text-slate-300 space-x-4">
            <span>External accounts: {report.externalAccounts[0]?.externalAccounts ?? 0}</span>
            <span>Quotes issued: {quotesIssued}</span>
            {Object.entries(report.totals).map(([kind, count]) => <span key={kind}>{kind}: {count}</span>)}
          </div>
          <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
            {report.rows.length === 0 ? <div className="p-8 text-center text-slate-500">No usage</div> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide"><tr>
                  <th className={CELL}>Month</th><th className={CELL}>Tenant</th><th className={CELL}>Segment</th><th className={CELL}>Kind</th><th className={CELL}>Count</th>
                </tr></thead>
                <tbody>{report.rows.map((row) => (
                  <tr key={`${row.tenantId}-${row.segment}-${row.kind}`} className="border-t border-slate-800">
                    <td className={CELL}>{row.month}</td><td className={CELL}>{row.tenantId}</td><td className={CELL}>{row.segment}</td><td className={CELL}>{row.kind}</td><td className={CELL}>{row.count}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </section>
          <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
            {report.quotesByTenant.length === 0 ? <div className="p-8 text-center text-slate-500">No quotes</div> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide"><tr>
                  <th className={CELL}>Tenant</th><th className={CELL}>Label</th><th className={CELL}>Quotes</th>
                </tr></thead>
                <tbody>{report.quotesByTenant.map((row) => (
                  <tr key={`${row.month}-${row.tenantId ?? row.tenantLabel}`} className="border-t border-slate-800">
                    <td className={CELL}>{row.tenantId ?? "—"}</td><td className={CELL}>{row.tenantLabel}</td><td className={CELL}>{row.quotesIssued}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
