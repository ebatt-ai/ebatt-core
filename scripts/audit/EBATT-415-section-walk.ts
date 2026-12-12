/**
 * EBATT-415 Sprint 3 — reference IEEE Std 485-2020 §6.4.2 section walk.
 *
 * Usage: `npm run audit:section-walk`. Offline — no network, no D1, no
 * arguments, no file reads.
 *
 * WHAT THIS IS NOT: it rules nothing and ratifies nothing. No figure it prints
 * is adjudicated until Sprint 5 rules (f.iv)/(f.v). ADR-015 may cite it only
 * through `docs/architecture-status/EBATT-415-section-walk.md`, which Sprint 4
 * writes — never from this file directly.
 *
 * INDEPENDENCE: `kt-factors.ts`, `kt-floor-lead-acid.ts` and `utils-math.ts`
 * all `import "server-only"`, which throws outside a react-server condition,
 * and a plain `tsx` script has no `vi.mock` hook. So this file TRANSCRIBES the
 * values it needs as literals and RE-IMPLEMENTS the lookup. That is what makes
 * it an independent derivation rather than a wrapper around the code under
 * adjudication: divergence from the shipped table becomes a Sprint-4 test
 * failure instead of an invisible import. SCOPE — only `vrla` is transcribed,
 * because all six EBATT-414 rows are vrla (`ieee485-duty-cycle-shapes.ts:46`);
 * nothing here pins vla, nicad or lithium.
 *
 * TWO Kt MODES, and the per-step `ktSource`, exist because ruling (f.v) —
 * whether the EBATT-419 sub-hour floor participates in the walk — is UNRULED at
 * this commit. The whole walk runs twice so Sprint 5 rules against two complete
 * F values rather than one decorated field.
 *
 * SUPERSEDED, BY DESIGN (EBATT-448 / P27): this file is a FROZEN EBATT-415/
 * EBATT-414 derivation record, not a live mirror of the engine. `VRLA_KT_TABLE`
 * and `VRLA_SUB_HOUR_FLOOR` below reproduce the PRE-EBATT-448 resolution (band
 * `[5,60)`), and `CONTROLS.C1`/`CONTROLS.C2` (575 / 954 Ah) are the pre-flip
 * figures BY DESIGN — see each annotation below for why. This file is not
 * wired into CI (`e2e-runtime-acceptance.yml` does not invoke it) and no
 * vitest test pins it against the live engine: `src/__tests__/scripts/
 * ieee485-section-walk.test.ts` pins ONLY this file's own self-contained
 * arithmetic (`:34,:36` import nothing from `src/lib/calculations/server/`).
 * EBATT-448 widened the engine's live `vrla` band to `[5,480]`, under which
 * the current engine yields C2 = 1002 Ah and D1 = 576 Ah
 * (`src/__tests__/calculations/ieee485-duty-cycle-shapes.test.ts`) — current
 * truth is `resolveKtAt` in `src/lib/calculations/server/engine-ieee485.ts`,
 * never this file.
 */

export type KtMode = "table" | "floored";

/**
 * `CAPACITY_RATING_FACTORS.vrla`, verbatim from `kt-factors.ts:12-22`. Still a
 * verbatim copy of the SHIPPED TABLE — that part never changed. What changed
 * (EBATT-448) is that the engine's resolved `Kt` for `vrla` no longer equals
 * this table over `[5,480]`; it is capped by the per-class envelope there. See
 * the file-header supersession note.
 */
export const VRLA_KT_TABLE: Record<number, number> = {
  1: 0.287,
  5: 0.439,
  10: 0.536,
  15: 0.596,
  30: 0.711,
  60: 0.822,
  120: 0.908,
  180: 0.95,
  240: 0.974,
  300: 0.988,
  480: 1.0,
};

/** `SUB_HOUR_CAPACITY_FRACTION_FLOOR.vrla`, verbatim from
 * `kt-floor-lead-acid.ts:92-98`. `applySubHourFloor`, which reads this table
 * live, is retired from the engine's live path in EBATT-448 Sprint 3 (this
 * script is unaffected — it re-implements the lookup, per the file header). */
export const VRLA_SUB_HOUR_FLOOR: Record<number, number> = {
  5: 0.1336,
  10: 0.1698,
  15: 0.1698,
  30: 0.2955,
  45: 0.4879,
};

export const SUB_HOUR_BOUNDARY_MINUTES = 60; // kt-floor-lead-acid.ts:79
export const SYSTEM_VOLTAGE = 48;
export const AGING_FACTOR = 1.25;
export const DESIGN_MARGIN = 1.15;
/** `getTemperatureFactor(25)` is exactly 1.0 (`engine-ieee485.ts:67-73`). */
export const TEMPERATURE_FACTOR = 1.0;

/**
 * `interpolateFromTable` + `logarithmicInterpolate` (`utils-math.ts:13-24`,
 * `:30-56`) re-implemented: clamped at BOTH ends, logarithmic in between.
 * Linear is explicitly rejected by `ieee485-duty-cycle-shapes.test.ts:170-175`.
 */
export function interpolateLog(
  table: Record<number, number>,
  value: number,
): number {
  const keys = Object.keys(table)
    .map(Number)
    .sort((a, b) => a - b);
  if (value <= keys[0]) return table[keys[0]];
  const last = keys[keys.length - 1];
  if (value >= last) return table[last];
  const i = keys.findIndex((k) => k > value);
  const [x1, x2] = [keys[i - 1], keys[i]];
  const [y1, y2] = [table[x1], table[x2]];
  return y1 + (y2 - y1) * (Math.log(value / x1) / Math.log(x2 / x1));
}

/**
 * `applySubHourFloor` (`kt-floor-lead-acid.ts:114-135`) re-implemented: a CAP,
 * never a lift — the floor is used only when `flooredKt < tableKt`, and only
 * strictly below the 60-minute boundary. THIS REPRODUCES THE PRE-EBATT-448
 * RESOLUTION: the live engine's `resolveKtAt` (`engine-ieee485.ts`) now caps
 * `vrla` against the per-class envelope over the whole `[5,480]` band, not
 * just below 60 minutes, via `capNotLift` rather than this function. Current
 * truth is `resolveKtAt`, never this reproduction.
 */
export function resolveKt(
  minutes: number,
  mode: KtMode,
): { kt: number; source: "table" | "floor" } {
  const tableKt = interpolateLog(VRLA_KT_TABLE, minutes);
  if (mode === "table" || minutes >= SUB_HOUR_BOUNDARY_MINUTES) {
    return { kt: tableKt, source: "table" };
  }
  const flooredKt = interpolateLog(VRLA_SUB_HOUR_FLOOR, minutes);
  return flooredKt < tableKt
    ? { kt: flooredKt, source: "floor" }
    : { kt: tableKt, source: "table" };
}

export interface WalkStep {
  section: number; // S
  period: number; // P
  tMinutes: number; // end(S) − start(P) — §6.4.2's `t`
  deltaAmps: number; // A_P − A_(P−1), SIGNED (§6.5 steps (c)/(f))
  kt: number;
  ktSource: "table" | "floor";
  termAh: number; // deltaAmps × (tMinutes / 60) / kt
}

export interface SectionResult {
  section: number;
  steps: WalkStep[];
  uncorrectedAh: number; // F_S = Σ terms
}

export interface WalkResult {
  ktMode: KtMode;
  sections: SectionResult[];
  governingSection: number; // argmax F_S — §6.4.2 equation (2)
  uncorrectedAh: number; // F = max F_S
  requiredCellCapacityAh: number;
}

/** One interval of constant load. */
export interface WalkPeriod {
  periodNumber: number;
  startTime: number;
  endTime: number;
  amps: number;
  deltaAmps: number;
}

export interface Row {
  name: string;
  steps: Array<[kw: number, start: number, end: number]>;
}

/**
 * EBATT-414's rows are consecutive non-overlapping steps, which yield exactly
 * one period per step (`ieee485-duty-cycle-shapes.test.ts:55-56`). Anything
 * else is out of scope, so THROW: a thrown precondition is a result, a wrong
 * period table is a confabulation.
 */
export function buildPeriods(steps: Row["steps"]): WalkPeriod[] {
  if (steps[0][1] !== 0) throw new Error("first step must start at t=0");
  let prevAmps = 0;
  return steps.map(([kw, startTime, endTime], i) => {
    if (i > 0 && startTime !== steps[i - 1][2]) {
      throw new Error(`step ${i + 1} is not contiguous with step ${i}`);
    }
    const amps = (kw * 1000) / SYSTEM_VOLTAGE; // engine-ieee485.ts:82-83
    const deltaAmps = amps - prevAmps;
    prevAmps = amps;
    return { periodNumber: i + 1, startTime, endTime, amps, deltaAmps };
  });
}

/**
 * F_S = Σ over P = 1..S of ΔA_P × (t / 60) / Kt(t), with t = end(S) − start(P);
 * F = max_S F_S (§6.4.2 equation (2)).
 *
 * - NEGATIVE ΔA enter the sum UNCHANGED. The engine's `else { … = 0 }`
 *   (`engine-ieee485.ts:174-176`) is the defect ruled at (f.ii); reproducing it
 *   here would make the artifact worthless. A negative F_S is legitimate.
 * - NO section is omitted. §6.4.2's omission rule is an optimisation that the
 *   maximum already subsumes, and a filtered table is unreadable as evidence.
 * - Ties on F_S resolve to the LOWEST S (strict `>` below). Stated, not
 *   folklore — no EBATT-414 row ties, so it is unexercised today.
 */
export function sectionWalk(periods: WalkPeriod[], mode: KtMode): WalkResult {
  const sections = periods.map((ps, s): SectionResult => {
    const steps = periods.slice(0, s + 1).map((p): WalkStep => {
      const tMinutes = ps.endTime - p.startTime;
      const { kt, source } = resolveKt(tMinutes, mode);
      return {
        section: s + 1,
        period: p.periodNumber,
        tMinutes,
        deltaAmps: p.deltaAmps,
        kt,
        ktSource: source,
        termAh: (p.deltaAmps * (tMinutes / 60)) / kt,
      };
    });
    return {
      section: s + 1,
      steps,
      uncorrectedAh: steps.reduce((a, x) => a + x.termAh, 0),
    };
  });
  const gov = sections.reduce((a, b) =>
    b.uncorrectedAh > a.uncorrectedAh ? b : a,
  );
  return {
    ktMode: mode,
    sections,
    governingSection: gov.section,
    uncorrectedAh: gov.uncorrectedAh,
    // engine-ieee485.ts:332-333 and :365.
    requiredCellCapacityAh: Math.ceil(
      gov.uncorrectedAh * TEMPERATURE_FACTOR * AGING_FACTOR * DESIGN_MARGIN,
    ),
  };
}

const row = (name: string, ...steps: Row["steps"]): Row => ({ name, steps });

/** The six EBATT-414 rows, in order (`ieee485-duty-cycle-shapes.test.ts`). */
export const EBATT414_ROWS: Row[] = [
  row("D1", [4.8, 0, 1], [2.4, 1, 480]),
  row("D2", [2.88, 0, 5], [0.96, 5, 60], [0.24, 60, 480]),
  row("D3", [9.6, 0, 30], [0.48, 30, 480]),
  row("C1", [2.4, 0, 480]),
  row("C2", [0.48, 0, 60], [2.4, 60, 120], [4.8, 120, 480]),
  row("L1", [2.4, 0, 1440]),
];

/**
 * Non-vacuity guard. These are EBATT-414's independently hand-derived pins
 * (`ieee485-duty-cycle-shapes.test.ts:149-150`, `:167-168`) — comparing against
 * ANOTHER item's figures is falsifiable rather than circular. Both rows are
 * mode-invariant: neither has a step below the 60-minute floor boundary.
 *
 * PRE-EBATT-448 FIGURES, BY DESIGN — do not "fix" to match the live engine.
 * This script's own arithmetic reproduces the pre-flip `[5,60)` resolution
 * (see the file header and `resolveKt`'s docblock), and
 * `src/__tests__/scripts/ieee485-section-walk.test.ts:78` (C1) and `:87` (C2)
 * pin these exact values against THIS file, never against the engine. The current engine
 * yields C2 = 1002 Ah under EBATT-448's widened `[5,480]` band; C1 is
 * unaffected (keyed at 480, where `capNotLift` never fires).
 */
const CONTROLS: Record<string, { f: number; ah: number }> = {
  C1: { f: 400.0, ah: 575 },
  C2: { f: 663.177675, ah: 954 },
};

const f6 = (n: number): string => n.toFixed(6);

function printWalk(name: string, w: WalkResult): void {
  console.log(`\n=== ${name}  ktMode="${w.ktMode}" ===`);
  for (const s of w.sections) {
    console.log(`  S=${s.section}  F_S = ${f6(s.uncorrectedAh)} Ah`);
    for (const t of s.steps) {
      console.log(
        `    P=${t.period} t=${t.tMinutes}min dA=${f6(t.deltaAmps)}A ` +
          `Kt=${t.kt.toFixed(7)}(${t.ktSource}) term=${f6(t.termAh)}Ah`,
      );
    }
  }
  console.log(
    `  F = ${f6(w.uncorrectedAh)} Ah  governing S=${w.governingSection}  ` +
      `requiredCellCapacityAh = ${w.requiredCellCapacityAh}`,
  );
}

export function main(): void {
  // Precondition A — a truncated transcription must not pass silently.
  if (Object.keys(VRLA_KT_TABLE).length !== 11) throw new Error("Kt truncated");
  if (Object.keys(VRLA_SUB_HOUR_FLOOR).length !== 5) {
    throw new Error("sub-hour floor truncated");
  }
  let ok = true;
  for (const r of EBATT414_ROWS) {
    const periods = buildPeriods(r.steps);
    for (const mode of ["table", "floored"] as KtMode[]) {
      const w = sectionWalk(periods, mode);
      printWalk(r.name, w);
      const c = CONTROLS[r.name]; // Precondition B
      if (!c) continue;
      if (
        Math.abs(w.uncorrectedAh - c.f) > 1e-6 ||
        w.requiredCellCapacityAh !== c.ah
      ) {
        ok = false;
        console.error(
          `CONTROL FAILED ${r.name}/${mode}: got F=${f6(w.uncorrectedAh)} / ` +
            `${w.requiredCellCapacityAh} Ah, expected ${f6(c.f)} / ${c.ah}`,
        );
      }
    }
  }
  if (!ok) process.exit(1);
  console.log(
    "\nControls reproduced. NOTHING HERE IS RATIFIED — Sprint 5 rules.",
  );
}

// Guarded so Sprint 4's test may import this module with no CLI side-effect.
if (process.argv[1]?.includes("EBATT-415-section-walk")) main();
