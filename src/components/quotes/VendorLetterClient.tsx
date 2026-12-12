"use client";

/**
 * EBATT-874 Sprint 5 — the supplier's read-and-agree screen.
 *
 * The view type is imported with `import type` and the waiting copy from the pure letter module,
 * so no D1/SQL code reaches the client bundle. The component owns presentation only: the vendor
 * routes decide who may read (401/404) and what clause 7 or the released letter contains.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { VendorLetterView } from "@/lib/quotes/letter-vendor-view";
import { letterWaitingCopy } from "@/lib/quotes/letter-of-intent";

interface Props {
  quoteId: string;
}

type LoadState = "loading" | "ready" | "unauthorised" | "unavailable";

interface FailureBody {
  error?: { message?: string };
}

/** A legacy RFQ uses the manufacturer login; a generic `q_` quote uses the main-app login. */
function signInHref(quoteId: string): string {
  return quoteId.startsWith("q_") ? "/auth/login" : "/manufacturer/login";
}

export default function VendorLetterClient({ quoteId }: Props): React.ReactElement {
  const [state, setState] = useState<LoadState>("loading");
  const [view, setView] = useState<VendorLetterView | null>(null);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [tick, setTick] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch(`/api/v1/quotes/${encodeURIComponent(quoteId)}/letter/vendor`, {
        credentials: "include",
        cache: "no-store",
      });
      if (res.status === 401) {
        setView(null);
        setState("unauthorised");
        return;
      }
      const payload = (await res.json().catch(() => null)) as {
        success?: boolean;
        result?: VendorLetterView;
      } | null;
      if (!res.ok || payload?.success !== true || payload.result === undefined) {
        setView(null);
        setState("unavailable");
        return;
      }
      setView(payload.result);
      setState("ready");
    } catch (_error) {
      setView(null);
      setState("unavailable");
    }
  }, [quoteId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function agree(): Promise<void> {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/quotes/${encodeURIComponent(quoteId)}/letter/vendor/agree`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signatoryName: name,
          signatoryTitle: title,
          authorityConfirmed: tick,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as FailureBody | null;
        setNotice(payload?.error?.message ?? "The agreement could not be recorded.");
        return;
      }
      await load();
    } catch (_error) {
      setNotice("The agreement could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  const canAgree = name.trim() !== "" && title.trim() !== "" && tick;
  const labelClass = "block text-sm text-slate-300";
  const inputClass =
    "mt-1 w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100";

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6 text-slate-200">
      <h1 className="text-xl font-semibold text-white">Letter of Intent</h1>
      {state === "loading" && <p className="text-sm text-slate-400">Loading…</p>}
      {state === "unauthorised" && (
        <p className="text-sm text-slate-300">
          <Link className="text-sky-400 hover:text-sky-300" href={signInHref(quoteId)}>
            Sign in
          </Link>
        </p>
      )}
      {state === "unavailable" && (
        <p className="text-sm text-slate-300">This letter is not available.</p>
      )}
      {state === "ready" && view !== null && view.lapsed && (
        <p className="text-sm text-slate-300">{letterWaitingCopy("lapsed")}</p>
      )}
      {state === "ready" && view !== null && !view.lapsed && view.agreementRequired && (
        <section className="space-y-3">
          <pre
            data-testid="clause-7"
            className="whitespace-pre-wrap rounded border border-slate-700 bg-slate-900/60 p-3 text-sm"
          >
            {view.clause7}
          </pre>
          <p className="text-sm text-slate-400">Letter date {view.letterDate}</p>
          {view.buyerCompany !== null && (
            <p className="text-sm text-slate-400">Buyer {view.buyerCompany}</p>
          )}
          <label className={labelClass}>
            Name
            <input
              className={inputClass}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className={labelClass}>
            Title
            <input
              className={inputClass}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={tick}
              onChange={(event) => setTick(event.target.checked)}
            />
            I agree to clause 7 on behalf of the Supplier
          </label>
          {notice !== null && (
            <p role="alert" className="text-sm text-red-300">
              {notice}
            </p>
          )}
          <button
            type="button"
            className="rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            disabled={busy || !canAgree}
            onClick={() => void agree()}
          >
            Agree and open the letter
          </button>
        </section>
      )}
      {state === "ready" &&
        view !== null &&
        !view.lapsed &&
        !view.agreementRequired &&
        view.letter !== null && (
          <section className="space-y-3">
            <pre
              data-testid="vendor-letter-body"
              className="whitespace-pre-wrap rounded border border-slate-700 bg-slate-900/60 p-3 text-sm"
            >
              {view.letter.bodyText}
            </pre>
            {view.released !== null && (
              <div data-testid="released-details" className="space-y-1 text-sm text-slate-300">
                <p>{view.released.name}</p>
                <p>{view.released.company}</p>
                <p>{view.released.email}</p>
                {view.released.address !== null && <p>{view.released.address}</p>}
                {view.released.phone !== null && <p>{view.released.phone}</p>}
              </div>
            )}
            {view.agreement !== null && (
              <p className="text-sm text-slate-400">
                {letterWaitingCopy("agreed", view.agreement)}
              </p>
            )}
            {notice !== null && (
              <p role="alert" className="text-sm text-red-300">
                {notice}
              </p>
            )}
          </section>
        )}
    </main>
  );
}
