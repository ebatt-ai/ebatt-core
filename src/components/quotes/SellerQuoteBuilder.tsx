"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import type { QuotePreview } from "@/lib/quotes/quote-create";
import type { QuoteView } from "@/lib/quotes/quote-types";
import {
  FIRMNESS_REASON_LABELS,
  FIRM_PRICE_LABEL,
  INDICATIVE_PRICE_LABEL,
  VENDOR_CONFIRMED_LABEL,
} from "@/lib/quotes/labels";
import QuoteLineEditor, { type EditableLine } from "./QuoteLineEditor";

const DAY = 86_400_000; let uidSeq = 0;
const dateIn = (days: number): string => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const blankLine = (): EditableLine => ({ uid: `line-${++uidSeq}`, kind: "product", description: "", quantity: 1, unitPriceMinor: 0, costMinor: null });
const money = (minor: number, currency: string): string => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(minor / 100);
interface Body { success?: boolean; result?: Record<string, unknown>; error?: { message?: string } }
const json = async (res: Response): Promise<Body | null> => { try { return (await res.json()) as Body; } catch { return null; } };
const message = (body: Body | null, fallback: string): string => typeof body?.error?.message === "string" ? body.error.message : fallback;
const invalidLine = (line: EditableLine): boolean => !Number.isInteger(line.unitPriceMinor) || (line.costMinor !== null && !Number.isInteger(line.costMinor));

export default function SellerQuoteBuilder({ rfqId }: { rfqId: string }): React.ReactElement {
  const { state } = useAuthCheck();
  const [preview, setPreview] = useState<QuotePreview | null>(null); const [quote, setQuote] = useState<QuoteView | null>(null);
  const [canSeeCost, setCanSeeCost] = useState(false); const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [marketId, setMarketId] = useState("");
  const [validUntil, setValidUntil] = useState(dateIn(30)); const [lines, setLines] = useState<EditableLine[]>([blankLine()]);

  const loadQuote = useCallback(async (id: string): Promise<void> => {
    const res = await fetch(`/api/v1/quotes/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
    const body = await json(res);
    if (res.ok && body?.success === true && body.result?.quote) setQuote(body.result.quote as QuoteView); else setError(message(body, "Could not load the quote."));
  }, []);

  useEffect(() => {
    if (state !== "authenticated") return;
    let cancelled = false;
    void (async () => { try {
      const org = await json(await fetch("/api/v1/orgs/current", { credentials: "include", cache: "no-store" })); if (cancelled) return;
      setCanSeeCost(org?.result?.canSeeCost === true);
      const res = await fetch(`/api/v1/quotes/from-rfq?rfqId=${encodeURIComponent(rfqId)}`, { credentials: "include", cache: "no-store" });
      const body = await json(res); if (cancelled) return;
      if (!res.ok || body?.success !== true || !body.result) { setError(message(body, "Could not load this RFQ for quoting.")); return; }
      const loaded = body.result as unknown as QuotePreview; setPreview(loaded); setMarketId(loaded.suggestedMarketId ?? loaded.markets[0]?.marketId ?? "");
      const existing = new URLSearchParams(window.location.search).get("quote") ?? loaded.existingQuoteId;
      if (existing) await loadQuote(existing);
    } catch { if (!cancelled) setError("Could not load this RFQ for quoting."); } })();
    return () => { cancelled = true; };
  }, [rfqId, state, loadQuote]);

  const create = async (): Promise<void> => {
    if (lines.some(invalidLine)) { setError("Enter every price as a number, for example 2000.00."); return; }
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/v1/quotes/from-rfq", { method: "POST", credentials: "include", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ rfqId, marketId, validUntil: validUntil || null, lines: lines.map(({ uid: _uid, ...rest }) => rest) }) });
      const body = await json(res);
      if (!res.ok || typeof body?.result?.quoteId !== "string") { setError(message(body, "Could not create the quote.")); return; }
      await loadQuote(body.result.quoteId);
    } catch { setError("Could not create the quote."); } finally { setBusy(false); }
  };

  const confirm = async (lineNo: number): Promise<void> => {
    if (!quote) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/v1/quotes/${quote.id}/lines/${lineNo}/confirm`, { method: "POST", credentials: "include", cache: "no-store" });
      const body = await json(res);
      if (res.ok && body?.result?.quote) setQuote(body.result.quote as QuoteView); else setError(message(body, "Could not confirm the line."));
    } catch { setError("Could not confirm the line."); } finally { setBusy(false); }
  };

  const issue = async (): Promise<void> => {
    if (!quote) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/v1/quotes/${quote.id}/issue`, { method: "POST", credentials: "include", cache: "no-store" });
      const body = await json(res);
      if (res.ok && body?.result?.quote) {
        const view = body.result.quote as QuoteView;
        setQuote(view);
        // A8: a reload resolves the issued quote instead of the create form.
        window.history.replaceState(null, "", `?quote=${encodeURIComponent(view.id)}`);
      } else setError(message(body, "Could not issue the quote."));
    } catch { setError("Could not issue the quote."); } finally { setBusy(false); }
  };

  if (state === "loading") return <p className="text-sm text-slate-400">Checking your session…</p>;
  if (state === "unauthenticated") return (
    <div className="rounded border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300"><p>Sign in to build a quote for this request.</p>
      <Link className="mt-2 inline-block text-sky-400 hover:text-sky-300" href="/auth/login">Sign in</Link></div>
  );
  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded border border-red-700 bg-red-900/30 p-3 text-sm text-red-300">{error}</p>}
      {!preview ? <p className="text-sm text-slate-400">Loading the RFQ…</p> : (
        <>
          <section><h2 className="text-lg font-medium text-white">{preview.rfq.title}</h2>
            <p className="text-sm text-slate-400">Delivery: {preview.rfq.deliveryCountry ?? "not specified"}</p>
            <p className="text-sm text-slate-400">
              Buyer: {preview.rfq.buyerName ?? "Name not given"}
              {preview.rfq.buyerCompany ? ` — ${preview.rfq.buyerCompany}` : ""}
            </p></section>
          {quote ? (
            <section className="space-y-3">
              <h3 className="text-sm font-medium text-slate-300">{quote.status === "draft" ? "Draft" : "Issued"} {quote.id}</h3>
              <ul className="space-y-2">
                {quote.lines.map((line) => (
                  <li key={line.id} className="flex items-center justify-between gap-2 rounded border border-slate-700 bg-slate-800/50 p-3 text-sm text-slate-200">
                    <span>{line.lineNo}. {line.description} <span className="text-slate-400">({line.kind})</span></span><span>{money(line.lineTotalMinor, quote.currency)}</span>
                    {line.confirmation === "indicative"
                      ? <button type="button" disabled={busy} onClick={() => void confirm(line.lineNo)} className="rounded border border-slate-600 px-2 py-1 text-xs">Confirm line {line.lineNo}</button>
                      : <span className="text-xs text-emerald-400">{VENDOR_CONFIRMED_LABEL}</span>}
                  </li>
                ))}
              </ul>
              <dl className="space-y-1 text-sm text-slate-300">
                <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(quote.subtotalMinor, quote.currency)}</dd></div>
                <div className="flex justify-between"><dt>{quote.taxName}</dt><dd>{money(quote.taxMinor, quote.currency)}</dd></div>
                <div className="flex justify-between font-medium"><dt>Total</dt><dd>{money(quote.totalMinor, quote.currency)}</dd></div>
              </dl>
              <p className="text-sm font-medium text-white">{quote.firmness === "firm" ? FIRM_PRICE_LABEL : `${INDICATIVE_PRICE_LABEL}${quote.firmnessReasons.length > 0 ? ` — ${quote.firmnessReasons.map((reason) => FIRMNESS_REASON_LABELS[reason]).join("; ")}` : ""}`}</p>
              {quote.status === "draft" && quote.firmness === "firm" && (
                <button type="button" disabled={busy} onClick={() => void issue()} className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50">Issue to buyer</button>
              )}
              {quote.issuedAt !== null && (
                <p className="text-sm text-slate-400">Issued {quote.issuedAt}. No notification is sent; share{" "}
                  <Link className="text-sky-400 hover:text-sky-300" href={`/quotes/${quote.id}`}>/quotes/{quote.id}</Link></p>
              )}
            </section>
          ) : (
            <section className="space-y-3">
              <div className="flex flex-wrap gap-3">
                <label className="text-xs text-slate-400">Market
                  <select aria-label="Market" className="mt-1 block rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white" value={marketId} onChange={(e) => setMarketId(e.target.value)}>
                    {preview.markets.map((m) => <option key={m.marketId} value={m.marketId}>{`${m.marketId} — ${m.currency} ${m.taxName} ${m.taxRateBp / 100} %`}</option>)}
                  </select></label>
                <label className="text-xs text-slate-400">Valid until
                  <input aria-label="Valid until" type="date" className="mt-1 block rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></label>
              </div>
              {lines.map((line, index) => <QuoteLineEditor key={line.uid} line={line} canSeeCost={canSeeCost} onChange={(next) => setLines((all) => all.map((l, i) => (i === index ? next : l)))} onRemove={() => setLines((all) => all.filter((_, i) => i !== index))} />)}
              <div className="flex gap-3">
                <button type="button" onClick={() => setLines((all) => [...all, blankLine()])} className="rounded border border-slate-600 px-3 py-1 text-xs text-slate-300">Add line</button>
                <button type="button" disabled={busy || marketId === ""} onClick={() => void create()} className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50">Create draft quote</button></div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
