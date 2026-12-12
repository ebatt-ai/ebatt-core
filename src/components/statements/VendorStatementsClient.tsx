"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CREDIT_LINE_DESCRIPTION } from "@/lib/engineering-charge/copy";
import { isPeriod, lastCompleteMonth, periodLabel } from "@/lib/statements/period";
import {
  STATEMENT_REASON_MAX_CHARS, type StatementCurrencyTotal, type StatementEntry,
  type StatementLine, type StatementOrderEntry, type StatementQuoteKind, type StatementVerdict,
} from "@/lib/statements/types";

/** The owner's copy of PRD §5.5, word for word. Exported so a test pins it without a render. */
export const STATEMENT_COPY = {
  heading: (month: string) => `Statement for ${month}`,
  lede: (month: string) => `These are the quotes of yours that a buyer accepted in ${month}. eBatt charges no fee on them. Tell us whether each line is right.`,
  columns: ["Quote", "Accepted on", "Order value", "Fee", "Your answer"],
  fee: "No fee",
  confirm: "Confirm",
  challenge: "Challenge",
  reasonLabel: "Why is this line wrong?",
  empty: (month: string) => `No buyer accepted a quote of yours in ${month}.`,
  valueNotRecorded: "value not recorded",
  ledgerLede: (month: string) =>
    `These are the entries on your statement for ${month}. eBatt charges no fee on any entry; an engineering charge is your own charge, not an eBatt fee. Confirm or challenge each order.`,
  entryColumns: ["Entry", "Date", "Amount", "Fee", "Your answer"],
  received: "Engineering charge received",
  netTotal: (currency: string) => `Net total (${currency})`,
  noAnswer: "—",
} as const;

const ENDPOINT = "/api/v1/vendor/statements";
const VERDICT = "/api/v1/vendor/statements/verdict";
const CELL = "text-left px-4 py-2";
type Body = {
  error?: { message?: string };
  result?: {
    period: string; lines: StatementLine[];
    entries?: StatementEntry[]; totals?: StatementCurrencyTotal[];
  };
};
/** The fields the shipped verdict post needs; both a statement line and an order entry have them. */
type AnswerTarget = { quoteKind: StatementQuoteKind; quoteRef: string };
const keyOf = (target: AnswerTarget): string => `${target.quoteKind}:${target.quoteRef}`;
const entryKey = (entry: StatementEntry): string =>
  entry.kind === "order" ? `order:${entry.quoteKind}:${entry.quoteRef}`
    : entry.kind === "charge_received" ? `received:${entry.chargeId}`
      : `credit:${entry.chargeId}:${entry.quoteRef}`;
const acceptedOn = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(d);
};
/** Integer minor units. A null value (never recorded) prints the copy, never 0. */
const orderValue = (minor: number | null, currency: string): string =>
  minor === null ? STATEMENT_COPY.valueNotRecorded : new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
/** A ledger amount is signed: `narrowSymbol` keeps the spec's `+$`/`-$` strings for AUD. */
const signedAmount = (minor: number | null, currency: string): string =>
  minor === null ? STATEMENT_COPY.valueNotRecorded
    : new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol", signDisplay: "always" }).format(minor / 100);
const entryLabel = (entry: StatementEntry): string =>
  entry.kind === "order" ? entry.quoteRef
    : entry.kind === "charge_received" ? STATEMENT_COPY.received
      : CREDIT_LINE_DESCRIPTION;
const answerText = (entry: StatementOrderEntry): string =>
  entry.verdict ? (entry.verdict.verdict === "confirmed" ? "Confirmed" : "Challenged") : STATEMENT_COPY.noAnswer;

export default function VendorStatementsClient(): React.ReactElement {
  const [period, setPeriod] = useState(lastCompleteMonth());
  const [lines, setLines] = useState<StatementLine[]>([]);
  const [entries, setEntries] = useState<StatementEntry[] | undefined>(undefined);
  const [totals, setTotals] = useState<StatementCurrencyTotal[] | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ line: AnswerTarget; reason: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const res = await fetch(`${ENDPOINT}?period=${encodeURIComponent(period)}`, { credentials: "include", cache: "no-store" });
      const body = (await res.json().catch(() => null)) as Body | null;
      if (!res.ok) { setError(body?.error?.message ?? `Error ${res.status}`); return; }
      setLines(body?.result?.lines ?? []);
      setEntries(body?.result?.entries);
      setTotals(body?.result?.totals);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your statement");
    } finally { setLoading(false); }
  }, [period]);

  useEffect(() => { void load(); }, [load]);

  async function submit(target: AnswerTarget, verdict: StatementVerdict): Promise<void> {
    const reason = verdict === "challenged" ? (answer?.reason ?? "").trim() : undefined;
    if (verdict === "challenged" && reason === "") { setError("Please say why this line is wrong."); return; }
    setBusy(keyOf(target));
    try {
      const res = await fetch(VERDICT, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quoteKind: target.quoteKind, quoteRef: target.quoteRef, verdict, reason }) });
      const body = (await res.json().catch(() => null)) as Body | null;
      if (!res.ok) { setError(body?.error?.message ?? `Error ${res.status}`); return; }
      setAnswer(null); await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your answer");
    } finally { setBusy(null); }
  }

  const month = periodLabel(period);
  const ledger = entries !== undefined && entries.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">{STATEMENT_COPY.heading(month)}</h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">{ledger ? STATEMENT_COPY.ledgerLede(month) : STATEMENT_COPY.lede(month)}</p>
        </div>
        <label className="text-sm text-slate-400">Month
          <input type="month" aria-label="Month" value={period} onChange={(e) => { if (isPeriod(e.target.value)) setPeriod(e.target.value); }} className="block mt-1 px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100" />
        </label>
      </div>
      {error ? <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm">{error}</div> : null}
      {loading ? <div className="text-sm text-slate-400">Loading statement...</div> : null}
      {!loading && !ledger && lines.length === 0 ? <div className="p-8 text-center text-slate-500">{STATEMENT_COPY.empty(month)}</div> : null}
      {!loading && !ledger && lines.length > 0 ? (
        <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide"><tr>
              {STATEMENT_COPY.columns.map((column) => <th key={column} className={CELL}>{column}</th>)}
            </tr></thead>
            <tbody>{lines.map((line) => (
              <tr key={keyOf(line)} className="border-t border-slate-800">
                <td className={CELL}>{line.quoteRef}</td>
                <td className={CELL}>{acceptedOn(line.acceptedAt)}</td>
                <td className={CELL}>{orderValue(line.orderValueMinor, line.currency)}</td>
                <td className={CELL}>{STATEMENT_COPY.fee}</td>
                <td className={CELL}>
                  <div>{line.verdict ? (line.verdict.verdict === "confirmed" ? "Confirmed" : "Challenged") : "—"}</div>
                  <div className="flex gap-2 mt-2">
                    <button type="button" disabled={busy === keyOf(line)} onClick={() => void submit(line, "confirmed")} className="px-2 py-1 rounded bg-blue-600 text-white text-xs disabled:opacity-50">{STATEMENT_COPY.confirm}</button>
                    <button type="button" disabled={busy === keyOf(line)} onClick={() => setAnswer({ line, reason: "" })} className="px-2 py-1 rounded bg-slate-700 text-slate-200 text-xs disabled:opacity-50">{STATEMENT_COPY.challenge}</button>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      ) : null}
      {!loading && ledger ? (
        <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide"><tr>
              {STATEMENT_COPY.entryColumns.map((column) => <th key={column} className={CELL}>{column}</th>)}
            </tr></thead>
            <tbody>{entries.map((entry) => (
              <tr key={entryKey(entry)} className="border-t border-slate-800">
                <td className={CELL}>{entryLabel(entry)}</td>
                <td className={CELL}>{acceptedOn(entry.at)}</td>
                <td className={CELL}>{signedAmount(entry.amountMinor, entry.currency)}</td>
                <td className={CELL}>{STATEMENT_COPY.fee}</td>
                <td className={CELL}>
                  {entry.kind === "order" ? (
                    <>
                      <div>{answerText(entry)}</div>
                      <div className="flex gap-2 mt-2">
                        <button type="button" disabled={busy === keyOf(entry)} onClick={() => void submit(entry, "confirmed")} className="px-2 py-1 rounded bg-blue-600 text-white text-xs disabled:opacity-50">{STATEMENT_COPY.confirm}</button>
                        <button type="button" disabled={busy === keyOf(entry)} onClick={() => setAnswer({ line: entry, reason: "" })} className="px-2 py-1 rounded bg-slate-700 text-slate-200 text-xs disabled:opacity-50">{STATEMENT_COPY.challenge}</button>
                      </div>
                    </>
                  ) : STATEMENT_COPY.noAnswer}
                </td>
              </tr>
            ))}</tbody>
            <tfoot>{totals?.map((total) => (
              <tr key={total.currency} className="border-t border-slate-700 bg-slate-800/40 text-slate-200">
                <td className={CELL} colSpan={2}>{STATEMENT_COPY.netTotal(total.currency)}</td>
                <td className={CELL}>{signedAmount(total.netMinor, total.currency)}</td>
                <td className={CELL} colSpan={2} />
              </tr>
            ))}</tfoot>
          </table>
        </section>
      ) : null}
      {answer ? (
        <div className="rounded-lg border border-slate-700 bg-slate-900 p-4">
          <label className="block text-sm text-slate-300">{STATEMENT_COPY.reasonLabel}
            <textarea aria-label={STATEMENT_COPY.reasonLabel} value={answer.reason} rows={3} maxLength={STATEMENT_REASON_MAX_CHARS} onChange={(e) => setAnswer({ line: answer.line, reason: e.target.value.slice(0, STATEMENT_REASON_MAX_CHARS) })} className="block w-full mt-1 px-2 py-1.5 rounded bg-slate-900 border border-slate-600 text-slate-100" />
          </label>
          <button type="button" disabled={busy === keyOf(answer.line)} onClick={() => void submit(answer.line, "challenged")} className="mt-2 px-3 py-1.5 rounded bg-amber-600 text-white text-sm disabled:opacity-50">Submit challenge</button>
        </div>
      ) : null}
    </div>
  );
}
