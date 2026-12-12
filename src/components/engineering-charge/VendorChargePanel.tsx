"use client";

/**
 * The vendor's engineering-charge panel on the seller quote page (EBATT-901; plan §4.9, V-1…V-13).
 * A2: the charge load renders nothing unless the response is a vendor view WITH a charge; a
 * `site_owner` invitation's `charge: null` read is therefore invisible. A6: the panel keeps the
 * load, the `canWrite` read, visibility and the chrome, and renders the form only for a writer.
 * EBATT-903 Sprint 6 adds V-9, V-10 and V-12 (plan §4.11).
 */
import React, { useCallback, useEffect, useState } from "react";
import VendorOfferWaiveForm from "./VendorOfferWaiveForm";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import { CHARGE_ERRORS, VENDOR_COPY, formatChargeAmount } from "@/lib/engineering-charge/copy";
import { CHARGE_TRANSITIONS } from "@/lib/engineering-charge/transitions";
import { isEngineeringChargeWriter, type EngineeringChargeStatus } from "@/lib/engineering-charge/types";
import type { VendorChargeView } from "@/lib/engineering-charge/view";

interface Body {
  result?: { viewer?: string; charge?: VendorChargeView | null } | null;
  error?: { message?: string } | null;
}

interface OrgBody {
  result?: { membershipRole?: string | null } | null;
}

const editable = (status: EngineeringChargeStatus): boolean =>
  status === "requested" || status === "offered";

const money = (minor: number | null, currency: string | null): string =>
  minor === null || currency === null ? "" : formatChargeAmount(minor, currency);
const dateOf = (value: string): string => value.slice(0, 10);

/** The load, `canWrite` read and visibility state shared by the panel (today's `:27-56`). */
function useVendorCharge(rfqId: string): {
  visible: boolean;
  charge: VendorChargeView | null;
  canWrite: boolean;
  setCharge: (charge: VendorChargeView) => void;
} {
  const { state } = useAuthCheck();
  const [visible, setVisible] = useState(false);
  const [charge, setChargeState] = useState<VendorChargeView | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const setCharge = useCallback((next: VendorChargeView): void => setChargeState(next), []);

  const load = useCallback(async (): Promise<void> => {
    const res = await fetch(`/api/v1/engineering-charges?rfqId=${encodeURIComponent(rfqId)}`, {
      credentials: "include", cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as Body | null;
    if (!res.ok || body?.result?.viewer !== "vendor" || !body.result.charge) return;
    setVisible(true);
    setChargeState(body.result.charge);
  }, [rfqId]);

  useEffect(() => {
    if (state !== "authenticated") return;
    void (async () => {
      try {
        const org = await fetch("/api/v1/orgs/current", { credentials: "include", cache: "no-store" });
        const body = (await org.json().catch(() => null)) as OrgBody | null;
        setCanWrite(isEngineeringChargeWriter(body?.result?.membershipRole));
        await load();
      } catch (err) {
        // A network failure must not surface as an unhandled rejection; the panel stays hidden.
        console.warn("[VendorChargePanel] load failed", err);
      }
    })();
  }, [state, load]);

  return { visible, charge, canWrite, setCharge };
}

/** One progress POST; the returned charge replaces the panel's state on success. */
async function sendProgress(
  chargeId: string,
  step: "received" | "delivered" | "closed",
  note?: string,
  quoteId?: string,
): Promise<{ charge: VendorChargeView | null; message: string | null }> {
  try {
    const res = await fetch(`/api/v1/engineering-charges/${encodeURIComponent(chargeId)}/progress`, {
      method: "POST", credentials: "include", cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        step, ...(note === undefined ? {} : { note }), ...(quoteId === undefined ? {} : { quoteId }),
      }),
    });
    const body = (await res.json().catch(() => null)) as Body | null;
    const charge = body?.result?.charge ?? null;
    if (!res.ok || charge === null) {
      return { charge: null, message: body?.error?.message ?? CHARGE_ERRORS.state };
    }
    return { charge, message: null };
  } catch (err) {
    console.warn("[VendorChargePanel] progress failed", err);
    return { charge: null, message: CHARGE_ERRORS.state };
  }
}

/** V-10: record receipt of the accepted amount. */
function ReceivedButton({
  chargeId,
  onChange,
}: {
  chargeId: string;
  onChange: (charge: VendorChargeView) => void;
}): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const press = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await sendProgress(chargeId, "received");
    if (result.charge !== null) {
      onChange(result.charge);
      return;
    }
    setError(result.message);
    setBusy(false);
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void press()}
        disabled={busy}
        className="rounded bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
      >
        {VENDOR_COPY.receivedButton}
      </button>
      {error !== null && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/** V-12: close without a firm quote, with a note the buyer will see. */
function CloseForm({
  chargeId,
  onChange,
}: {
  chargeId: string;
  onChange: (charge: VendorChargeView) => void;
}): React.ReactElement {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const press = async (): Promise<void> => {
    const trimmed = note.trim();
    if (trimmed === "") return;
    setBusy(true);
    setError(null);
    const result = await sendProgress(chargeId, "closed", trimmed);
    if (result.charge !== null) {
      onChange(result.charge);
      return;
    }
    setError(result.message);
    setBusy(false);
  };

  return (
    <div className="space-y-2">
      <input
        aria-label={VENDOR_COPY.closeNoteLabel}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder={VENDOR_COPY.closeNoteLabel}
        className="w-full rounded border border-slate-600 bg-slate-900 p-2 text-sm text-slate-100"
      />
      <button
        type="button"
        onClick={() => void press()}
        disabled={busy || note.trim() === ""}
        className="rounded border border-slate-600 px-3 py-1.5 text-sm text-slate-200 disabled:opacity-50"
      >
        {VENDOR_COPY.closeLabel}
      </button>
      {error !== null && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/** V-11: link the issued quote and mark it delivered; X-6/X-7 arrive in the server message. */
function DeliverForm({
  chargeId,
  onChange,
}: {
  chargeId: string;
  onChange: (charge: VendorChargeView) => void;
}): React.ReactElement {
  const [quoteId, setQuoteId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const press = async (): Promise<void> => {
    const id = quoteId.trim();
    if (id === "") return;
    setBusy(true);
    setError(null);
    const result = await sendProgress(chargeId, "delivered", undefined, id);
    if (result.charge !== null) {
      onChange(result.charge);
      return;
    }
    setError(result.message);
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <input aria-label={VENDOR_COPY.deliverLabel} value={quoteId}
        onChange={(event) => setQuoteId(event.target.value)}
        className="w-full rounded border border-slate-600 bg-slate-900 p-2 text-sm text-slate-100" />
      <button type="button" onClick={() => void press()} disabled={busy || quoteId.trim() === ""}
        className="rounded bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">
        {VENDOR_COPY.deliverButton}
      </button>
      {error !== null && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </div>
  );
}

/** The state bodies: V-2's offer/waive form, V-9, V-10, V-11, V-12 and V-16. */
function VendorChargeBody({
  charge,
  canWrite,
  onChange,
}: {
  charge: VendorChargeView;
  canWrite: boolean;
  onChange: (charge: VendorChargeView) => void;
}): React.ReactElement {
  const buyerName = charge.buyer.buyerName ?? "Name not given";
  const closeable = (CHARGE_TRANSITIONS.close.from as readonly string[]).includes(charge.status);
  return (
    <>
      {editable(charge.status) && (
        <div className="space-y-3">
          <p className="text-sm text-slate-300">
            {VENDOR_COPY.requested(buyerName, charge.createdAt.slice(0, 10))}
          </p>
          {charge.buyerNote !== null && <p className="text-sm text-slate-400">{charge.buyerNote}</p>}
          {canWrite && (
            <VendorOfferWaiveForm key={charge.updatedAt} charge={charge} onChange={onChange} />
          )}
        </div>
      )}
      {(charge.status === "accepted" || charge.status === "received") && (
        <p className="text-sm text-slate-300">
          {VENDOR_COPY.accepted(
            money(charge.acceptedAmountMinor, charge.acceptedCurrency),
            dateOf(charge.acceptedAt ?? ""),
            charge.buyerContactEmail ?? "",
          )}
        </p>
      )}
      {(charge.status === "received" || charge.status === "waived") && canWrite && (
        <DeliverForm chargeId={charge.id} onChange={onChange} />
      )}
      {charge.status === "received" && charge.receivedAmountMinor !== null &&
        charge.receivedCurrency !== null && (
          <p className="text-sm text-slate-400">
            {VENDOR_COPY.creditNotice(money(charge.receivedAmountMinor, charge.receivedCurrency))}
          </p>
        )}
      {charge.status === "accepted" && canWrite && (
        <ReceivedButton chargeId={charge.id} onChange={onChange} />
      )}
      {closeable && canWrite && <CloseForm chargeId={charge.id} onChange={onChange} />}
    </>
  );
}

export default function VendorChargePanel({ rfqId }: { rfqId: string }): React.ReactElement | null {
  const { visible, charge, canWrite, setCharge } = useVendorCharge(rfqId);
  if (!visible || charge === null) return null;
  return (
    <section
      aria-label={VENDOR_COPY.heading}
      className="mb-6 space-y-3 rounded border border-slate-700 bg-slate-800/50 p-4"
    >
      <h2 className="text-lg font-medium text-white">{VENDOR_COPY.heading}</h2>
      <p className="text-sm text-slate-400">{VENDOR_COPY.noShare}</p>
      <VendorChargeBody charge={charge} canWrite={canWrite} onChange={setCharge} />
    </section>
  );
}
