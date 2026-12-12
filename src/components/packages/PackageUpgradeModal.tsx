"use client";

/**
 * PackageUpgradeModal — EBATT-215 Sprint 6 + EBATT-226 Sprint 3.
 *
 * Shared 6-state modal for the non-AI Pro-upgrade entry point. Extracted from
 * the Sprint 5 chat card's in-card flow; that card was deleted by EBATT-551 (D4).
 *
 * States: init | rendering | uploading | success | insufficient_credits | error.
 *
 * Flow (post EBATT-226 Sprint 3):
 *   1. On submit, fetch GET /api/v1/projects/{activeProjectId} to get the
 *      canonical ProjectContext, then GET /api/v1/doc-register?projectId=…
 *      for the S0/S1 draft list.
 *   2. For each draft, resolve a per-DocType `sourceState` from the
 *      ProjectContext (`source-state-resolver.ts`) and render a Pro PDF via
 *      the producer dispatcher (`producer-dispatch.ts`). FLOOR / ELEVATION_2D /
 *      FLOOR3D use the persisted compose input from
 *      `GET /api/v1/projects/{id}/drawings/compose-input` when it exists, so the
 *      browser renders the composed sheets (EBATT-672); otherwise the resolver
 *      as before. A producer throw aborts the whole upgrade BEFORE the POST —
 *      credits are not charged.
 *   3. POST JSON { projectId, items: [{ docRegisterId, pdfBase64 }] } to
 *      /api/v1/packages/upgrade. On 201 show success with ZIP link and
 *      regeneration-expiry notice; a 201 with a null `zipDownloadUrl` (the ZIP
 *      could not be stored or its token minted after the atomic commit) shows
 *      the saved-revisions sentence instead of the link (#1870, EBATT-690).
 *      On 402 flip to insufficient_credits.
 */
import React, { useState, useCallback, useEffect } from "react";
import { producePDFForDocType, hasProducerForDocType } from "@/lib/packages/producer-dispatch";
import { resolveSourceStateForDocType } from "@/lib/packages/source-state-resolver";
import {
  fetchDrawingComposeInput,
  pickSourceState,
  skipsProRender,
  COMPOSED_DRAWING_DOC_TYPES,
} from "@/lib/packages/drawing-compose-client";
import type { ProjectContext } from "@/lib/project-context/types";
import type { DocType } from "@/lib/doc-register/types";
import type { PackageDraft } from "@/lib/packages/types";
import { fetchBatteryReviewStatus } from "@/lib/batteries/review-caveat";
import { useTenantBrand } from "@/components/layout/TenantBrandProvider";
import { siteSettingsOf } from "@/lib/tenant/site-settings";

interface DraftDoc {
  id: string;
  currentStatus: string;
  docType: string;
  docNumber: string;
  title: string;
}

type ModalState =
  | { kind: "init" }
  | { kind: "rendering"; progress: { current: number; total: number } }
  | { kind: "uploading" }
  | {
      kind: "success";
      purchaseId: string | number;
      zipDownloadUrl: string | null;
      regenerationExpiresAt: string;
      itemCount: number;
    }
  | { kind: "insufficient_credits" }
  | { kind: "error"; message: string };

interface Props {
  open: boolean;
  onClose: () => void;
  activeProjectId: string;
  creditsRemaining: number;
  onSuccess?: () => void;
}

function u8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function draftToPackageDraft(d: DraftDoc): PackageDraft {
  return {
    docRegisterId: d.id,
    docNumber: d.docNumber,
    docType: d.docType as DocType,
    title: d.title,
    currentStatus: d.currentStatus as "S0" | "S1",
    revisionLetter: "",
    updatedAt: 0,
  };
}

export function PackageUpgradeModal({
  open,
  onClose,
  activeProjectId,
  creditsRemaining,
  onSuccess,
}: Props): React.ReactElement | null {
  const [state, setState] = useState<ModalState>({ kind: "init" });
  // EBATT-899 (BS-UI): on a waived site no balance is needed for the upgrade.
  const waived = siteSettingsOf(useTenantBrand()).creditsWaived;

  const reset = useCallback(() => setState({ kind: "init" }), []);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const runUpgrade = useCallback(async () => {
    if (!waived && creditsRemaining < 3) {
      setState({ kind: "insufficient_credits" });
      return;
    }
    try {
      // Step 1a: fetch project context (canonical state record)
      const projRes = await fetch(
        `/api/v1/projects/${encodeURIComponent(activeProjectId)}`,
        { credentials: "include", cache: "no-store" },
      );
      if (!projRes.ok) {
        throw new Error(`Could not load project context (${projRes.status})`);
      }
      const projJson = (await projRes.json()) as {
        result?: { project?: ProjectContext };
      };
      const projectContext = projJson.result?.project;
      if (!projectContext) {
        throw new Error("Project context missing from /api/v1/projects response");
      }

      // Step 1b: fetch drafts
      const listRes = await fetch(
        `/api/v1/doc-register?projectId=${encodeURIComponent(activeProjectId)}`,
        { credentials: "include", cache: "no-store" },
      );
      if (!listRes.ok) throw new Error(`Could not load project drafts (${listRes.status})`);
      const listJson = (await listRes.json()) as {
        result?: { documents?: DraftDoc[] };
      };
      const drafts = (listJson.result?.documents ?? []).filter(
        (d) => d.currentStatus === "S0" || d.currentStatus === "S1",
      );
      if (drafts.length === 0) {
        setState({ kind: "error", message: "No drafts found to upgrade." });
        return;
      }

      // EBATT-672: tier-1 drawings render from the persisted compose input (composed
      // sheets) when one exists; null → the legacy resolver below.
      const composeInput = drafts.some((d) => COMPOSED_DRAWING_DOC_TYPES.has(d.docType as DocType))
        ? await fetchDrawingComposeInput(activeProjectId)
        : null;

      // EBATT-719 Sprint 3: one read per batch, only for INSTALL/MAINT (the resolver's caveat cases).
      const batteryReviewStatus = drafts.some((d) => d.docType === "INSTALL" || d.docType === "MAINT")
        ? await fetchBatteryReviewStatus(projectContext.selectedBattery?.batteryId)
        : null;
      // Step 2: render per-DocType Pro PDFs via dispatcher.
      // A producer throw aborts the whole batch BEFORE the upgrade POST so
      // credits stay intact (spec §3.1 step 6+7 — atomic upgrade contract).
      const items: Array<{ docRegisterId: string; pdfBase64: string }> = [];
      setState({ kind: "rendering", progress: { current: 0, total: drafts.length } });
      const projectArg = {
        name: projectContext.name,
        code: "",
        id: projectContext.id,
      };
      for (let i = 0; i < drafts.length; i++) {
        const draft = drafts[i];
        // Upload-only DocTypes (VENDOR_CALC_*, TECH_SCHEDULE, LINKING_DIAGRAM, …)
        // have no PDF producer and their uploaded bytes are already final — skip
        // the Pro re-render rather than throwing "No producer for docType …".
        if (!hasProducerForDocType(draft.docType as DocType)) continue;
        // EBATT-758 (DL-7, OD-2): a FLOOR3D draft with no 3D snapshot is never re-rendered or issued at S3.
        if (skipsProRender(draft.docType as DocType, composeInput)) continue;
        try {
          const sourceState = pickSourceState(draft.docType as DocType, composeInput, () =>
            resolveSourceStateForDocType(draft.docType as DocType, projectContext, draftToPackageDraft(draft), batteryReviewStatus),
          );
          const pdfBytes = await producePDFForDocType({
            docType: draft.docType as DocType,
            sourceState,
            pro: true,
            project: projectArg,
            user: { name: "", email: "" },
          });
          items.push({
            docRegisterId: draft.id,
            pdfBase64: u8ToBase64(pdfBytes),
          });
        } catch (renderErr) {
          const msg = renderErr instanceof Error ? renderErr.message : String(renderErr);
          setState({
            kind: "error",
            message: `Failed to render ${draft.docNumber} (${draft.docType}) — upgrade cancelled, no credits charged. Reason: ${msg}`,
          });
          return;
        }
        setState({
          kind: "rendering",
          progress: { current: i + 1, total: drafts.length },
        });
      }

      // Step 3: POST to upgrade
      setState({ kind: "uploading" });
      const res = await fetch("/api/v1/packages/upgrade", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: activeProjectId, items }),
      });
      if (res.status === 402) {
        setState({ kind: "insufficient_credits" });
        return;
      }
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(errJson.error?.message ?? `Upgrade failed (${res.status})`);
      }
      const body = (await res.json()) as {
        result: {
          purchaseId: string | number;
          zipDownloadUrl: string | null;
          regenerationExpiresAt: string;
          items: unknown[];
        };
      };
      setState({
        kind: "success",
        purchaseId: body.result.purchaseId,
        zipDownloadUrl: body.result.zipDownloadUrl,
        regenerationExpiresAt: body.result.regenerationExpiresAt,
        itemCount: body.result.items.length,
      });
      onSuccess?.();
    } catch (err) {
      setState({
        kind: "error",
        message: err instanceof Error ? err.message : "Upgrade failed",
      });
    }
  }, [activeProjectId, creditsRemaining, onSuccess, waived]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="package-upgrade-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-lg border border-slate-700 bg-slate-900 p-5 space-y-4 shadow-xl">
        <header className="flex items-baseline justify-between">
          <h2 id="package-upgrade-heading" className="text-base font-medium text-slate-100">
            Upgrade drafts to Pro
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-xs text-slate-400 hover:text-slate-200"
          >
            Close
          </button>
        </header>

        {state.kind === "init" && (
          <div className="space-y-3">
            <p className="text-sm text-slate-300">
              {waived ? (
                <>Upgrade all project drafts to Pro (S3). No charge on this site. You currently have {creditsRemaining} credit{creditsRemaining === 1 ? "" : "s"}. Pro revisions unlock a 30-day free-regeneration window.</>
              ) : (
                <>
                  Upgrade all project drafts to Pro (S3) for <strong>3 credits</strong>. You
                  currently have {creditsRemaining} credit{creditsRemaining === 1 ? "" : "s"}.
                  Pro revisions unlock a 30-day free-regeneration window.
                </>
              )}
            </p>
            <button
              type="button"
              onClick={runUpgrade}
              className="w-full px-4 py-2 rounded-lg text-sm font-medium bg-purple-600 text-white hover:bg-purple-500 transition-colors"
            >
              {waived ? "Upgrade — No charge on this site" : "Upgrade — 3 credits"}
            </button>
          </div>
        )}

        {state.kind === "rendering" && (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <div className="h-4 w-4 border-2 border-purple-500/30 border-t-purple-500 rounded-full animate-spin" />
            <span>
              Rendering {state.progress.current} of {state.progress.total}…
            </span>
          </div>
        )}

        {state.kind === "uploading" && (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <div className="h-4 w-4 border-2 border-purple-500/30 border-t-purple-500 rounded-full animate-spin" />
            <span>Uploading and processing upgrade…</span>
          </div>
        )}

        {state.kind === "success" && (
          <div className="space-y-2 rounded-md border border-purple-500/30 bg-purple-500/10 px-3 py-2">
            <p className="text-sm text-purple-200">
              Upgraded to Pro — {state.itemCount} item{state.itemCount === 1 ? "" : "s"}
            </p>
            <p className="text-xs text-slate-300">
              Regenerate free for 30 days (expires {state.regenerationExpiresAt}).
            </p>
            {state.zipDownloadUrl ? (
              <a
                href={state.zipDownloadUrl}
                className="inline-block px-3 py-1 rounded text-xs font-medium bg-purple-600 text-white hover:bg-purple-500 transition-colors"
              >
                Download Pro package ZIP
              </a>
            ) : (
              <p data-testid="package-upgrade-zip-unavailable" className="text-xs text-amber-300">
                The ZIP download could not be prepared. Your Pro revisions are saved in this
                project&apos;s Documents; reload the page to see them.
              </p>
            )}
          </div>
        )}

        {state.kind === "insufficient_credits" && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-amber-300">
              You need 3 credits to upgrade. Current balance: {creditsRemaining}.
            </p>
            {!waived && (
              <a
                href="/credits?reason=package_upgrade"
                className="inline-block px-3 py-1 rounded text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
              >
                Buy Credits
              </a>
            )}
          </div>
        )}

        {state.kind === "error" && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-red-400">
              {state.message}
            </p>
            <button
              type="button"
              onClick={reset}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-700 text-slate-300 border border-slate-600 hover:border-purple-500/50 hover:bg-slate-600 transition-colors"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
