/**
 * EBATT-437 — shared fixtures and Kt resolvers for the §6.4.2 section-walk unit
 * pins. Extracted from `ieee485-section-walk-engine.test.ts` in Sprint 2 under
 * that sprint's planned fallback F3, because the combined file crossed the
 * 300-line cap in `.claude/rules/quality-gates.md`. Nothing here is new
 * behaviour: the resolvers and the C1/C2/L1 fixtures are Sprint 1's, moved
 * verbatim.
 *
 * Not a test file (no `.test.ts` suffix) and imported by the section-walk suite
 * only. It relies on that suite's `vi.mock("server-only")`, which is hoisted
 * across the whole module graph.
 */
import { isLongEndClamped } from "@/lib/calculations/server/tables/kt-long-end-clamp";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import { interpolateFromTable } from "@/lib/calculations/server/utils-math";
import {
  resolveClassEnvelopeKt,
  ENVELOPE_BAND_MAX_MINUTES,
} from "@/lib/calculations/server/tables/kt-class-envelope-resolve";
import type { ResolveKt } from "@/lib/calculations/server/ieee485-section-walk";
import type { DutyCyclePeriod } from "@/lib/calculations/shared/types";

/**
 * `resolveKtAt` (engine-ieee485.ts) reassembled from exported parts — the real
 * resolver is module-private. EBATT-448: recomposed onto the envelope, because
 * the engine no longer reaches `applySubHourFloor` inside the widened [5,480]
 * band. Still pinned against the engine's own `getKtFactor` by the suite's
 * anti-drift case, which is what makes this replica falsifiable rather than
 * decorative.
 */
export const resolveVrlaKt: ResolveKt = (tMinutes) => {
  const tableKt = interpolateFromTable(CAPACITY_RATING_FACTORS.vrla, tMinutes);
  const bound =
    tMinutes <= ENVELOPE_BAND_MAX_MINUTES
      ? resolveClassEnvelopeKt("unknown", tMinutes, { monotone: true }).kt
      : tableKt;
  return {
    ...(bound < tableKt
      ? { kt: bound, floored: true }
      : { kt: tableKt, floored: false }),
    longEndClamped: isLongEndClamped("vrla", tMinutes),
  };
};

/**
 * COUNTERFACTUAL ONLY — the Kt table with the EBATT-419 sub-hour floor removed.
 *
 * ADR-015 ruling (f.v) rules the FLOORED column binding; `resolveVrlaKt` above
 * is the only supported resolver and this is NOT a second mode. It exists solely
 * so the floor-keying demonstration can state what the walk would return if the
 * floor did not engage (record :84-90, "table" column). Nothing outside that one
 * case may use it.
 */
export const resolveVrlaKtTableOnly: ResolveKt = (tMinutes) => ({
  kt: interpolateFromTable(CAPACITY_RATING_FACTORS.vrla, tMinutes),
  floored: false,
  longEndClamped: isLongEndClamped("vrla", tMinutes),
});

/** Minimal `DutyCyclePeriod` fixture: the walk reads only these four fields. */
export const period = (
  periodNumber: number,
  startTime: number,
  endTime: number,
  loadChange: number,
): DutyCyclePeriod => ({
  periodNumber,
  startTime,
  endTime,
  duration: endTime - startTime,
  loadAtStart: 0,
  loadAtEnd: 0,
  loadChange,
  timeToEnd: 0,
  Kt: 0,
  cellSizeContribution: 0,
  cumulativeCellSize: 0,
  activeLoads: [],
  ktFloorApplied: false,
});

/** C1 — flat 2.4 kW / 480 min at 48 V → 50 A. Record :100-101. */
export const C1: DutyCyclePeriod[] = [period(1, 0, 480, 50)];

/** C2 — 0.48 → 2.4 → 4.8 kW at 48 V → ΔA 10 / 40 / 50. Record :103-107. */
export const C2: DutyCyclePeriod[] = [
  period(1, 0, 60, 10),
  period(2, 60, 120, 40),
  period(3, 120, 480, 50),
];

/** L1 — 2.4 kW / 1440 min → 50 A, exercising the high clamp. Record :109-110. */
export const L1: DutyCyclePeriod[] = [period(1, 0, 1440, 50)];

/**
 * D1 — 4.8 kW/1 min → 2.4 kW/479 min at 48 V → ΔA 100 / −50. Record :54-64.
 * Steps transcribed from ieee485-duty-cycle-shapes.test.ts:108 (EBATT-414 owns
 * them); that file is NOT imported here and must not be edited by this sprint.
 */
export const D1: DutyCyclePeriod[] = [
  period(1, 0, 1, 100),
  period(2, 1, 480, -50),
];

/** D2 — 2.88 → 0.96 → 0.24 kW at 48 V → ΔA 60 / −40 / −15. Record :67-79. */
export const D2: DutyCyclePeriod[] = [
  period(1, 0, 5, 60),
  period(2, 5, 60, -40),
  period(3, 60, 480, -15),
];

/** D3 — 9.6 kW/30 min → 0.48 kW/450 min at 48 V → ΔA 200 / −190. Record :81-92. */
export const D3: DutyCyclePeriod[] = [
  period(1, 0, 30, 200),
  period(2, 30, 480, -190),
];
