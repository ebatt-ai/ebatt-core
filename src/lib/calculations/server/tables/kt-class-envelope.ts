/**
 * EBATT-446 Sprint 2 (P25) — the per-class conservative `Kt` envelope, typed
 * and inert.
 *
 * PROVENANCE. Every cell below is committed, with its derivation, its
 * population and its justification, in
 * `docs/architecture-status/EBATT-442-class-envelope.md` §6 (the 4-dp table)
 * and `docs/architecture-status/EBATT-442-opzv-construction.md` §9 (the
 * `OPzV@5` construction). The machine-readable cross-check is
 * `src/__tests__/scripts/ieee485-class-envelope.test.ts:87-160`. This module
 * transcribes that committed record; it does not re-derive it, and it has no
 * latitude to round, re-cut or re-order the values.
 *
 * ASYMMETRIC WITH `../../shared/construction-class.ts` — DELIBERATELY.
 * That module carries no `import "server-only"` because the offline audit
 * script (`scripts/audit/EBATT-420-capacity-fraction.ts`, run under plain
 * `tsx`) must import it, and `server-only` resolves to a throwing build
 * outside a Server Component. This module is the opposite case: a
 * proprietary `Kt` table, the sibling of `kt-floor-lead-acid.ts`, and nothing
 * under `scripts/` consumes it. `import "server-only"` is therefore present
 * here and must stay present.
 *
 * EVERY CLASS'S 480-MINUTE CELL IS `1.0000` — NOT A COINCIDENCE, NOT A
 * ROUNDING ARTEFACT. `capacityFractions()` (`EBATT-420-capacity-fraction.ts:233`)
 * normalises every fraction to that series' OWN 480-minute row, never to
 * `nominal_capacity_ah`. P25's (and P26's downstream) "the 480-minute
 * production case stays at 120 Ah" claim rests on this fact and nothing else.
 *
 * FIELD SET IS NARROWER THAN THE PRODUCING TYPE. The audit script's
 * `EnvelopePoint` (`EBATT-420-capacity-fraction.ts:128-150`) also carries
 * `raw` and `note`; neither is carried forward here. `raw` is a pre-repair
 * intermediate with no consumer in this module. `note` there is built from
 * live values at derivation time (`:357-368`) — hand-copying it into a string
 * literal here would let it drift from the numbers it describes, so the
 * `basis` label plus this file's per-cell comments carry that meaning instead.
 *
 * THIS MODULE IS INERT. Nothing imports it at the end of this sprint — it is
 * written, typed and transcribed, but not wired. P26 (not yet authored) is
 * the eventual consumer, via `resolveKtAt` (`engine-ieee485.ts:91`).
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { ConstructionClass } from "../../shared/construction-class";

export type EnvelopeBasis = "measured" | "constructed" | "insufficient-n";

export interface ClassEnvelopePoint {
  cls: ConstructionClass;
  durationMinutes: number;
  /** Series in this class carrying a fraction at this duration. `0` iff constructed. */
  n: number;
  /** The published bound to 4 dp. */
  bound: number;
  basis: EnvelopeBasis;
}

export const ENVELOPE_GRID = [
  5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480,
] as const;

export const ENVELOPE_PERCENTILE = 0.1;

/**
 * 60 cells: 5 classes x 13 grid points - 5 absences (`ABSENT_CELLS` below).
 * 13 cells are non-`measured`: `OPzV@5` (`constructed`) and 12
 * `insufficient-n` cells (`MR2` and `T12V` at 5/10/15/30/45/60, both below
 * `MIN_SERIES_FOR_ENVELOPE = 20`, `EBATT-420-capacity-fraction.ts:47`).
 */
export const CLASS_ENVELOPE: readonly ClassEnvelopePoint[] = [
  // OPzV — no 5-minute row exists in the capture (absence, not zero); the
  // 5-minute cell is CONSTRUCTED (see comment below). Absent at 10, 45, 90.
  // CONSTRUCTED, not measured: OPzV@15's bound 0.1343 scaled by 0.4579, the
  // MINIMUM (not the mean) of the two measured 5/15 bound ratios available
  // (MR2-MAX 0.4579, ST 0.4970) — the minimum is the only aggregator whose
  // direction cannot make the bound less conservative. 0.1343 x 0.4579 ->
  // 0.0615. See EBATT-442-opzv-construction.md §9.
  { cls: "OPzV", durationMinutes: 5, n: 0, bound: 0.0615, basis: "constructed" },
  { cls: "OPzV", durationMinutes: 15, n: 29, bound: 0.1343, basis: "measured" },
  { cls: "OPzV", durationMinutes: 30, n: 29, bound: 0.2480, basis: "measured" },
  { cls: "OPzV", durationMinutes: 60, n: 29, bound: 0.4212, basis: "measured" },
  { cls: "OPzV", durationMinutes: 120, n: 29, bound: 0.6312, basis: "measured" },
  { cls: "OPzV", durationMinutes: 180, n: 29, bound: 0.7616, basis: "measured" },
  { cls: "OPzV", durationMinutes: 240, n: 29, bound: 0.8358, basis: "measured" },
  { cls: "OPzV", durationMinutes: 300, n: 29, bound: 0.8854, basis: "measured" },
  { cls: "OPzV", durationMinutes: 360, n: 29, bound: 0.9344, basis: "measured" },
  { cls: "OPzV", durationMinutes: 480, n: 29, bound: 1.0000, basis: "measured" },

  { cls: "MR2-MAX", durationMinutes: 5, n: 20, bound: 0.1334, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 10, n: 20, bound: 0.2312, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 15, n: 20, bound: 0.2914, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 30, n: 20, bound: 0.4523, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 45, n: 20, bound: 0.5475, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 60, n: 20, bound: 0.6100, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 90, n: 30, bound: 0.6447, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 120, n: 30, bound: 0.7183, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 180, n: 30, bound: 0.8051, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 240, n: 30, bound: 0.8413, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 300, n: 30, bound: 0.8774, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 360, n: 30, bound: 0.9208, basis: "measured" },
  { cls: "MR2-MAX", durationMinutes: 480, n: 30, bound: 1.0000, basis: "measured" },

  // MR2 — n=16 at 5/10/15/30/45/60, below MIN_SERIES_FOR_ENVELOPE (20): an
  // extrapolation into the tail rather than an observation of it.
  { cls: "MR2", durationMinutes: 5, n: 16, bound: 0.1336, basis: "insufficient-n" }, // insufficient-n: n=16 < 20
  { cls: "MR2", durationMinutes: 10, n: 16, bound: 0.2315, basis: "insufficient-n" }, // insufficient-n: n=16 < 20
  { cls: "MR2", durationMinutes: 15, n: 16, bound: 0.2919, basis: "insufficient-n" }, // insufficient-n: n=16 < 20
  { cls: "MR2", durationMinutes: 30, n: 16, bound: 0.4531, basis: "insufficient-n" }, // insufficient-n: n=16 < 20
  { cls: "MR2", durationMinutes: 45, n: 16, bound: 0.5482, basis: "insufficient-n" }, // insufficient-n: n=16 < 20
  { cls: "MR2", durationMinutes: 60, n: 16, bound: 0.6106, basis: "insufficient-n" }, // insufficient-n: n=16 < 20
  { cls: "MR2", durationMinutes: 90, n: 28, bound: 0.6442, basis: "measured" },
  { cls: "MR2", durationMinutes: 120, n: 28, bound: 0.7179, basis: "measured" },
  { cls: "MR2", durationMinutes: 180, n: 28, bound: 0.8056, basis: "measured" },
  { cls: "MR2", durationMinutes: 240, n: 28, bound: 0.8423, basis: "measured" },
  { cls: "MR2", durationMinutes: 300, n: 28, bound: 0.8765, basis: "measured" },
  { cls: "MR2", durationMinutes: 360, n: 28, bound: 0.9206, basis: "measured" },
  { cls: "MR2", durationMinutes: 480, n: 28, bound: 1.0000, basis: "measured" },

  // ST — absent at 360 only.
  { cls: "ST", durationMinutes: 5, n: 36, bound: 0.1969, basis: "measured" },
  { cls: "ST", durationMinutes: 10, n: 36, bound: 0.3184, basis: "measured" },
  { cls: "ST", durationMinutes: 15, n: 36, bound: 0.3961, basis: "measured" },
  { cls: "ST", durationMinutes: 30, n: 36, bound: 0.5093, basis: "measured" },
  { cls: "ST", durationMinutes: 45, n: 36, bound: 0.5896, basis: "measured" },
  { cls: "ST", durationMinutes: 60, n: 36, bound: 0.6447, basis: "measured" },
  { cls: "ST", durationMinutes: 90, n: 44, bound: 0.7124, basis: "measured" },
  { cls: "ST", durationMinutes: 120, n: 44, bound: 0.7655, basis: "measured" },
  { cls: "ST", durationMinutes: 180, n: 44, bound: 0.8288, basis: "measured" },
  { cls: "ST", durationMinutes: 240, n: 44, bound: 0.8731, basis: "measured" },
  { cls: "ST", durationMinutes: 300, n: 44, bound: 0.9069, basis: "measured" },
  { cls: "ST", durationMinutes: 480, n: 44, bound: 1.0000, basis: "measured" },

  // T12V — n=12 at 5/10/15/30/45/60, below MIN_SERIES_FOR_ENVELOPE (20).
  // Absent at 360.
  { cls: "T12V", durationMinutes: 5, n: 12, bound: 0.1811, basis: "insufficient-n" }, // insufficient-n: n=12 < 20
  { cls: "T12V", durationMinutes: 10, n: 12, bound: 0.2770, basis: "insufficient-n" }, // insufficient-n: n=12 < 20
  { cls: "T12V", durationMinutes: 15, n: 12, bound: 0.3452, basis: "insufficient-n" }, // insufficient-n: n=12 < 20
  { cls: "T12V", durationMinutes: 30, n: 12, bound: 0.4491, basis: "insufficient-n" }, // insufficient-n: n=12 < 20
  { cls: "T12V", durationMinutes: 45, n: 12, bound: 0.5128, basis: "insufficient-n" }, // insufficient-n: n=12 < 20
  { cls: "T12V", durationMinutes: 60, n: 12, bound: 0.5696, basis: "insufficient-n" }, // insufficient-n: n=12 < 20
  { cls: "T12V", durationMinutes: 90, n: 21, bound: 0.7138, basis: "measured" },
  { cls: "T12V", durationMinutes: 120, n: 21, bound: 0.7690, basis: "measured" },
  { cls: "T12V", durationMinutes: 180, n: 21, bound: 0.8284, basis: "measured" },
  { cls: "T12V", durationMinutes: 240, n: 21, bound: 0.8734, basis: "measured" },
  { cls: "T12V", durationMinutes: 300, n: 21, bound: 0.9082, basis: "measured" },
  { cls: "T12V", durationMinutes: 480, n: 21, bound: 1.0000, basis: "measured" },
];

/**
 * The 5 grid cells with no row in the capture at all — absence, not zero,
 * and never interpolated across. A consumer resolving one of these falls
 * back to the aggregate conservative curve (P26's `resolveClassEnvelopeKt`,
 * `kt-class-envelope-resolve.ts` — Sprint 3, not this sprint).
 */
export const ABSENT_CELLS: ReadonlyArray<readonly [ConstructionClass, number]> = [
  ["OPzV", 10],
  ["OPzV", 45],
  ["OPzV", 90],
  ["ST", 360],
  ["T12V", 360],
];
