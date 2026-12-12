"use client";

/**
 * Shared renderer for the candidates the selection engine excluded
 * (EBATT-423 Sprint 2, spec §3.4).
 *
 * Why it exists: Sprint 1 made discharge adequacy an absolute gate, so a search
 * can now return an empty or short list with no on-screen explanation. §6
 * forbids that ("an empty list with no explanation is a worse failure than the
 * current one"), and it is a claim/effect mismatch under
 * `.claude/rules/quality-gates.md` — the calculator's empty state tells the user
 * to adjust the system voltage when the real reason is a discharge shortfall.
 *
 * Props are typed STRUCTURALLY (`Pick<>`-shaped, spelled out) rather than as
 * `ExcludedCandidate`, so this component imports no battery module and can be
 * used from the AI card, whose tool output is a locally-declared shape.
 */
import React from "react";

/** Maximum rows rendered before the "and N more" line takes over. */
export const MAX_RENDERED_EXCLUSIONS = 5;

/** One excluded candidate, reduced to the fields a user needs to see. */
export interface ExcludedCandidateView {
  manufacturer: string;
  modelName: string;
  cause: string;
  reason: string;
}

export interface ExcludedCandidatesPanelProps {
  /** The entries to render. May already be a capped sample. */
  excluded: ExcludedCandidateView[];
  /** True total before capping. Defaults to `excluded.length` when uncapped. */
  totalCount?: number;
  /**
   * Cause counts over ALL `totalCount` entries, not just the rendered ones.
   * Required for the headline to say anything beyond the count when `excluded`
   * is a capped sample — see `headline`. Same shape as `ExcludedSummary.byCause`.
   */
  causeCounts?: Record<string, number>;
  /** Tighter spacing for the AI card. */
  compact?: boolean;
}

/** Causes that are statements about discharge capability at all. */
const DISCHARGE_CAUSES = new Set(["discharge_below_required", "discharge_data_absent"]);

/** Cause histogram over a set of entries. Use on the FULL set, never a sample. */
export function countCauses(entries: ReadonlyArray<{ cause: string }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of entries) {
    counts[e.cause] = (counts[e.cause] ?? 0) + 1;
  }
  return counts;
}

/**
 * Header wording. The headline speaks about all `total` candidates, so it may
 * only assert what is true of all `total` of them — two constraints follow.
 *
 * 1. Never "cannot deliver". A cause cannot carry that claim: the engine assigns
 *    `discharge_below_required` to every `inadequate` verdict regardless of
 *    basis (`selection-engine.ts` step 5b), while `formatDischargeVerdict`
 *    deliberately writes "Cannot be shown to deliver …" for a
 *    `published-lower-bound` basis, where nothing was published at the requested
 *    duration and a shortfall is therefore NOT proven
 *    (`discharge-adequacy.ts` §"Claim/effect parity"). Basis does not reach this
 *    component, and since Sprint 1 the lower bound is the normal path for any
 *    non-tabulated duration. "Cannot be shown to deliver" is entailed by both
 *    bases, so it is the strongest claim the payload supports.
 * 2. No claim at all unless the cause information covers every counted entry AND
 *    every one of them is a discharge cause. A `parallel_strings_exceeded`
 *    candidate was dropped on configuration, not current, and an entry hidden
 *    behind "… and N more" is not described by the rendered sample's causes.
 *    In either case the headline falls back to the bare count, which is always
 *    true — the reason lines below carry the detail.
 */
function headline(total: number, causeCounts: Record<string, number>): string {
  const noun = total === 1 ? "battery" : "batteries";
  const bare = `${total} ${noun} excluded`;

  // Counts that do not add up to the total do not describe every excluded
  // candidate — the capped case, where the tail behind "… and N more" is
  // unaccounted for. Claiming over them is exactly the flattening this guards.
  const covered = Object.values(causeCounts).reduce((sum, n) => sum + n, 0);
  if (covered !== total) return bare;

  // An empty histogram cannot reach here: it sums to 0, and `total` is > 0 for
  // every rendered panel.
  const causes = Object.keys(causeCounts);
  if (!causes.every((c) => DISCHARGE_CAUSES.has(c))) return bare;

  const pronoun = total === 1 ? "it" : "they";
  return `${bare} — ${pronoun} cannot be shown to deliver the required current`;
}

export default function ExcludedCandidatesPanel({
  excluded,
  totalCount,
  causeCounts,
  compact = false,
}: ExcludedCandidatesPanelProps): React.ReactElement | null {
  const total = totalCount ?? excluded.length;

  // Never render empty chrome — no "0 excluded" box.
  if (total === 0 || excluded.length === 0) return null;

  const rows = excluded.slice(0, MAX_RENDERED_EXCLUSIONS);
  const hidden = total - rows.length;
  // Falling back to the rendered entries is safe ONLY because `headline`
  // discards counts that do not add up to `total`: a capped `excluded` yields
  // fewer than `total` and is rejected there, so a claim is never made about
  // the entries behind "… and N more".
  const knownCauses = causeCounts ?? countCauses(excluded);

  return (
    <div
      data-testid="excluded-candidates-panel"
      className={`rounded-xl border border-slate-700 bg-slate-800/50 ${compact ? "p-3" : "p-4"}`}
    >
      <div className={`font-medium text-slate-300 ${compact ? "text-xs" : "text-sm"}`}>
        {headline(total, knownCauses)}
      </div>
      <ul className={`mt-2 space-y-1.5 ${compact ? "text-xs" : "text-xs"}`}>
        {rows.map((e, i) => (
          <li key={i}>
            <span className="text-slate-300">
              {e.manufacturer} {e.modelName}
            </span>
            {/* The engine's reason string is the single source of truth (§3.4).
                Rendered verbatim — never re-derived or re-worded here. */}
            <span className="block text-slate-400">{e.reason}</span>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <div className="mt-2 text-xs text-slate-500">
          … and {hidden} more
        </div>
      )}
    </div>
  );
}
