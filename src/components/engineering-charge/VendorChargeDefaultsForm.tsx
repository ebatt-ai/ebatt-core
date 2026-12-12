"use client";

/**
 * The vendor's site-default form (EBATT-901; plan §C.3, V-14/V-15, V-3/V-4). The defaults route
 * resolves the site from the acting organisation, so the GET sends no site id and the PUT echoes
 * the resolved `site.id`. A5: `parseMajorToMinor` is the only money parser, and a blank amount
 * with a currency, an amount with no currency, or an unparseable amount shows X-5 without
 * sending. A6: the fields are a local sub-component (no sixth file) so the main component stays
 * at or under 50 lines; the load and PUT helpers are module-scope.
 */
import React, { useCallback, useEffect, useState } from "react";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import { CHARGE_ERRORS, VENDOR_COPY } from "@/lib/engineering-charge/copy";
import type { ChargeDefaultsView, VendorSite } from "@/lib/engineering-charge/defaults";
import { parseMajorToMinor } from "@/lib/engineering-charge/types";
import { PRICE_CURRENCIES } from "@/lib/quotes/response-schemas";

interface Body {
  result?: { site?: VendorSite; defaults?: ChargeDefaultsView | null } | null;
  error?: { message?: string };
}

const INPUT = "mt-1 w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white";
const message = (body: Body | null, fallback: string): string =>
  typeof body?.error?.message === "string" ? body.error.message : fallback;
const amountText = (minor: number | null): string => (minor === null ? "" : (minor / 100).toFixed(2));

interface Setters {
  setAmount: (value: string) => void;
  setCurrency: (value: string) => void;
  setTerms: (value: string) => void;
  setError: (value: string | null) => void;
}

function applyDefaults(defaults: ChargeDefaultsView | null, setters: Setters): void {
  setters.setAmount(amountText(defaults?.amountMinor ?? null));
  setters.setCurrency(defaults?.currency ?? "");
  setters.setTerms(defaults?.vendorTerms ?? "");
}

async function loadDefaults(setSite: (site: VendorSite) => void, setters: Setters): Promise<void> {
  try {
    const res = await fetch("/api/v1/engineering-charges/defaults", {
      credentials: "include", cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as Body | null;
    if (!res.ok || body?.result?.site === undefined) {
      setters.setError(message(body, CHARGE_ERRORS.notFound));
      return;
    }
    setSite(body.result.site);
    applyDefaults(body.result.defaults ?? null, setters);
  } catch {
    setters.setError(CHARGE_ERRORS.notFound);
  }
}

async function saveDefaults(
  site: VendorSite,
  fields: { amount: string; currency: string; terms: string },
  setters: Setters & { setBusy: (value: boolean) => void },
): Promise<void> {
  const { setBusy } = setters;
  const minor = parseMajorToMinor(fields.amount);
  const blank = fields.amount.trim() === "";
  if (blank !== (fields.currency === "") || (!blank && minor === null)) {
    setters.setError(CHARGE_ERRORS.body);
    return;
  }
  setBusy(true);
  setters.setError(null);
  try {
    const res = await fetch("/api/v1/engineering-charges/defaults", {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        siteId: site.id,
        amountMinor: minor,
        currency: fields.currency === "" ? null : fields.currency,
        terms: fields.terms.trim() === "" ? null : fields.terms.trim(),
      }),
    });
    const body = (await res.json().catch(() => null)) as Body | null;
    const saved = body?.result?.defaults ?? null;
    if (!res.ok || saved === null) {
      setters.setError(message(body, CHARGE_ERRORS.state));
      return;
    }
    applyDefaults(saved, setters);
  } catch {
    setters.setError(CHARGE_ERRORS.state);
  } finally {
    setBusy(false);
  }
}

interface FieldsProps {
  amount: string;
  currency: string;
  terms: string;
  busy: boolean;
  onAmount: (value: string) => void;
  onCurrency: (value: string) => void;
  onTerms: (value: string) => void;
  onSave: () => void;
}

function DefaultsFields(props: FieldsProps): React.ReactElement {
  return (
    <>
      <label className="block text-xs text-slate-400">{VENDOR_COPY.chargeLabel}
        <input aria-label={VENDOR_COPY.chargeLabel} className={INPUT} inputMode="decimal"
          value={props.amount} onChange={(e) => props.onAmount(e.target.value)} />
      </label>
      <label className="block text-xs text-slate-400">{VENDOR_COPY.currencyLabel}
        <select aria-label={VENDOR_COPY.currencyLabel} className={INPUT} value={props.currency}
          onChange={(e) => props.onCurrency(e.target.value)}>
          <option value="">—</option>
          {PRICE_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
        </select>
      </label>
      <label className="block text-xs text-slate-400">{VENDOR_COPY.termsLabel}
        <textarea aria-label={VENDOR_COPY.termsLabel} className={INPUT} rows={2} value={props.terms}
          onChange={(e) => props.onTerms(e.target.value)} />
      </label>
      <button type="button" disabled={props.busy} onClick={props.onSave}
        className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50">
        Save
      </button>
    </>
  );
}

export default function VendorChargeDefaultsForm(): React.ReactElement | null {
  const { state } = useAuthCheck();
  const [site, setSite] = useState<VendorSite | null>(null);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("");
  const [terms, setTerms] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    (): void => void loadDefaults(setSite, { setAmount, setCurrency, setTerms, setError }),
    [],
  );
  useEffect(() => {
    if (state === "authenticated") void load();
  }, [state, load]);

  const save = (): void => {
    if (site === null) return;
    void saveDefaults(site, { amount, currency, terms }, { setAmount, setCurrency, setTerms, setError, setBusy });
  };

  if (site === null) {
    return error === null ? null : <p role="alert" className="text-sm text-red-300">{error}</p>;
  }
  return (
    <section className="space-y-3">
      <h1 className="text-2xl font-semibold text-white">{VENDOR_COPY.defaultsHeading(site.displayName)}</h1>
      <p className="text-sm text-slate-400">{VENDOR_COPY.defaultsHelp}</p>
      {error !== null && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <DefaultsFields amount={amount} currency={currency} terms={terms} busy={busy}
        onAmount={setAmount} onCurrency={setCurrency} onTerms={setTerms} onSave={save} />
    </section>
  );
}
