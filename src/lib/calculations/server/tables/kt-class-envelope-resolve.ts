/**
 * EBATT-446 Sprint 3 (P25) — the aggregate conservative `Kt` curve and the
 * class-envelope resolution function, typed and inert.
 *
 * PROVENANCE. `AGGREGATE_CONSERVATIVE_CURVE` is transcribed verbatim from
 * `docs/architecture-status/EBATT-442-class-envelope.md` §7 (`:160-163`), the
 * P10 curve over the 152 measured-and-480-anchorable series. The monotone
 * repair rule below is `EBATT-442-class-envelope.md` §8 (`:182-202`).
 *
 * THE CURVE SHIPS RAW AND NON-MONOTONE. Two named inversions — 10->15 min:
 * 0.2315->0.1698, and 45->60 min: 0.5190->0.4879 — are coverage artefacts of
 * when the `OPzV` series enters the population, not physics. `ADR-016:475`
 * forbids describing this curve as "monotonic".
 *
 * THE MONOTONE REPAIR IS OPT-IN AND REPORTED, never silently applied and
 * never baked into the exported constant. `resolveClassEnvelopeKt` reports
 * whether it fired via `EnvelopeLookup.monotoneRepairApplied` so a caller
 * that repairs the curve cannot silently ship a third, undisclosed number —
 * the exact failure mode P15 (EBATT-442) exists to end.
 *
 * `envelopeAt` DOES EXACT-MATCH LOOKUP ONLY — NO PER-CLASS INTERPOLATION.
 * `EnvelopeBasis` (`"measured" | "constructed" | "insufficient-n"`) is a
 * closed union with no "interpolated" member, so an interpolated value
 * between two class cells would have no valid `basis` to report. This single
 * exact-match rule also means a duration absent for a class (e.g. `OPzV@45`,
 * `ABSENT_CELLS` in `kt-class-envelope.ts`) and a duration off the 13-point
 * grid entirely (e.g. 200 min) both fall through to the aggregate branch
 * identically — `ABSENT_CELLS` is therefore deliberately NOT imported here;
 * the absence is already encoded by `CLASS_ENVELOPE` simply not carrying that
 * row. Do NOT "helpfully" add curve-crossing interpolation within a class.
 *
 * A KNOWN CLASS AT A NON-GRID DURATION THEREFORE RESOLVES
 * CLASS-INDEPENDENTLY, VIA THE AGGREGATE CURVE — NOT AGAINST THAT CLASS'S OWN
 * ENVELOPE. That aggregate result is NOT guaranteed conservative relative to
 * the class's own cells: `resolveClassEnvelopeKt("OPzV", 200)` returns the
 * aggregate `0.814141`, while `OPzV`'s own bracketing cells (`OPzV@180`
 * `0.7616`, `OPzV@240` `0.8358`) imply `0.788775` — the aggregate is +3.22%
 * `Kt`, i.e. a ~3% SMALLER battery, than `OPzV`'s own measured envelope. Per
 * SPEC.md §2, `Kt` is a divisor and conservative means the SMALLER number, so
 * this is the NON-CONSERVATIVE direction. The resolved surface can also
 * INVERT at the class/aggregate seam as a result:
 * `resolveClassEnvelopeKt("ST", 180)` returns the exact cell `0.8288`, but
 * `resolveClassEnvelopeKt("ST", 200)` returns the aggregate `0.814141` — `Kt`
 * falls as duration rises. P26 must adjudicate this consequence before wiring
 * this module in, and Sprint 5's tests must pin non-grid-duration cases for a
 * named class against `"unknown"`'s result, or otherwise assert
 * class-independence explicitly, rather than asserting containment within
 * that class's own bracket.
 *
 * REUSES `interpolateFromTable` — does not hand-roll interpolation. Per
 * ADR-020 ruling (m), Kt must never extrapolate past the 480-minute anchor;
 * `interpolateFromTable` already clamps at both ends and interpolates
 * logarithmically in between, which is exactly this requirement.
 *
 * THIS MODULE IS INERT. Nothing imports it at the end of this sprint. P26
 * (not yet authored) is the eventual consumer, via `resolveKtAt`
 * (`engine-ieee485.ts:91`).
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import { interpolateFromTable } from "../utils-math";
import type { ConstructionClass } from "../../shared/construction-class";
import { CLASS_ENVELOPE, ENVELOPE_GRID, type EnvelopeBasis } from "./kt-class-envelope";

/**
 * EBATT-448 (P27): the widest duration the envelope may govern, in minutes.
 *
 * Read from `ENVELOPE_GRID`'s last key rather than written as `480`, so the
 * band and the table it resolves against cannot drift apart. ADR-020 ruling
 * (m).2 forbids extrapolating `Kt` past the last measured key "here and in any
 * successor item": past this bound the engine returns the shipped table value
 * and P22's long-end clamp disclosure governs, exactly as before.
 */
export const ENVELOPE_BAND_MAX_MINUTES: number =
  ENVELOPE_GRID[ENVELOPE_GRID.length - 1];

/**
 * EBATT-454 (P23b3). The degrade disclosure. Emitted by the engine, pushed
 * LAST onto `complianceNotes`, only when the route resolved
 * `basis: "degraded-no-match"` — a model name was present but matched none of
 * `inferConstructionClass`'s six rules (DP-37; EBATT-804 added the OPzS rule).
 *
 * It lives HERE, in the envelope resolver, because inertness-guard case 1
 * censuses every file under `src/lib/` for the string "kt-class-envelope"
 * against a short allowlist this module is already on. It also matches the
 * shipped idiom: each disclosure ships with its own table module
 * (`SUB_HOUR_FLOOR_NOTE`, `LONG_END_CLAMP_NOTE`).
 *
 * WORDING CONTRACT: it names a CATALOGUE COVERAGE GAP and its direction. It
 * must never claim the number is wrong — the aggregate envelope is a valid
 * conservative bound, and asserting otherwise would be a false statement in a
 * paid deliverable.
 */
export const CLASS_DEGRADE_NOTE =
  "Selected-model construction class not recognised: the sizing factor was " +
  "resolved from the aggregate conservative envelope across all catalogue " +
  "construction classes rather than from this model's own class. This is a " +
  "catalogue coverage gap, not a calculation error, and it is the conservative " +
  "direction for every class except OPzV.";

export const AGGREGATE_CONSERVATIVE_CURVE: Readonly<Record<number, number>> = {
  5: 0.1336,
  10: 0.2315,
  15: 0.1698,
  30: 0.2955,
  45: 0.5190,
  60: 0.4879,
  90: 0.6452,
  120: 0.6857,
  180: 0.7981,
  240: 0.8419,
  300: 0.8775,
  360: 0.9210,
  480: 1.0000,
};

/**
 * One committed OPzS (VLA) envelope cell. Derived by
 * `scripts/audit/EBATT-804-opzs-envelope.ts` and committed with its derivation in
 * `docs/architecture-status/EBATT-804-opzs-envelope.md`. `bound` is the published value
 * (the running-minimum-repaired P10, amendment 3); `raw` is retained as the audit trail.
 */
export interface OpzsEnvelopePoint {
  durationMinutes: number;
  n: number;
  raw: number;
  bound: number;
  basis: EnvelopeBasis;
}

/**
 * The committed OPzS (vented lead-acid, VLA) conservative envelope — EBATT-804.
 *
 * PROVENANCE. P10 (`ENVELOPE_PERCENTILE = 0.1`) over the 190 measured-and-480-anchorable
 * OPzS series in `docs/ops/everexceed-ingest/opzs-discharge.csv`, normalised to each
 * series' own 480-minute row, never `nominal_capacity_ah`. `Kt` is a divisor, so a lower
 * fraction is the conservative direction. 45 is absent because the sheet has no
 * 45-minute row. Reproduce with `npx tsx scripts/audit/EBATT-804-opzs-envelope.ts`; the
 * derivation record is `docs/architecture-status/EBATT-804-opzs-envelope.md`.
 *
 * `bound` IS THE REPAIRED VALUE (amendment 3): the running-minimum repair was applied
 * when the curve was committed, not at resolution — here `raw === bound` at all 12
 * cells because the raw curve is strictly increasing. `raw` is kept as the audit trail.
 * (`AGGREGATE_CONSERVATIVE_CURVE`'s "never baked" docblock above describes the VRLA
 * curve and is untouched.)
 */
export const OPZS_ENVELOPE: readonly OpzsEnvelopePoint[] = [
  { durationMinutes: 5, n: 190, raw: 0.03962003968253968, bound: 0.03962003968253968, basis: "measured" },
  { durationMinutes: 10, n: 190, raw: 0.07864880952380952, bound: 0.07864880952380952, basis: "measured" },
  { durationMinutes: 15, n: 190, raw: 0.11386458333333334, bound: 0.11386458333333334, basis: "measured" },
  { durationMinutes: 30, n: 190, raw: 0.20435119047619046, bound: 0.20435119047619046, basis: "measured" },
  { durationMinutes: 60, n: 190, raw: 0.3468333333333333, bound: 0.3468333333333333, basis: "measured" },
  { durationMinutes: 90, n: 151, raw: 0.45988805970149255, bound: 0.45988805970149255, basis: "measured" },
  { durationMinutes: 120, n: 188, raw: 0.5542377260981912, bound: 0.5542377260981912, basis: "measured" },
  { durationMinutes: 180, n: 188, raw: 0.6702651515151515, bound: 0.6702651515151515, basis: "measured" },
  { durationMinutes: 240, n: 189, raw: 0.7546936114732725, bound: 0.7546936114732725, basis: "measured" },
  { durationMinutes: 300, n: 190, raw: 0.838299585826047, bound: 0.838299585826047, basis: "measured" },
  { durationMinutes: 360, n: 39, raw: 0.8911684782608694, bound: 0.8911684782608694, basis: "measured" },
  { durationMinutes: 480, n: 190, raw: 1, bound: 1, basis: "measured" },
];

/** The VLA aggregate: the OPzS cells keyed by duration, for non-OPzS/unknown classes. */
export const VLA_CONSERVATIVE_CURVE: Readonly<Record<number, number>> = Object.fromEntries(
  OPZS_ENVELOPE.map((c) => [c.durationMinutes, c.bound]),
);

/**
 * Resolve the conservative Kt for a VENTED lead-acid (vla) call. A class cell is used only for
 * "OPzS"; every other class (including "unknown") interpolates the VLA curve. Never reads
 * AGGREGATE_CONSERVATIVE_CURVE (VRLA-derived) — ADR-016 (l.iii).
 */
export function resolveVlaEnvelopeKt(
  cls: EnvelopeClass,
  durationMinutes: number,
  opts: { monotone?: boolean } = {},
): EnvelopeLookup {
  const cell =
    cls === "OPzS"
      ? OPZS_ENVELOPE.find((c) => c.durationMinutes === durationMinutes)
      : undefined;
  if (cell) {
    return { kt: cell.bound, basis: cell.basis, monotoneRepairApplied: false };
  }
  const curve = opts.monotone
    ? monotoneRepaired(VLA_CONSERVATIVE_CURVE)
    : VLA_CONSERVATIVE_CURVE;
  return {
    kt: interpolateFromTable(curve, durationMinutes),
    basis: "aggregate",
    monotoneRepairApplied: opts.monotone === true,
  };
}

/** The VLA disclosure, pushed only when the VLA envelope bound actually bit. */
export const VLA_ENVELOPE_NOTE =
  "Conservative VLA envelope bound applied: for vented lead-acid (VLA) duty " +
  "cycle periods keyed under 480 minutes from the end of the governing section " +
  "this battery was sized on, the capacity rating factor has been capped at a " +
  "bound read from a conservative envelope over the measured OPzS catalogue " +
  "discharge series. This is a catalogue-derived bound, not a cell-specific " +
  "manufacturer value; select the battery to use its own datasheet curve where " +
  "one is available.";

export type EnvelopeClass = ConstructionClass | "unknown";

export interface EnvelopeLookup {
  kt: number;
  basis: EnvelopeBasis | "aggregate";
  /** True iff the §8 running-minimum repair was applied to the aggregate curve here. */
  monotoneRepairApplied: boolean;
}

function envelopeAt(
  cls: ConstructionClass,
  durationMinutes: number,
): { bound: number; basis: EnvelopeBasis } | undefined {
  const cell = CLASS_ENVELOPE.find(
    (c) => c.cls === cls && c.durationMinutes === durationMinutes,
  );
  return cell ? { bound: cell.bound, basis: cell.basis } : undefined;
}

function monotoneRepaired(
  curve: Readonly<Record<number, number>>,
): Record<number, number> {
  const longestFirst = Object.keys(curve).map(Number).sort((a, b) => b - a);
  const repaired: Record<number, number> = {};
  let runningMin = Infinity;
  for (const t of longestFirst) {
    runningMin = Math.min(curve[t], runningMin);
    repaired[t] = runningMin;
  }
  return repaired;
}

/**
 * Resolve the conservative `Kt` bound for a construction class (or
 * `"unknown"`) at a given duration. Falls back to the aggregate curve for an
 * unknown class, a class absent at this duration, or a duration off the
 * 13-point grid entirely — see `envelopeAt`'s docblock above for why those
 * three cases collapse into one exact-match rule.
 */
export function resolveClassEnvelopeKt(
  cls: EnvelopeClass,
  durationMinutes: number,
  opts: { monotone?: boolean } = {},
): EnvelopeLookup {
  const cell = cls === "unknown" ? undefined : envelopeAt(cls, durationMinutes);
  if (cell) {
    return { kt: cell.bound, basis: cell.basis, monotoneRepairApplied: false };
  }
  // Unknown class, or a class ABSENT at this duration (OPzV@10/45/90,
  // ST/T12V@360), or a duration off the 13-point grid entirely: fall back
  // to the aggregate curve, per the P25 consumption contract item 2.
  const curve = opts.monotone
    ? monotoneRepaired(AGGREGATE_CONSERVATIVE_CURVE)
    : AGGREGATE_CONSERVATIVE_CURVE;
  return {
    kt: interpolateFromTable(curve, durationMinutes),
    basis: "aggregate",
    monotoneRepairApplied: opts.monotone === true,
  };
}
