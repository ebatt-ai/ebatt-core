"use client";

/**
 * The buyer's engineering-charge panel on the RFQ page (EBATT-903 Sprint 4; plan §4.7, §0 A1/A2).
 * Sprint 4 renders the request form when no charge exists; sprint 5 renders `BuyerChargeStatus`
 * for every status; sprint 6 renders `BuyerChargeOffer` for `offered` and `BuyerChargeStatus`
 * for every other status.
 * A2: the charge GET runs first, and `/orgs/current` runs only after a `buyer` read says the
 * feature is available, so a hidden panel costs exactly one GET and renders nothing.
 */
import React, { useCallback, useEffect, useState } from "react";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import { BUYER_COPY, CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import type { BuyerChargeView } from "@/lib/engineering-charge/view";
import { QUOTE_WRITE_ROLES } from "@/lib/quotes/quote-types";
import BuyerChargeOffer from "./BuyerChargeOffer";
import BuyerChargeStatus from "./BuyerChargeStatus";

interface BuyerRead {
  available: boolean;
  vendorDisplayName?: string;
  viewer: string;
  charge: BuyerChargeView | null;
}

interface ReadBody {
  result?: BuyerRead | null;
}

interface OrgBody {
  result?: { membershipRole?: string | null } | null;
}

interface CreateBody {
  result?: { charge?: BuyerChargeView | null } | null;
  error?: { message?: string } | null;
}

interface ActionBody {
  result?: { charge?: BuyerChargeView | null } | null;
  error?: { message?: string; details?: { code?: string } | null } | null;
}

/** One GET as JSON, with A2's logging: a 404 is silent, only a network failure or an HTTP ≥ 500 warns. */
async function readJson<T>(url: string): Promise<{ ok: boolean; body: T | null }> {
  try {
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    const body = (await res.json().catch(() => null)) as T | null;
    if (!res.ok && res.status >= 500) console.warn(`[BuyerChargePanel] ${url} answered ${res.status}`);
    return { ok: res.ok, body };
  } catch (err) {
    // A hidden panel must not surface an unhandled rejection.
    console.warn(`[BuyerChargePanel] ${url} failed`, err);
    return { ok: false, body: null };
  }
}

function useChargeRead(rfqId: string, authenticated: boolean): { read: BuyerRead | null; reload: () => void } {
  const [read, setRead] = useState<BuyerRead | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback((): void => setNonce((n) => n + 1), []);
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    void (async () => {
      const { ok, body } = await readJson<ReadBody>(
        `/api/v1/engineering-charges?rfqId=${encodeURIComponent(rfqId)}`,
      );
      if (cancelled) return;
      setRead(ok && body?.result ? body.result : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [rfqId, authenticated, nonce]);
  return { read, reload };
}

/** A2 (binding): fetch the membership role only once the panel is known to be visible. */
function useCanWrite(enabled: boolean): boolean {
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setCanWrite(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { ok, body } = await readJson<OrgBody>("/api/v1/orgs/current");
      if (cancelled) return;
      const role = ok && body?.result ? body.result.membershipRole ?? "" : "";
      setCanWrite((QUOTE_WRITE_ROLES as readonly string[]).includes(role));
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return canWrite;
}

/** One create POST; returns an error message, or null after handing a 201 charge to `onCreated`. */
async function submitRequest(
  rfqId: string,
  trimmedNote: string,
  onCreated: (charge: BuyerChargeView) => void,
  onReload: () => void,
): Promise<string | null> {
  try {
    const res = await fetch("/api/v1/engineering-charges", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(trimmedNote === "" ? { rfqId } : { rfqId, note: trimmedNote }),
    });
    const body = (await res.json().catch(() => null)) as CreateBody | null;
    const charge = body?.result?.charge ?? null;
    if (res.status === 201 && charge !== null) {
      onCreated(charge);
      return null;
    }
    if (res.status === 409) onReload();
    return body?.error?.message ?? CHARGE_ERRORS.state;
  } catch {
    return CHARGE_ERRORS.state;
  }
}

function RequestFields({
  name,
  note,
  busy,
  error,
  setNote,
  submit,
}: {
  name: string;
  note: string;
  busy: boolean;
  error: string | null;
  setNote: (value: string) => void;
  submit: () => void;
}): React.ReactElement {
  return (
    <div className="space-y-2">
      <label htmlFor="buyer-charge-note" className="block text-sm text-slate-300">
        {BUYER_COPY.noteLabel(name)}
      </label>
      <textarea
        id="buyer-charge-note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        rows={2}
        className="w-full rounded border border-slate-600 bg-slate-900 p-2 text-sm text-slate-100"
      />
      {error !== null && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={submit}
        disabled={busy}
        className="rounded bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
      >
        {BUYER_COPY.askButton(name)}
      </button>
    </div>
  );
}

function RequestForm({
  rfqId,
  name,
  onCreated,
  onReload,
}: {
  rfqId: string;
  name: string;
  onCreated: (charge: BuyerChargeView) => void;
  onReload: () => void;
}): React.ReactElement {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const message = await submitRequest(rfqId, note.trim(), onCreated, onReload);
    if (message !== null) setError(message);
    setBusy(false);
  };

  return (
    <RequestFields
      name={name}
      note={note}
      busy={busy}
      error={error}
      setNote={setNote}
      submit={() => void submit()}
    />
  );
}

/**
 * The buyer accept/decline/withdraw POST (shipped in sprint 4, wired in sprints 5–6). Returns the
 * envelope message on any failure, after reloading on a `charge_changed` 409; null on success,
 * handing a 200's charge to `onUpdated` when one is supplied.
 */
export async function postAction(
  chargeId: string,
  action: "accept" | "decline" | "withdraw",
  payload: Record<string, unknown>,
  reload: () => void | Promise<void>,
  onUpdated?: (charge: BuyerChargeView) => void,
): Promise<string | null> {
  const path = action === "accept" ? "accept" : "decline";
  const body = action === "accept" ? payload : { action };
  try {
    const res = await fetch(`/api/v1/engineering-charges/${encodeURIComponent(chargeId)}/${path}`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed = (await res.json().catch(() => null)) as ActionBody | null;
    const next = parsed?.result?.charge ?? null;
    if (res.ok) {
      if (next !== null && onUpdated) onUpdated(next);
      return null;
    }
    if (res.status === 409 && parsed?.error?.details?.code === "charge_changed") await reload();
    return parsed?.error?.message ?? CHARGE_ERRORS.state;
  } catch (err) {
    console.warn("[BuyerChargePanel] action failed", err);
    return CHARGE_ERRORS.state;
  }
}

export default function BuyerChargePanel({ rfqId }: { rfqId: string }): React.ReactElement | null {
  const { state } = useAuthCheck();
  const { read, reload } = useChargeRead(rfqId, state === "authenticated");
  const canWrite = useCanWrite(read !== null && read.available && read.viewer === "buyer");
  const [created, setCreated] = useState<BuyerChargeView | null>(null);

  if (state !== "authenticated" || read === null || read.viewer !== "buyer" || !read.available) {
    return null;
  }
  const name = read.charge?.vendorDisplayName ?? read.vendorDisplayName ?? "";
  const charge = created ?? read.charge;

  const act = (action: "accept" | "decline", payload: Record<string, unknown>): Promise<string | null> =>
    charge === null ? Promise.resolve(null) : postAction(charge.id, action, payload, reload, setCreated);

  const onWithdraw = async (): Promise<string | null> => {
    if (charge === null) return null;
    const message = await postAction(charge.id, "withdraw", {}, reload);
    if (message === null) {
      // `charge` is `created ?? read.charge`; clearing `created` lets the reload win.
      setCreated(null);
      reload();
    }
    return message;
  };

  return (
    <section
      data-testid="buyer-charge-panel"
      aria-label={BUYER_COPY.heading(name)}
      className="mb-6 space-y-3 rounded border border-slate-700 bg-slate-800/50 p-4"
    >
      <h2 className="text-lg font-medium text-white">{BUYER_COPY.heading(name)}</h2>
      {charge === null ? (
        <>
          <p className="text-sm text-slate-400">{BUYER_COPY.intro(name)}</p>
          {canWrite && (
            <RequestForm rfqId={rfqId} name={name} onCreated={setCreated} onReload={reload} />
          )}
        </>
      ) : charge.status === "offered" ? (
        <BuyerChargeOffer
          charge={charge}
          canWrite={canWrite}
          onAccept={(payload) => act("accept", payload)}
          onDecline={() => act("decline", {})}
        />
      ) : (
        <BuyerChargeStatus charge={charge} canWrite={canWrite} onWithdraw={onWithdraw} />
      )}
    </section>
  );
}
