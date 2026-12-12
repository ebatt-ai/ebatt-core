"use client";

/**
 * The buyer's offer controls (EBATT-903 Sprint 6; plan §4.8). Presentational: it renders S-6, S-7,
 * S-21 and S-8 from the charge prop, and S-9/S-10/S-11 for a writer, calling the panel's `onAccept`
 * and `onDecline`. The parent replaces the charge from a 200 response; a 409 `charge_changed`
 * reloads and the new amount arrives through the prop, while S-19 stays in this alert.
 */
import React, { useState } from "react";
import {
  BUYER_COPY,
  CHARGE_ERRORS,
  ENGINEERING_CHARGE_WORDING_VERSION,
  formatChargeAmount,
} from "@/lib/engineering-charge/copy";
import type { BuyerChargeView } from "@/lib/engineering-charge/view";

interface Props {
  charge: BuyerChargeView;
  canWrite: boolean;
  onAccept: (payload: Record<string, unknown>) => Promise<string | null>;
  onDecline: () => Promise<string | null>;
}

export default function BuyerChargeOffer({ charge, canWrite, onAccept, onDecline }: Props): React.ReactElement {
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountMinor = charge.amountMinor;
  const currency = charge.currency;

  // A charge without an amount cannot be accepted; show X-3 rather than a form.
  if (amountMinor === null || currency === null) {
    return <p className="text-sm text-slate-300">{CHARGE_ERRORS.state}</p>;
  }
  const amount = formatChargeAmount(amountMinor, currency);
  const name = charge.vendorDisplayName;

  const accept = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const message = await onAccept({
      amountMinor,
      currency,
      wordingVersion: ENGINEERING_CHARGE_WORDING_VERSION,
      contactConsent: true,
    });
    // A null message means the parent replaced this component's charge; it may already be unmounted.
    if (message === null) return;
    setError(message);
    setBusy(false);
  };

  const decline = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const message = await onDecline();
    if (message === null) return;
    setError(message);
    setBusy(false);
  };

  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-300">{BUYER_COPY.offered(name, amount)}</p>
      <p className="text-sm text-slate-400">{BUYER_COPY.nonRefundable(name)}</p>
      <p className="text-sm text-slate-400">{BUYER_COPY.creditPromise(name, amount)}</p>
      {charge.vendorTerms !== null && (
        <p className="text-sm text-slate-400">{BUYER_COPY.terms(name, charge.vendorTerms)}</p>
      )}
      {canWrite && (
        <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              className="mt-1"
            />
            <span>{BUYER_COPY.consent(name)}</span>
          </label>
          {error !== null && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void accept()}
              disabled={busy || !consent}
              className="rounded bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
            >
              {BUYER_COPY.acceptButton(amount)}
            </button>
            <button
              type="button"
              onClick={() => void decline()}
              disabled={busy}
              className="rounded border border-slate-600 px-3 py-1.5 text-sm text-slate-200 disabled:opacity-50"
            >
              {BUYER_COPY.declineButton}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
