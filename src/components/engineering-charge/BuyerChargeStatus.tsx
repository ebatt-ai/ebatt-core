"use client";

/**
 * The buyer's engineering-charge state on the RFQ and quote pages (EBATT-903 Sprint 5; plan §4.9,
 * §0 A1). Presentational only: it renders the shared state, the common terms and the withdraw
 * control, and never fetches. Sprint 6's `BuyerChargeOffer` owns `offered` (S-6/S-21); this
 * component renders nothing for it.
 */
import React, { useState } from "react";
import Link from "next/link";
import {
  BUYER_COPY,
  CHARGE_ERRORS,
  formatChargeAmount,
} from "@/lib/engineering-charge/copy";
import type { BuyerChargeView } from "@/lib/engineering-charge/view";

interface Props {
  charge: BuyerChargeView;
  canWrite: boolean;
  onWithdraw: () => Promise<string | null>;
}

function dateOf(value: string): string {
  return value.slice(0, 10);
}

function money(minor: number | null, currency: string | null): string {
  if (minor === null || currency === null) return "";
  return formatChargeAmount(minor, currency);
}

/** S-5, S-12–S-18: the one state sentence for this charge. */
function StatusCopy({ charge }: { charge: BuyerChargeView }): React.ReactElement | null {
  const name = charge.vendorDisplayName;
  switch (charge.status) {
    case "requested":
      return <p className="text-sm text-slate-300">{BUYER_COPY.requested(name, dateOf(charge.createdAt))}</p>;
    case "waived":
      return <p className="text-sm text-slate-300">{BUYER_COPY.waived(name)}</p>;
    case "accepted": {
      const amount = money(charge.acceptedAmountMinor, charge.acceptedCurrency);
      // Defensive only: acceptCharge always writes both fields.
      if (amount === "") return <p className="text-sm text-slate-300">{CHARGE_ERRORS.state}</p>;
      return (
        <p className="text-sm text-slate-300">
          {BUYER_COPY.accepted(name, amount, dateOf(charge.acceptedAt ?? ""))}
        </p>
      );
    }
    case "received":
      return (
        <p className="text-sm text-slate-300">
          {BUYER_COPY.received(name, dateOf(charge.receivedAt ?? ""))}
        </p>
      );
    case "delivered":
      return <p className="text-sm text-slate-300">{BUYER_COPY.delivered(name, dateOf(charge.updatedAt))}</p>;
    case "vendor_closed":
      return (
        <p className="text-sm text-slate-300">
          {BUYER_COPY.vendorClosed(name, dateOf(charge.updatedAt), charge.closedNote ?? "")}
        </p>
      );
    case "declined":
      return <p className="text-sm text-slate-300">{BUYER_COPY.declined(dateOf(charge.updatedAt))}</p>;
    case "withdrawn":
      return <p className="text-sm text-slate-300">{BUYER_COPY.withdrawn(dateOf(charge.updatedAt))}</p>;
    case "offered":
      // S-6/S-21 belong to BuyerChargeOffer (sprint 6).
      return null;
  }
}

/** S-7/S-20 for accepted and received; S-15's link and S-23 for delivered. */
function CommonTerms({ charge }: { charge: BuyerChargeView }): React.ReactElement | null {
  const name = charge.vendorDisplayName;
  if (charge.status === "accepted" || charge.status === "received") {
    return (
      <>
        <p className="text-sm text-slate-400">{BUYER_COPY.nonRefundable(name)}</p>
        <p className="text-sm text-slate-400">{BUYER_COPY.disputes(name)}</p>
      </>
    );
  }
  if (charge.status === "delivered") {
    const credited = money(charge.creditedAmountMinor, charge.creditedCurrency);
    return (
      <>
        {charge.deliveredQuoteId !== null && (
          <Link className="text-sm text-sky-400" href={`/quotes/${charge.deliveredQuoteId}`}>
            {BUYER_COPY.deliveredLink}
          </Link>
        )}
        {charge.creditedAmountMinor !== null && charge.creditedCurrency !== null && (
          <p className="text-sm text-slate-400">{BUYER_COPY.creditApplied(name, credited)}</p>
        )}
      </>
    );
  }
  return null;
}

/** S-11a: only `requested` and `waived` render this, and only for a writer. */
function WithdrawButton({ onWithdraw }: { onWithdraw: () => Promise<string | null> }): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const press = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const message = await onWithdraw();
    setError(message);
    setBusy(false);
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void press()}
        disabled={busy}
        className="rounded border border-slate-600 px-3 py-1.5 text-sm text-slate-200 disabled:opacity-50"
      >
        {BUYER_COPY.withdrawButton}
      </button>
      {error !== null && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

export default function BuyerChargeStatus({ charge, canWrite, onWithdraw }: Props): React.ReactElement {
  const withdrawable = canWrite && (charge.status === "requested" || charge.status === "waived");
  return (
    <div className="space-y-2">
      <StatusCopy charge={charge} />
      <CommonTerms charge={charge} />
      {withdrawable && <WithdrawButton onWithdraw={onWithdraw} />}
    </div>
  );
}
