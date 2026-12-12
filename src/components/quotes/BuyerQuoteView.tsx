"use client";

/**
 * Buyer quote page for a generic `q_` quote (EBATT-666 Sprint 4, spec §4.7 with A2).
 *
 * Reads `GET /api/v1/quotes/{id}` and renders only stored state: quote header, the read-time
 * firmness badge, one row per quote line, the derived line history and the totals. The read masks
 * seller cost for a buyer; a seller with cost visibility who opens this page does receive it, so
 * the guarantee is that this view never reads the cost or provenance fields. It renders one
 * action, the buyer's accept control (EBATT-668), which also never reads the seller cost or
 * provenance fields.
 *
 * The root `data-testid="buyer-quote-view"` wraps every state, including the initial auth probe:
 * the §8.A page leg (RA-666i) looks for the attribute in server-rendered HTML.
 */
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import type {
  QuoteLine,
  QuoteLineHistory,
  QuoteLineHistoryEntry,
  QuoteView,
} from "@/lib/quotes/quote-types";
import type { BuyerLetterStatus } from "@/lib/quotes/letter-vendor-view";
import { letterWaitingCopy, type LetterWaitingState } from "@/lib/quotes/letter-of-intent";
import { INDICATIVE_PRICE_LABEL, VENDOR_CONFIRMED_LABEL } from "@/lib/quotes/labels";
import BuyerChargePanel from "@/components/engineering-charge/BuyerChargePanel";
import FirmnessBadge from "./FirmnessBadge";
import AcceptQuoteControl from "./AcceptQuoteControl";

const MINOR_PER_UNIT = 100;
const LOAD_ERROR = "Could not load the quote.";

interface QuoteBodyResponse {
  success?: boolean;
  result?: { quote?: QuoteView };
}

interface LetterStatusResponse {
  success?: boolean;
  result?: { status?: BuyerLetterStatus };
}

const money = (minor: number, currency: string): string =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(minor / MINOR_PER_UNIT);

/** One quote line: stored terms only, and the pinned per-line badge from its confirmation. */
function LineRow({ line, currency }: { line: QuoteLine; currency: string }): React.ReactElement {
  const badge = line.confirmation === "confirmed" ? VENDOR_CONFIRMED_LABEL : INDICATIVE_PRICE_LABEL;
  return (
    <li data-testid="quote-line" className="rounded border border-slate-700 bg-slate-800/50 p-3 text-sm text-slate-200">
      <p>{line.lineNo}. {line.description} <span className="text-slate-400">({line.kind})</span></p>
      <p className="text-slate-400">Qty {line.quantity} · Unit {money(line.unitPriceMinor, currency)} · Line total {money(line.lineTotalMinor, currency)}</p>
      <p className="text-xs text-emerald-400">{badge}</p>
    </li>
  );
}

/** One history entry: its pinned label, the model and the non-null envelope facts with units. */
function HistoryEntry(
  { entry, defaultCurrency }: { entry: QuoteLineHistoryEntry; defaultCurrency: string },
): React.ReactElement {
  const facts = [
    entry.ruHeight !== null ? `${entry.ruHeight} U` : null,
    entry.widthMm !== null ? `${entry.widthMm} mm` : null,
    entry.depthMm !== null ? `${entry.depthMm} mm` : null,
    entry.weightKg !== null ? `${entry.weightKg} kg` : null,
  ].filter((fact): fact is string => fact !== null);
  return (
    <li className="rounded border border-slate-700 bg-slate-900/40 p-2 text-xs text-slate-300">
      <p className="font-medium">{entry.label}</p>
      {entry.modelNumber !== null && <p>{entry.modelNumber}</p>}
      {facts.length > 0 && <p>{facts.join(" · ")}</p>}
      {entry.unitPriceMinor !== null && <p>{money(entry.unitPriceMinor, entry.currency ?? defaultCurrency)}</p>}
    </li>
  );
}

/** The derived line history. Absent entirely when the read returned no entries. */
function LineHistoryList(
  { history, currency }: { history: QuoteLineHistory[]; currency: string },
): React.ReactElement | null {
  if (history.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium text-slate-300">Line history</h3>
      <ul className="space-y-3">
        {history.map((line) => (
          <li key={line.lineNo}>
            <p className="text-xs text-slate-400">Line {line.lineNo}</p>
            <ul className="space-y-1">
              {line.entries.map((entry, index) => (
                <HistoryEntry
                  key={`${line.lineNo}-${index}`}
                  entry={entry}
                  defaultCurrency={currency}
                />
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Stored subtotal, tax and total, formatted from integer minor units (ADR-052). */
function Totals({ quote }: { quote: QuoteView }): React.ReactElement {
  return (
    <dl className="space-y-1 text-sm text-slate-300">
      <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(quote.subtotalMinor, quote.currency)}</dd></div>
      <div className="flex justify-between"><dt>{quote.taxName}</dt><dd>{money(quote.taxMinor, quote.currency)}</dd></div>
      <div className="flex justify-between font-medium"><dt>Total</dt><dd>{money(quote.totalMinor, quote.currency)}</dd></div>
    </dl>
  );
}

/** The loaded quote. Split out so `BuyerQuoteView` itself stays a small state machine. */
function QuoteBody(
  { quote, onAccepted }: { quote: QuoteView; onAccepted: (view: QuoteView) => void },
): React.ReactElement {
  return (
    <section className="space-y-4">
      <header className="space-y-2">
        <h2 className="text-lg font-medium text-white">Quote {quote.id}</h2>
        <p className="text-sm text-slate-400">Status: {quote.status}</p>
        {quote.issuedAt !== null && <p className="text-sm text-slate-400">Issued {quote.issuedAt}</p>}
        <p className="text-sm text-slate-400">
          {quote.validUntil !== null ? `Valid until ${quote.validUntil}` : "No validity date"}
        </p>
        <FirmnessBadge firmness={quote.firmness} reasons={quote.firmnessReasons} />
      </header>
      {quote.rfqId !== null && <BuyerChargePanel rfqId={quote.rfqId} />}
      <ul className="space-y-2">
        {quote.lines.map((line) => <LineRow key={line.id} line={line} currency={quote.currency} />)}
      </ul>
      <LineHistoryList history={quote.lineHistory} currency={quote.currency} />
      <Totals quote={quote} />
      <AcceptQuoteControl quote={quote} onAccepted={onAccepted} />
    </section>
  );
}

export default function BuyerQuoteView({ quoteId }: { quoteId: string }): React.ReactElement {
  const { state } = useAuthCheck();
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [waiting, setWaiting] = useState<string | null>(null);
  const quoteStatus = quote?.status ?? null;

  useEffect(() => {
    if (state !== "authenticated") return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch(`/api/v1/quotes/${encodeURIComponent(quoteId)}`, {
          credentials: "include",
          cache: "no-store",
        });
        if (cancelled) return;
        if (res.status === 404) { setError("Quote not found"); return; }
        if (!res.ok) { setError(LOAD_ERROR); return; }
        const body = (await res.json()) as QuoteBodyResponse | null;
        if (cancelled) return;
        if (body?.success === true && body.result?.quote) { setQuote(body.result.quote); return; }
        setError(LOAD_ERROR);
      } catch (_error) {
        if (!cancelled) setError(LOAD_ERROR);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [quoteId, state]);

  useEffect(() => {
    if (state !== "authenticated" || quoteStatus !== "accepted") {
      setWaiting(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/v1/quotes/${encodeURIComponent(quoteId)}/letter/status`, {
          credentials: "include",
          cache: "no-store",
        });
        if (cancelled || !res.ok) return;
        const body = (await res.json()) as LetterStatusResponse | null;
        if (cancelled || body?.success !== true) return;
        const status = body.result?.status;
        if (status === undefined) return;
        const letterState: LetterWaitingState =
          status.vendorAgreedAt !== null
            ? "agreed"
            : status.lapsed
              ? "lapsed"
              : status.vendorEmail;
        const agreement =
          status.vendorAgreedAt !== null &&
          status.agreedByName !== null &&
          status.agreedByTitle !== null
            ? {
                name: status.agreedByName,
                title: status.agreedByTitle,
                agreedAt: status.vendorAgreedAt,
              }
            : null;
        setWaiting(letterWaitingCopy(letterState, agreement));
      } catch (_error) {
        // The waiting sentence is additive: a failed read stays dark rather than erroring the page.
      }
    })();
    return () => { cancelled = true; };
  }, [quoteId, state, quoteStatus]);

  return (
    <div data-testid="buyer-quote-view" className="space-y-6">
      {state === "loading" && <p className="text-sm text-slate-400">Checking your session…</p>}
      {state === "unauthenticated" && (
        <div className="rounded border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300">
          <p>Sign in to view this quote.</p>
          <Link className="mt-2 inline-block text-sky-400 hover:text-sky-300" href="/auth/login">Sign in</Link>
        </div>
      )}
      {state === "authenticated" && error !== null && (
        <p role="alert" className="rounded border border-red-700 bg-red-900/30 p-3 text-sm text-red-300">{error}</p>
      )}
      {state === "authenticated" && error === null && loading && (
        <p className="text-sm text-slate-400">Loading the quote…</p>
      )}
      {state === "authenticated" && error === null && quote !== null && (
        <QuoteBody quote={quote} onAccepted={setQuote} />
      )}
      {waiting !== null && (
        <p data-testid="letter-waiting" className="text-sm text-slate-400">{waiting}</p>
      )}
    </div>
  );
}
