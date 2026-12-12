"use client";

/**
 * EBATT-318 Sprint 3 — per-product promote panel. Owns the POST
 * /api/v1/admin/atlas/promote-product call and every result state:
 *   - gating (SPEC §2): unsupported chemistry renders the byte-exact block message
 *     with NO button (claim↔effect parity — promotion is honestly impossible);
 *     not-yet-promotable renders a DISABLED button + helper text; promotable renders
 *     an enabled Promote button.
 *   - 409 exists_no_overwrite -> overwrite re-confirm -> resubmit overwriteExisting.
 *   - 409 source_balance -> override re-confirm -> resubmit overrideSourceBalance.
 *   - 422 details.failed -> mark each failing ref + one-click Include-as-link-only
 *     flip -> resubmit (the flip mutates a local override, never the parent state).
 *   - 200 -> counts summary + onPromoted() refetch (flips the row badge, no reload);
 *     stageFlipResult "failed:" -> banner + Retry via the EXISTING decision route.
 *
 * Prior Learning (EBATT-316): the promote/decision fetch is AWAITED inside the
 * try/catch so a framework rejection is caught locally, never escaping as a 500.
 * All server-derived strings render as auto-escaped React text (no dangerouslySet).
 * Pure body-building / gating / classification live in promotePanelHelpers.ts; the
 * presentational result-state views live in promotePanelViews.tsx (both F-2 splits).
 */
import { useState } from "react";
import {
  UNSUPPORTED_CHEMISTRY_MESSAGE,
  type ProductReadiness,
} from "@/lib/atlas/promotion-readiness";
import type { DocChoice, DocMode } from "./ProductDocumentsPicker";
import {
  buildPromoteDocuments,
  classifyRejection,
  isPromotable,
  type PromoteErrorBody,
  type PromoteResult,
} from "./promotePanelHelpers";
import {
  BTN_PRIMARY,
  MirrorFailuresView,
  OverwriteConfirm,
  PromoteSuccessView,
  SourceBalanceConfirm,
} from "./promotePanelViews";
import { formatDate } from "./reviewHelpers";

interface ProductPromotePanelProps {
  productId: string;
  manufacturerId: string; // atlas TEXT id (decision route + review payload use it)
  readiness: ProductReadiness;
  promoted: boolean;
  lastPromotedAt: string | null;
  docChoices: DocChoice[];
  sourceBalanceSatisfied: boolean;
  onPromoted: () => void;
}

const PROMOTE_URL = "/api/v1/admin/atlas/promote-product";

export default function ProductPromotePanel({
  productId,
  manufacturerId,
  readiness,
  promoted,
  lastPromotedAt,
  docChoices,
  sourceBalanceSatisfied,
  onPromoted,
}: ProductPromotePanelProps): React.ReactElement {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PromoteResult | null>(null);
  const [needsOverwrite, setNeedsOverwrite] = useState(false);
  const [needsSourceOverride, setNeedsSourceOverride] = useState(false);
  const [mirrorFailures, setMirrorFailures] = useState<
    Array<{ ref: string; error: string }>
  >([]);
  const [overrides, setOverrides] = useState<Record<string, DocMode>>({});
  const [overwrite, setOverwrite] = useState(false);
  const [overrideSB, setOverrideSB] = useState(false);
  const [flipRetrying, setFlipRetrying] = useState(false);
  const [flipMsg, setFlipMsg] = useState<string | null>(null);

  const unsupported = readiness.chemistry_status === "unsupported";
  const promotable = isPromotable(readiness);

  // Confirm flags accumulate across re-confirms (overwrite + source-balance can both
  // fire): each handler passes its own flag and persists it so a later resubmit keeps
  // the earlier confirmation. State is read as the base; the arg is the new override.
  async function runPromote(next?: {
    overwrite?: boolean;
    overrideSB?: boolean;
  }): Promise<void> {
    const useOverwrite = next?.overwrite ?? overwrite;
    const useOverrideSB = next?.overrideSB ?? overrideSB;
    if (next?.overwrite) setOverwrite(true);
    if (next?.overrideSB) setOverrideSB(true);

    setSubmitting(true);
    setError(null);
    setNeedsOverwrite(false);
    setNeedsSourceOverride(false);
    setMirrorFailures([]);
    try {
      const res = await fetch(PROMOTE_URL, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          atlasProductId: productId,
          documents: buildPromoteDocuments(docChoices, overrides),
          overwriteExisting: useOverwrite,
          overrideSourceBalance: useOverrideSB,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | (PromoteErrorBody & { result?: PromoteResult })
        | null;
      if (!res.ok) {
        const rejection = classifyRejection(res.status, data);
        if (rejection.kind === "overwrite") setNeedsOverwrite(true);
        else if (rejection.kind === "source_balance")
          setNeedsSourceOverride(true);
        else if (rejection.kind === "mirror_failures")
          setMirrorFailures(rejection.failed);
        else setError(rejection.message);
        return;
      }
      setResult((data?.result as PromoteResult) ?? null);
      onPromoted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Promotion failed");
    } finally {
      setSubmitting(false);
    }
  }

  /** 422 one-click fix: flip a failing ref to link-only for the resubmit. */
  function includeAsLinkOnly(ref: string): void {
    setOverrides((prev) => ({ ...prev, [ref]: "link_only" }));
  }

  /** Stage-flip retry — the EXISTING decision route, no new API (SPEC §2/§3.6).
   *  override set so approval isn't a no-op when source balance is unsatisfied. */
  async function retryFlip(): Promise<void> {
    setFlipRetrying(true);
    setFlipMsg(null);
    try {
      const res = await fetch(
        `/api/v1/admin/atlas/review/${encodeURIComponent(manufacturerId)}/decision`,
        {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            decision: "approve",
            override: !sourceBalanceSatisfied,
          }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Error ${res.status}`);
      }
      setFlipMsg(
        "Manufacturer approval submitted — refresh the queue to confirm.",
      );
      onPromoted();
    } catch (err) {
      setFlipMsg(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setFlipRetrying(false);
    }
  }

  if (unsupported) {
    return (
      <div className="bg-red-900/20 border border-red-600/40 rounded-lg p-4 text-red-200 text-sm space-y-1">
        <h4 className="text-sm font-semibold">Promote to catalog</h4>
        <p>{UNSUPPORTED_CHEMISTRY_MESSAGE}</p>
      </div>
    );
  }

  const noPrompt =
    !needsOverwrite && !needsSourceOverride && mirrorFailures.length === 0;

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 space-y-3">
      <h4 className="text-sm font-semibold">Promote to catalog</h4>

      {promoted && !result && (
        <p className="text-xs text-cyan-300">
          Already promoted
          {lastPromotedAt ? ` · ${formatDate(lastPromotedAt)}` : ""} — re-promoting
          overwrites the existing catalog row.
        </p>
      )}

      {result ? (
        <PromoteSuccessView
          result={result}
          flipRetrying={flipRetrying}
          flipMsg={flipMsg}
          onRetryFlip={() => void retryFlip()}
        />
      ) : (
        <>
          {needsOverwrite && (
            <OverwriteConfirm
              submitting={submitting}
              onConfirm={() => void runPromote({ overwrite: true })}
              onCancel={() => setNeedsOverwrite(false)}
            />
          )}

          {needsSourceOverride && (
            <SourceBalanceConfirm
              submitting={submitting}
              onConfirm={() => void runPromote({ overrideSB: true })}
              onCancel={() => setNeedsSourceOverride(false)}
            />
          )}

          {mirrorFailures.length > 0 && (
            <MirrorFailuresView
              failures={mirrorFailures}
              overrides={overrides}
              submitting={submitting}
              onIncludeLinkOnly={includeAsLinkOnly}
              onResubmit={() => void runPromote()}
            />
          )}

          {error && (
            <div className="bg-red-900/30 border border-red-600/40 rounded p-2 text-red-200 text-sm">
              {error}
            </div>
          )}

          {noPrompt && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void runPromote()}
                disabled={!promotable || submitting}
                className={BTN_PRIMARY}
              >
                {submitting ? "Promoting…" : "Promote"}
              </button>
              {!promotable && (
                <p className="text-xs text-slate-400">
                  Complete specs, confirm chemistry, and enter at least one
                  discharge row to enable promotion.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
