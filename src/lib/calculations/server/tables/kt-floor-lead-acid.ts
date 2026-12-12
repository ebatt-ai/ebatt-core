/**
 * EBATT-419 — Interim conservative floor for sub-hour lead-acid capacity
 * rating factors.
 *
 * PROVENANCE. Every number in this file is committed, with its derivation, its
 * population and its limits, in
 * `docs/architecture-status/EBATT-419-sub-hour-floor.md`. That record is the
 * source of truth; this module encodes it and has no latitude to round, re-cut
 * or re-order the values. It was derived offline by
 * `scripts/audit/EBATT-419-sub-hour-floor.ts` from the committed production
 * capture `scripts/audit/data/EBATT-408-raw-output.json`, over the 152
 * measured-and-480-anchorable VRLA series.
 *
 * PROVISIONAL, PENDING ADR-016 — SUPERSEDED BY P15. The percentile shipped here
 * (P10) is an interim harm bound, not an adjudication. ADR-016 ruling (l.i)
 * fixes the real percentile; P15 removes or subsumes this floor deliberately.
 * The record carries P10, P25 and the median per duration, so changing the
 * percentile later is a value edit against committed evidence rather than a
 * re-derivation.
 *
 * NOT ALL FIVE VALUES ARE MEASUREMENTS. The 10- and 45-minute entries are
 * CONSTRUCTED monotone bounds, borrowed from the 15- and 60-minute measurements
 * respectively — an upper bound on the unmeasured full-population P10 at those
 * durations, not a measurement of it. The per-duration measured cut is
 * non-monotone (P10 falls 0.2315 -> 0.1698 across 10 -> 15 min) because the 29
 * OPzV series enter the population only at 15/30/60 min; a floor curve that
 * descended as duration rose would be a population artefact, not physics. What
 * ships is the running minimum from the long end down. Do NOT describe this
 * table as "the measured P10" (record §2.1).
 *
 * P11 / P15 RE-CHECK NOTE — THE FLOOR ALREADY BITES ON MULTI-PERIOD DUTY
 * CYCLES. CORRECTED BY EBATT-419 SPRINT 4, WHICH MEASURED IT; THE MECHANISM
 * SENTENCE WAS CORRECTED AGAIN BY EBATT-437 SPRINT 5.
 * The floor is keyed on a SECTION-SCOPED duration. `walkSections`
 * (`ieee485-section-walk.ts`) resolves Kt at `t = end(S) - start(P)` for every
 * `(period P, section S)` pair and `calculateCellSizeContributions` reports the
 * pairs of the governing section `S*`. Until EBATT-437 Sprint 3 the key was
 * `timeToEnd = totalDuration - periodStart`; that formula is no longer what the
 * engine evaluates, and `buildDutyCyclePeriods` now writes it only as a
 * placeholder that the walk overwrites. An earlier revision of this note
 * inferred from the old formula that "every period of a 480-minute duty cycle
 * is keyed at >= 60 min", so the floor could not engage until P11 landed the
 * section method. THAT INFERENCE WAS FALSE THEN AND IS FALSE NOW: the key is
 * small for a period sitting near the end of the section being evaluated, not
 * only for a short duty cycle.
 *
 * The measured counter-example is EBATT-396/#502's momentary pulse, which that
 * item deliberately places in the FINAL MINUTE of the discharge: inside the
 * governing section its `t` is 1 min, so it takes the floor's 5-minute low-end
 * clamp (0.1336 against a shipped 0.287) and moved that pin from 176 Ah to
 * 198 Ah (`ieee485-momentary-regression.test.ts`). Momentary pulses are the
 * common case here, and the low-end clamp is the floor's most aggressive value,
 * so the customer-visible effect is NOT confined to sub-hour duty cycles.
 * P11 and P15 must plan against the measured behaviour, not this note's earlier
 * inference (record §6).
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import { interpolateFromTable } from "../utils-math";
import type { IEEE485BatteryType } from "../../shared/types";

/**
 * Chemistries carrying a catalogue-measured conservative envelope bound:
 * `vrla` and (EBATT-804) `vla`.
 *
 * DP-39 withheld `vla` while the catalogue held ZERO `vla` rows — with nothing
 * measured, any `vla` floor would have been invented, and borrowing `vrla`'s is
 * ADR-016 ruling (l.iii)'s call, not EBATT-419's. EBATT-804 lifts DP-39 **for
 * the envelope gate only**: the 25 EverExceed OPzS (VLA) catalogue rows and
 * their measured discharge series are now committed, so `vla` resolves its OWN
 * OPzS envelope (`resolveVlaEnvelopeKt`), never
 * `vrla`'s VRLA-derived aggregate curve.
 *
 * The retired `SUB_HOUR_CAPACITY_FRACTION_FLOOR` table below stays `vrla`-only:
 * this gate admits `vla` to the live envelope, not to that historical table.
 */
export const FLOORED_CHEMISTRIES = [
  "vrla",
  "vla",
] as const satisfies readonly IEEE485BatteryType[];

/**
 * Boundary of THIS MODULE's own pre-EBATT-447 mechanism, in minutes — the
 * comparison inside `applySubHourFloor` below is strictly less-than, NOT
 * less-than-or-equal (D1). EBATT-447 (P26) substituted the envelope as the
 * live source below this boundary; EBATT-448 (P27) widened the ENGINE's band
 * to 480 minutes (`ENVELOPE_BAND_MAX_MINUTES`, the envelope resolver module);
 * EBATT-448 Sprint 3 (DP-66) then retired `applySubHourFloor` from the live
 * path entirely — `resolveKtAt`'s `else` branch no longer calls it for any
 * chemistry or duration. THIS CONSTANT IS THEREFORE DEAD ON THE LIVE PATH:
 * no call `resolveKtAt` makes reads it, directly or indirectly. It is
 * retained, unchanged at 60, only because `applySubHourFloor` itself is
 * retained as historical-bound test coverage
 * (`ieee485-sub-hour-floor.test.ts`) and still needs it for that purpose —
 * changing it would silently change what those tests pin.
 *
 * THE DISCLOSED DISCONTINUITY THIS BOUNDARY USED TO PRODUCE IS ELIMINATED, not
 * smoothed, by EBATT-448: before the flip, 59.9 min took the envelope (0.4879)
 * and 60.0 min took the shipped table (0.822), a 1.685x step in required
 * capacity across 0.1 minutes (0.822 / 0.4879 = 1.6847). After the flip both
 * sides of 60 minutes resolve the SAME envelope value, 0.4879 — the band
 * widened, the curve did not change. There is no discontinuity at 480 minutes
 * either: `AGGREGATE_CONSERVATIVE_CURVE[480] = 1.0000` by construction, so the
 * envelope and the shipped table agree exactly at that point (SPEC §3.4).
 */
export const SUB_HOUR_BOUNDARY_MINUTES = 60;

/**
 * Capacity fraction at the chosen conservative percentile, normalised to each
 * series' own 480-minute row (never to the nameplate — see record §3, the one
 * requirement whose violation silently invalidates the floor).
 *
 * Values are fixed by `docs/architecture-status/EBATT-419-sub-hour-floor.md` §2.
 */
/**
 * RETIRED FROM THE LIVE PATH as of EBATT-448 Sprint 3 (DP-66). No module
 * under `src/lib/` imports this constant any more — `resolveClassEnvelopeKt`
 * (the per-class conservative Kt envelope resolver) governs `[5,480]` for
 * `vrla` there instead. Retained as historical-bound coverage
 * (`ieee485-sub-hour-floor.test.ts`) and for the DP-39 `vla`-absence guard
 * (`ieee485-floor-notice-surface-guard.test.ts`), which asserts this table's
 * key set stays `["vrla"]`.
 */
export const SUB_HOUR_CAPACITY_FRACTION_FLOOR: Partial<
  Record<IEEE485BatteryType, Record<number, number>>
> = {
  vrla: {
    5: 0.1336, // measured at this duration (n=84)
    10: 0.1698, // CONSTRUCTED monotone bound, borrowed from 15 min — not a measurement
    15: 0.1698, // measured at this duration (n=113)
    30: 0.2955, // measured at this duration (n=113)
    45: 0.4879, // CONSTRUCTED monotone bound, borrowed from 60 min — not a measurement
  },
};

export interface FlooredKt {
  kt: number;
  floored: boolean;
}

/**
 * Cap the effective Kt at the catalogue's conservative percentile.
 *
 * The engine DIVIDES by Kt (`ieee485-section-walk.ts:90`), so capping Kt RAISES
 * required capacity. Returns the table value unchanged for every chemistry,
 * duration and input this floor does not govern, so a caller that never trips
 * the floor is byte-identical to today's behaviour.
 *
 * RETIRED FROM THE LIVE PATH as of EBATT-448 Sprint 3 (DP-66). No module
 * under `src/lib/` imports this function any more — `engine-ieee485.ts`'s
 * `resolveKtAt` resolves the whole `[5,480]` VRLA band through
 * `resolveClassEnvelopeKt` (the per-class conservative Kt envelope resolver)
 * instead. Below 60 minutes, when the envelope resolves through the
 * `"unknown"` aggregate branch, the two are the same function (max |Δ| = 0,
 * SPEC.md §3.2) — see the EBATT-453 paragraph on `SUB_HOUR_FLOOR_NOTE` below
 * for why that qualifier now matters; from 60 to 480 the envelope is strictly lower than this
 * function's table passthrough (SPEC.md §3.1) — that movement is Sprint 1's,
 * not this retirement's, which moves nothing. Retained only as
 * historical-bound test coverage (`ieee485-sub-hour-floor.test.ts`) and as
 * the reference the envelope's `(0,60)` sweep is pinned against
 * (`ieee485-envelope-subsumption.test.ts`).
 */
export function applySubHourFloor(
  batteryType: IEEE485BatteryType,
  durationMinutes: number,
  tableKt: number,
): FlooredKt {
  const floor = SUB_HOUR_CAPACITY_FRACTION_FLOOR[batteryType];
  if (!floor) return { kt: tableKt, floored: false };
  if (durationMinutes >= SUB_HOUR_BOUNDARY_MINUTES) {
    return { kt: tableKt, floored: false };
  }
  // D2/D3: `interpolateFromTable` interpolates logarithmically between the
  // floor's grid points — the same convention the shipped table uses, so a
  // comparison between the two is meaningful at every duration — and clamps at
  // both ends. The low-end clamp is D2: below the catalogue's 5-minute short
  // end, clamp rather than extrapolate a curve past its measured range.
  const flooredKt = interpolateFromTable(floor, durationMinutes);
  // D5: a cap, never a lift. If a table value is already below the floor, the
  // floor must not raise it back up and thereby reduce required capacity.
  return flooredKt < tableKt
    ? { kt: flooredKt, floored: true }
    : { kt: tableKt, floored: false };
}

/**
 * The disclosure appended to `complianceNotes` when, and only when, the floor
 * fires. Exported so tests and the §8.A runtime probe assert one shared
 * constant rather than a duplicated string literal.
 *
 * SOURCE, AS OF EBATT-447 (P26): below the sub-hour boundary the capped value
 * is now read from the sibling monotone-repaired aggregate envelope resolver
 * (`resolveClassEnvelopeKt`, EBATT-446), not from this module's own
 * `SUB_HOUR_CAPACITY_FRACTION_FLOOR` table — `resolveKtAt` in
 * `engine-ieee485.ts` selects the envelope path whenever this floor's
 * pre-EBATT-447 conditions hold. Over that range the two sources are the SAME
 * FUNCTION (max |Δ| = 0 for durations under 60 minutes, SPEC.md §3.1), so the
 * substitution moves no number. `applySubHourFloor` and
 * `SUB_HOUR_CAPACITY_FRACTION_FLOOR` below are retained unchanged as the
 * pre-EBATT-447 mechanism and as the reference the envelope is pinned
 * against — they are no longer the code path this note describes.
 *
 * Claim/effect parity: the code does exactly what this text says — it caps Kt,
 * which raises required capacity, and it says so only on calculations where the
 * cap actually applied. The text cites no IEEE 485 clause and makes no
 * standards claim; no copy of the standard exists in this repository, and this
 * floor derives from in-repo catalogue data only.
 *
 * The stated condition is per PERIOD and SECTION-SCOPED, because that is what
 * the engine does. EBATT-437 Sprint 3 replaced the whole-cycle key
 * `timeToEnd = totalDuration - periodStart` with §6.4.2's section walk
 * (`ieee485-section-walk.ts`), so Kt — and therefore the floor — is resolved at
 * `t = end(S) - start(P)` for every `(period, section)` pair, and the values the
 * customer sees are the pairs of the GOVERNING section `S*` (ADR-015 rulings
 * (f.i) and (f.v)). EBATT-437 Sprint 5 reworded the note to match:
 *
 *   - "to the end of discharge" was false under the section method. A period can
 *     be keyed sub-hour while hundreds of minutes of discharge remain, because
 *     the section it is evaluated in ends earlier than the duty cycle does.
 *   - "duty cycles under 60 minutes" would still be false: an eight-hour duty
 *     cycle containing a one-minute end pulse emits this note.
 *
 * The quantity that actually decides it is not in the customer's input at all,
 * so the note names the column that displays it — `t to section end` on the duty
 * cycle table (`t to §-end` in the paid PDF, narrowed for column width). Deleting
 * the note instead of rewording it is ruled out by ADR-015 `:634-657`: the floor
 * still fires, on more periods than before.
 *
 * EBATT-448 (P27) REWORD. The band this note describes widens from `[5,60)` to
 * `[5,480]` (`ENVELOPE_BAND_MAX_MINUTES`), which falsifies two sentences of the
 * prior text: "begin less than 60 minutes before" (the band is no longer 60
 * minutes) and "identical to the interim floor table it replaces, so the same
 * periods are capped at the same values as before" (true only below 60 minutes;
 * from 60 to 480 the bound now changes the number, SPEC §3.1). The rewording
 * below names 480 minutes instead of 60 and states that the bound changes the
 * number in the mid band — WITHOUT claiming a uniform increase: SPEC §3.6 found
 * the flip REDUCES required capacity for some decreasing multi-period duty
 * cycles, so the note says "raises or lowers" rather than "raises".
 *
 * EBATT-453 (P23b2) REWORD. EBATT-452 (P23b1) added the `cls` parameter to
 * `resolveKtAt` (`engine-ieee485.ts`) that lets a real construction class be
 * supplied instead of `"unknown"`; that parameter still defaults to
 * `"unknown"` and nothing yet passes a real class — P23b3 is the sprint that
 * will. The sentence this note previously carried, claiming the sub-60 bound
 * matched the prior interim floor table's value, is true only of the
 * `"unknown"` aggregate branch: the sibling per-class envelope resolver
 * (EBATT-446/P25) returns a matched class cell's own bound directly,
 * bypassing monotone repair entirely, and that bound is not this module's
 * interim floor table value. Once P23b3 supplies a class, the
 * old sentence becomes false in a paid deliverable. The rewording below
 * replaces it with the weaker, source-agnostic claim that the bound is at or
 * below the shipped catalogue factor at every point under 480 minutes — true
 * of both the aggregate branch (this module's table) and a class-resolved
 * bound (SPEC.md EBATT-453 §4.1), so it does not need to change again when
 * P23b3 ships.
 */
export const SUB_HOUR_FLOOR_NOTE =
  "Conservative envelope bound applied: for VRLA duty cycle periods keyed " +
  "under 480 minutes from the end of the governing section this battery was " +
  "sized on (the t-to-section-end column of the duty cycle table, not the end " +
  "of your duty cycle), " +
  "the capacity rating factor has been capped at a bound read from a conservative " +
  "envelope over the measured manufacturer catalogue discharge series, which " +
  "raises or lowers the required capacity depending on the shape of the duty " +
  "cycle. That bound is at or below the shipped catalogue factor at every " +
  "point under 480 minutes, and the two agree exactly at 480 minutes, so " +
  "periods keyed under that anchor are no longer capped at the same values as " +
  "before. The shipped " +
  "sub-hour factors are not supported by that catalogue data. This bound is " +
  "an interim conservative bound ratified by ADR-016 (ruling l.i); it is not " +
  "a cell-specific manufacturer value.";
