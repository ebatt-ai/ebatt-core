'use client';

/**
 * EBATT-338 Sprint 3 — DocumentSetCheckoutButton.
 *
 * The E6 (Package) user-facing action: collate the full project document set,
 * pay a fixed credit price, and download the resulting ZIP. Mounted in
 * `PackageBuilderPanel`'s `package-fold` region.
 *
 * Interaction (spec §3, §4.6 — corrected envelope):
 *  - POST /api/v1/packages/document-set { projectId }.
 *  - 201 → navigate to the token-gated `result.zipDownloadUrl` (the GET streams
 *    the ZIP). NB: the success payload lives under `result`, NOT `data` — the
 *    spec §4.6 pseudocode's `data.data.zipDownloadUrl` is wrong (apiSuccess wraps
 *    under `result`, see src/lib/api/response.ts:32-56).
 *  - 402 → deep-link to `/credits?returnTo=/projects/{id}` (Sprint 4 closes the
 *    return round-trip). Balance-short affordance; no up-front balance fetch.
 *    EBATT-899: on a waived site `/credits` is a 404, so the 402 shows the server
 *    message inline instead of navigating.
 *  - 400 / other non-2xx → inline error from `error.message` (apiError returns
 *    `error` as an OBJECT { type, message, details }, NOT a string).
 *  - documentCount === 0 → disabled "No documents to collate yet" (no charge).
 *
 * EBATT-537 Sprint 2 — confirm the cost before charging (#1133):
 *  - The first click opens a confirmation panel stating the document count and
 *    the credit cost. It sends no request.
 *  - **Confirm** POSTs (the flow above); **Cancel** closes the panel.
 *  - On a non-2xx or network failure the panel closes and `error.message` shows
 *    under the re-enabled button — including the server's store/mint 500,
 *    "… No credits were charged." (EBATT-537 §4.2).
 *
 * No auto-retry on failure (spec §7 idempotency): the panel closes and the
 * button returns, enabled; nothing re-fires. Client component — it uses
 * `useRouter`, `useState`, `fetch`.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { CREDIT_COSTS } from '@/lib/credits/types';
import { useTenantBrand } from '@/components/layout/TenantBrandProvider';
import { siteSettingsOf } from '@/lib/tenant/site-settings';

export interface DocumentSetCheckoutButtonProps {
  projectId: string;
  /** Count of collatable documents (from the panel's `documents` prop) — disables the button at 0. */
  documentCount: number;
}

export default function DocumentSetCheckoutButton({
  projectId,
  documentCount,
}: DocumentSetCheckoutButtonProps): React.ReactElement {
  const router = useRouter();
  // EBATT-899 (BS_S5): on a waived site the download is free and there is no /credits to visit.
  const waived = siteSettingsOf(useTenantBrand()).creditsWaived;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState(false);

  async function onCheckout(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/packages/document-set', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      });

      const body = (await res.json().catch(() => null)) as {
        result?: { zipDownloadUrl?: string };
        error?: { message?: string };
      } | null;

      if (res.status === 402) {
        if (waived) {
          // The site said it takes no payment, so a 402 is the server's own error to show;
          // /credits is a 404 on this site, so never deep-link there.
          setError(body?.error?.message ?? 'Checkout failed');
          setBusy(false);
          setConfirming(false);
          return;
        }
        // Balance short — deep-link to the credits page with a return path.
        router.push(
          `/credits?returnTo=${encodeURIComponent(`/projects/${projectId}`)}`,
        );
        return; // leave busy=true during navigation; do not flash re-enabled
      }

      if (res.ok && body?.result?.zipDownloadUrl) {
        // Token-gated GET streams the ZIP; leave busy=true during navigation.
        window.location.assign(body.result.zipDownloadUrl);
        return;
      }

      setError(body?.error?.message ?? 'Checkout failed');
      setBusy(false);
      setConfirming(false);
    } catch {
      setError('Checkout failed — please try again');
      setBusy(false);
      setConfirming(false);
    }
  }

  if (documentCount === 0) {
    return (
      <div>
        <button
          type="button"
          disabled
          data-testid="document-set-checkout-empty"
          className="inline-flex cursor-not-allowed items-center rounded-md border border-slate-700 bg-slate-800/40 px-3 py-1.5 text-xs font-medium text-slate-500"
        >
          No documents to collate yet
        </button>
      </div>
    );
  }

  const cost = CREDIT_COSTS.document_set;

  if (!confirming) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
          data-testid="document-set-checkout-button"
          className="inline-flex items-center rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
        >
          {waived ? 'Download document set · No charge on this site' : `Download document set · ${cost} credits`}
        </button>
        {error ? (
          <p role="alert" data-testid="document-set-checkout-error" className="text-xs text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label="Confirm document set purchase"
      data-testid="document-set-checkout-confirm"
      className="space-y-2"
    >
      <p className="text-xs text-slate-300">
        {waived
          ? `Collating ${documentCount} ${documentCount === 1 ? 'document' : 'documents'}. No charge on this site. `
          : `Collating ${documentCount} ${documentCount === 1 ? 'document' : 'documents'} costs ${cost} credits. `}
        Nothing is charged if the download cannot be prepared.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCheckout}
          disabled={busy}
          data-testid="document-set-checkout-confirm-button"
          className="inline-flex items-center rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Preparing…' : waived ? 'Confirm · No charge on this site' : `Confirm · ${cost} credits`}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={busy}
          data-testid="document-set-checkout-cancel"
          className="inline-flex items-center rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
