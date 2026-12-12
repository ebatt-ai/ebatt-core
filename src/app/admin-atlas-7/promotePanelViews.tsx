"use client";

/**
 * EBATT-318 Sprint 3 — presentational result-state views for ProductPromotePanel
 * (split out to keep the panel under the 300-line file gate — F-2, mirroring the
 * accepted curationFormHelpers/dischargeGridHelpers splits). These render only:
 * the panel owns every piece of state, the fetch, and the handlers; each view is a
 * pure function of props with no hooks and no I/O.
 */
import type { DocMode } from "./ProductDocumentsPicker";
import type { PromoteResult } from "./promotePanelHelpers";

export const BTN_PRIMARY =
  "px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm min-h-[44px]";
export const BTN_SECONDARY =
  "px-3 py-2 rounded bg-slate-700 hover:bg-slate-600 text-sm text-slate-200 min-h-[44px]";

/** 200 result: written counts + (on a failed stage flip) the retry affordance. */
export function PromoteSuccessView({
  result,
  flipRetrying,
  flipMsg,
  onRetryFlip,
}: {
  result: PromoteResult;
  flipRetrying: boolean;
  flipMsg: string | null;
  onRetryFlip: () => void;
}): React.ReactElement {
  const flipFailed = result.stageFlipResult.startsWith("failed:");
  return (
    <div className="space-y-2">
      <div className="bg-emerald-900/20 border border-emerald-600/40 rounded p-3 text-emerald-200 text-sm">
        <p className="font-semibold">
          {result.overwrote
            ? "Catalog row overwritten."
            : "Promoted to catalog."}
        </p>
        <p className="text-xs mt-1">
          {result.dischargeRowsCopied} discharge rows ·{" "}
          {result.documentsMirrored} mirrored · {result.documentsLinked} linked
        </p>
      </div>
      {flipFailed ? (
        <div className="bg-amber-900/30 border border-amber-600/40 rounded p-3 text-amber-200 text-sm space-y-2">
          <p>
            Catalog written — manufacturer stage flip FAILED. Retry approves the
            manufacturer.
          </p>
          <button
            type="button"
            onClick={onRetryFlip}
            disabled={flipRetrying}
            className={BTN_SECONDARY}
          >
            {flipRetrying ? "Retrying…" : "Retry approval"}
          </button>
          {flipMsg && <p className="text-xs">{flipMsg}</p>}
        </div>
      ) : (
        <p className="text-xs text-slate-400">
          Stage flip: {result.stageFlipResult}
        </p>
      )}
    </div>
  );
}

/** 409 exists_no_overwrite re-confirm. Incoming-summary + explicit overwrite
 *  warning (Deviation D-diff: the 409 carries no existing catalog values). */
export function OverwriteConfirm({
  submitting,
  onConfirm,
  onCancel,
}: {
  submitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): React.ReactElement {
  return (
    <div className="bg-amber-900/30 border border-amber-600/40 rounded p-3 text-amber-200 text-sm space-y-2">
      <p>
        An existing catalog battery for this model will be OVERWRITTEN (discharge
        rows and documents replaced). This cannot be undone.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={submitting}
          className={BTN_PRIMARY}
        >
          Confirm overwrite
        </button>
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** 409 source_balance override re-confirm. */
export function SourceBalanceConfirm({
  submitting,
  onConfirm,
  onCancel,
}: {
  submitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): React.ReactElement {
  return (
    <div className="bg-amber-900/30 border border-amber-600/40 rounded p-3 text-amber-200 text-sm space-y-2">
      <p>
        source_balance_satisfied=0 — /query will refuse this manufacturer. Override
        to promote anyway.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={submitting}
          className={BTN_PRIMARY}
        >
          Override and promote
        </button>
        <button type="button" onClick={onCancel} className={BTN_SECONDARY}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** 422 per-doc mirror failures + one-click link-only fix + resubmit. */
export function MirrorFailuresView({
  failures,
  overrides,
  submitting,
  onIncludeLinkOnly,
  onResubmit,
}: {
  failures: Array<{ ref: string; error: string }>;
  overrides: Record<string, DocMode>;
  submitting: boolean;
  onIncludeLinkOnly: (ref: string) => void;
  onResubmit: () => void;
}): React.ReactElement {
  return (
    <div className="bg-red-900/30 border border-red-600/40 rounded p-3 text-red-200 text-sm space-y-2">
      <p>One or more documents failed to mirror:</p>
      <ul className="space-y-1">
        {failures.map((f) => {
          const flipped = overrides[f.ref] === "link_only";
          return (
            <li
              key={f.ref}
              className="flex items-center justify-between gap-2"
            >
              <span className="text-xs">
                {f.ref}: {f.error}
              </span>
              {flipped ? (
                <span className="text-xs text-amber-300">
                  will retry as link-only
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onIncludeLinkOnly(f.ref)}
                  className={BTN_SECONDARY}
                >
                  Include as link-only
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={onResubmit}
        disabled={submitting}
        className={BTN_PRIMARY}
      >
        {submitting ? "Promoting…" : "Resubmit"}
      </button>
    </div>
  );
}
