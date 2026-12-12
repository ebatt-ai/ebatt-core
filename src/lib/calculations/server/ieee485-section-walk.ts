/**
 * IEEE Std 485-2020 §6.4.2 — the section walk.
 *
 * A "section" S is the first S periods of the duty cycle taken together, ending
 * at `end(S)`. §6.4.2 equation (2) sizes the battery on the LARGEST section, not
 * on a running cumulative total: F = max over S of F_S. Every period P ≤ S is
 * re-evaluated at a section-scoped duration `t = end(S) − start(P)`, so the same
 * period contributes a DIFFERENT term in each section it appears in.
 *
 * Adjudicated by `adr/ADR-015-section-method-adjudication.md`.
 *
 * Server-only. Do NOT import from client code.
 *
 * EBATT-437 Sprint 1: this module is INERT. Nothing in `src/` imports it and
 * `engine-ieee485.ts` is unchanged; the engine wiring is Sprint 3. `resolveKt`
 * is injected rather than imported so the walk never depends on the engine.
 *
 * EBATT-964 Sprint 3: `walkSections` accepts an optional per-period temperature
 * multiplier `resolveTt` (Tt = 1 / published performance factor). When it is
 * passed, a term's `termAh` is the DERATED term and the governing section is
 * chosen by the derated sum F_T; the undated sum F_0 is carried beside it as
 * `ratedAh`. With no resolver the object and every float are bit-identical to
 * the pre-Sprint-3 walk: no multiply by 1 and no new key.
 */
import "server-only";

import type { DutyCyclePeriod } from "../shared/types";
import type { ResolvedKt } from "./tables/kt-long-end-clamp";

/**
 * Resolves the capacity rating factor Kt at a section-scoped duration, together
 * with BOTH disclosure flags. Injected by the caller (which owns the
 * chemistry) so this module carries no table and no engine dependency.
 *
 * EBATT-445: widened from `FlooredKt` to `ResolvedKt`. Required, not optional —
 * a resolver that silently omits the long-end flag is the "false forever"
 * failure `getTableKtFactor`'s doc block warns about, one flag over.
 */
export type ResolveKt = (tMinutes: number) => ResolvedKt;

/** Tt = 1 / the published performance factor. Multiplies a term's rated Ah. */
export type ResolveTt = (tMinutes: number) => number;

/** One period's contribution to one section. */
export interface SectionTerm {
  periodNumber: number;
  /** `end(S) − start(P)` — section-scoped, NOT time to the end of the cycle. */
  tMinutes: number;
  deltaAmps: number;
  Kt: number;
  ktFloorApplied: boolean;
  /** EBATT-445 / ADR-020 (m).3: `Kt` was held at the table's last key. */
  ktLongEndClampApplied: boolean;
  /** The SIGNED term in Ah. Negative for a load decrease — never clamped. */
  termAh: number;
  /**
   * EBATT-964 Sprint 3: the NiCd derating multiplier for this term's own
   * `tMinutes` (Tt = 1 / published factor). Present only when a resolver was
   * passed.
   */
  Tt?: number;
  /** The signed term BEFORE Tt. `termAh` above is the derated term when `Tt` is set. */
  ratedTermAh?: number;
}

/** One candidate section S and its total F_S. */
export interface SectionCandidate {
  /** The section index S, 1-based: the section ends at `end(S)`. */
  section: number;
  terms: SectionTerm[];
  /** The section sum before Tt (F_0). `uncorrectedAh` is the derated sum (F_T). */
  ratedAh?: number;
  /** The derated section sum (F_T). Equal to `ratedAh` when no resolver was passed. */
  uncorrectedAh: number;
}

/** The full walk: every candidate, plus the governing section S* and its F. */
export interface SectionWalk {
  candidates: SectionCandidate[];
  /** S*, the 1-based governing section. `0` when there are no periods. */
  governingSection: number;
  /** F = F_{S*}, the uncorrected cell size in Ah. `0` when there are no periods. */
  uncorrectedAh: number;
  /** F_0 of S* — the section sum before Tt. Present only when a resolver was passed. */
  ratedAh?: number;
}

/**
 * Walk every section of a duty cycle and return the governing one.
 *
 * O(N²) in the number of periods by construction — each of the N sections sums
 * up to N terms. Duty cycles are single-digit-length in practice.
 */
export function walkSections(
  periods: DutyCyclePeriod[],
  resolveKt: ResolveKt,
  /**
   * EBATT-964 Sprint 3: optional per-period temperature multiplier. Optional and
   * last so every existing caller is byte-compatible; when omitted, no `Tt`,
   * `ratedTermAh` or `ratedAh` key is emitted and every float is today's.
   */
  resolveTt?: ResolveTt,
): SectionWalk {
  const candidates: SectionCandidate[] = [];

  for (let s = 1; s <= periods.length; s++) {
    const sectionEnd = periods[s - 1].endTime;
    const terms: SectionTerm[] = [];
    let uncorrectedAh = 0;
    let ratedAh = 0;

    // Ascending P = 1..S. The accumulation ORDER is load-bearing: the committed
    // 6-dp control figures are float sums taken in this order.
    for (let p = 1; p <= s; p++) {
      const period = periods[p - 1];
      const tMinutes = sectionEnd - period.startTime;
      const { kt, floored, longEndClamped } = resolveKt(tMinutes);
      // §6.5 steps (c)/(f): the sign is RECORDED and CARRIED. Never clamp,
      // never Math.abs — ADR-015 (f.ii) rules zeroing a direct violation.
      const termAh = (period.loadChange * (tMinutes / 60)) / kt;
      const tt = resolveTt ? resolveTt(tMinutes) : undefined;
      const deratedTermAh = tt === undefined ? termAh : termAh * tt;
      terms.push({
        periodNumber: period.periodNumber,
        tMinutes,
        deltaAmps: period.loadChange,
        Kt: kt,
        ktFloorApplied: floored,
        ktLongEndClampApplied: longEndClamped,
        termAh: deratedTermAh,
        ...(tt === undefined ? {} : { Tt: tt, ratedTermAh: termAh }),
      });
      uncorrectedAh += deratedTermAh;
      ratedAh += termAh;
    }

    candidates.push({
      section: s,
      terms,
      uncorrectedAh,
      ...(resolveTt ? { ratedAh } : {}),
    });
  }

  // §6.4.2 equation (2): F = max over SECTIONS, not a running total. Strict `>`
  // against the incumbent, so on an exact tie the LOWEST S governs (D3's S* = 1
  // depends on the max being taken this way, not on a >= sweep).
  let governingSection = 0;
  let uncorrectedAh = 0;
  let ratedAh = 0;
  for (const candidate of candidates) {
    if (governingSection === 0 || candidate.uncorrectedAh > uncorrectedAh) {
      governingSection = candidate.section;
      uncorrectedAh = candidate.uncorrectedAh;
      ratedAh = candidate.ratedAh ?? 0;
    }
  }

  const walk: SectionWalk = { candidates, governingSection, uncorrectedAh };
  // `ratedAh` is part of the Sprint 3 resolver contract only: with no resolver
  // the returned object keeps exactly its pre-Sprint-3 three keys.
  return resolveTt ? { ...walk, ratedAh } : walk;
}
