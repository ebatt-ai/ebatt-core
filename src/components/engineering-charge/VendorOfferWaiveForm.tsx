"use client";

/**
 * The vendor's offer/waive form (EBATT-901; plan §4.9, V-3…V-8). A6: exactly two props, `charge`
 * and `onChange`; the parent panel decides whether to render it. The defaults pre-fill lives here
 * and runs only for a `requested` charge. A5: `parseMajorToMinor` is the only money parser, and an
 * unparseable amount shows X-5 without sending. Every visible string is a copy constant.
 */
import React, { useEffect, useState } from "react";
import { CHARGE_ERRORS, VENDOR_COPY, WAIVER_BASIS_LABELS } from "@/lib/engineering-charge/copy";
import type { ChargeDefaultsView } from "@/lib/engineering-charge/defaults";
import { parseMajorToMinor, type WaiverBasis } from "@/lib/engineering-charge/types";
import type { VendorChargeView } from "@/lib/engineering-charge/view";
import { PRICE_CURRENCIES } from "@/lib/quotes/response-schemas";

interface Body {
  result?: { charge?: VendorChargeView | null; defaults?: ChargeDefaultsView | null } | null;
  error?: { message?: string };
}

interface Props {
  charge: VendorChargeView;
  onChange: (next: VendorChargeView) => void;
}

interface Fields {
  amount: string;
  currency: string;
  terms: string;
  basis: string;
  note: string;
}

interface SendHandlers {
  charge: VendorChargeView;
  onChange: (next: VendorChargeView) => void;
  setError: (value: string | null) => void;
  setBusy: (value: boolean) => void;
}

const INPUT = "mt-1 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white";
const message = (body: Body | null, fallback: string): string =>
  typeof body?.error?.message === "string" ? body.error.message : fallback;
const amountText = (minor: number | null): string => (minor === null ? "" : (minor / 100).toFixed(2));

/** A5: build the payload in branches so `minor` is a `number` only after the null guard. */
async function sendCharge(action: "offer" | "waive", fields: Fields, handlers: SendHandlers): Promise<void> {
  const { charge, onChange, setError, setBusy } = handlers;
  setBusy(true);
  setError(null);
  let payload: Record<string, unknown>;
  if (action === "offer") {
    const minor = parseMajorToMinor(fields.amount);
    if (minor === null || fields.currency === "") {
      setError(CHARGE_ERRORS.body);
      setBusy(false);
      return;
    }
    const terms = fields.terms.trim();
    payload = { amountMinor: minor, currency: fields.currency, terms: terms === "" ? undefined : terms };
  } else {
    const note = fields.note.trim();
    payload = { basis: fields.basis === "" ? undefined : fields.basis, note: note === "" ? undefined : note };
  }
  try {
    const res = await fetch(`/api/v1/engineering-charges/${encodeURIComponent(charge.id)}/${action}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => null)) as Body | null;
    const next = body?.result?.charge ?? null;
    if (!res.ok || next === null) {
      setError(message(body, CHARGE_ERRORS.state));
      return;
    }
    onChange(next);
  } catch {
    setError(CHARGE_ERRORS.state);
  } finally {
    setBusy(false);
  }
}

interface OfferProps {
  amount: string;
  currency: string;
  terms: string;
  busy: boolean;
  onAmount: (value: string) => void;
  onCurrency: (value: string) => void;
  onTerms: (value: string) => void;
  onSend: () => void;
}

function OfferFields(props: OfferProps): React.ReactElement {
  return (
    <>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-xs text-slate-400">{VENDOR_COPY.chargeLabel}
          <input aria-label={VENDOR_COPY.chargeLabel} className={INPUT} inputMode="decimal"
            value={props.amount} onChange={(e) => props.onAmount(e.target.value)} />
        </label>
        <label className="text-xs text-slate-400">{VENDOR_COPY.currencyLabel}
          <select aria-label={VENDOR_COPY.currencyLabel} className={INPUT} value={props.currency}
            onChange={(e) => props.onCurrency(e.target.value)}>
            <option value="">—</option>
            {PRICE_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
        </label>
      </div>
      <label className="block text-xs text-slate-400">{VENDOR_COPY.termsLabel}
        <textarea aria-label={VENDOR_COPY.termsLabel} className={INPUT} rows={2} value={props.terms}
          onChange={(e) => props.onTerms(e.target.value)} />
      </label>
      <button type="button" disabled={props.busy} onClick={props.onSend}
        className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50">
        {VENDOR_COPY.sendButton}
      </button>
    </>
  );
}

interface WaiveProps {
  basis: string;
  note: string;
  busy: boolean;
  onBasis: (value: string) => void;
  onNote: (value: string) => void;
  onSend: () => void;
}

function WaiveFields(props: WaiveProps): React.ReactElement {
  return (
    <>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-xs text-slate-400">{VENDOR_COPY.waiverBasisLabel}
          <select aria-label={VENDOR_COPY.waiverBasisLabel} className={INPUT} value={props.basis}
            onChange={(e) => props.onBasis(e.target.value)}>
            <option value="">—</option>
            {(Object.keys(WAIVER_BASIS_LABELS) as WaiverBasis[]).map((key) => (
              <option key={key} value={key}>{WAIVER_BASIS_LABELS[key]}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-400">{VENDOR_COPY.waiverNoteLabel}
          <input aria-label={VENDOR_COPY.waiverNoteLabel} className={INPUT} value={props.note}
            onChange={(e) => props.onNote(e.target.value)} />
        </label>
      </div>
      <button type="button" disabled={props.busy} onClick={props.onSend}
        className="rounded border border-slate-600 px-3 py-1 text-xs text-slate-200 disabled:opacity-50">
        {VENDOR_COPY.waiveButton}
      </button>
    </>
  );
}

export default function VendorOfferWaiveForm({ charge, onChange }: Props): React.ReactElement {
  const [amount, setAmount] = useState(amountText(charge.amountMinor));
  const [currency, setCurrency] = useState(charge.currency ?? "");
  const [terms, setTerms] = useState(charge.vendorTerms ?? "");
  const [basis, setBasis] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (charge.status !== "requested") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/v1/engineering-charges/defaults?siteId=${encodeURIComponent(charge.siteId)}`,
          { credentials: "include", cache: "no-store" },
        );
        const body = (await res.json().catch(() => null)) as Body | null;
        const defaults = body?.result?.defaults ?? null;
        if (cancelled || !res.ok || defaults === null) return;
        setAmount(amountText(defaults.amountMinor));
        setCurrency(defaults.currency ?? "");
        setTerms(defaults.vendorTerms ?? "");
      } catch (err) {
        // A network failure must not surface as an unhandled rejection; the form keeps its values.
        console.warn("[VendorOfferWaiveForm] defaults load failed", err);
      }
    })();
    return () => { cancelled = true; };
  }, [charge.siteId, charge.status]);

  const send = (action: "offer" | "waive"): void => {
    void sendCharge(action, { amount, currency, terms, basis, note }, { charge, onChange, setError, setBusy });
  };

  return (
    <div className="space-y-3">
      {error !== null && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <OfferFields amount={amount} currency={currency} terms={terms} busy={busy}
        onAmount={setAmount} onCurrency={setCurrency} onTerms={setTerms} onSend={() => send("offer")} />
      <WaiveFields basis={basis} note={note} busy={busy}
        onBasis={setBasis} onNote={setNote} onSend={() => send("waive")} />
    </div>
  );
}
