/**
 * EBATT-454 §8.A runtime acceptance (Sprint 6 of 6 — FINAL) — proves
 * class-conditionality moves a CUSTOMER-VISIBLE number at a real Workers
 * preview, not only under vitest mocks. All six legs RA-0…RA-5 live here; CI
 * wiring is in .github/workflows/e2e-runtime-acceptance.yml.
 *
 * PROVES: selecting catalogue battery `ST-454-PROBE` (id 4540001, seeded by
 * scripts/seed-ebatt-454-class-e2e.ts) on a 30-min duty cycle returns 15 Ah
 * where selecting nothing returns 26 Ah — the SAME baseline the shipped
 * verify-ebatt-452-class-wiring-inertness-runtime.ts pins. RA-1 is compared
 * against RA-3's OBSERVED capacity, never the literal 26. RA-4 proves the
 * DP-37 degrade ruling: an uncatalogued model (id 4540002) returns 200, not
 * 500, sizes on the aggregate envelope, and discloses the coverage gap. RA-5
 * is the named stop signal — the unchanged 480-min no-model pin.
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data`. `Kt`/`ktFloorApplied` live on the
 * SOLE PERIOD; `constructionClassBasis` lives on `result` (types.ts:167), not
 * the period. `status === 200` always, never a lax 2xx. Kt uses
 * `near()`/`KT_TOLERANCE`, never `===`.
 *
 * RA-0 is an HTTP non-vacuity check (`constructionClassBasis === "inferred"`),
 * not the spec's literal D1 `model_name` read — both battery-reading routes
 * require an authenticated session/API key with no anon fallback. This proves
 * the seed row is visible through the SAME route/binding/tenant the scoring
 * legs use. See docs/plans/EBATT-454-sprint5-implementation-plan.md §3.
 *
 * EXACTLY six cookie-free POSTs, no retries (each mints its own anon id):
 *   1. batteryId 4540001, 30 min  -> RA-0 AND RA-1
 *   2. batteryId 4540001, 200 min -> RA-2
 *   3. no batteryId,      200 min -> RA-2's no-model comparator
 *   4. no batteryId,      30 min  -> RA-3, and RA-1's `!=` comparator
 *   5. batteryId 4540002, 30 min  -> RA-4 (uncatalogued model, degrade path)
 *   6. no batteryId,      480 min -> RA-5 (named stop signal)
 *
 * A red leg on a VALUE is never re-baselined: RA-1 landing on 26 Ah means
 * class-conditionality is not reaching the engine (Sprint 2/3 defect, not a
 * probe defect); RA-2/RA-3 moving off the shipped 452 values means a baseline
 * moved (spec §8: mis-scoped); RA-5 moving means the no-model path was
 * disturbed — STOP and escalate. Never edit an expected value to make this
 * green.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-ebatt-454-class-e2e.ts
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-454-class-conditionality-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-454-class-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const KT_TOLERANCE = 1e-7;

/** EBATT-454 RA-4. A SUBSTRING prefix of CLASS_DEGRADE_NOTE, not an import:
 *  the constant lives in kt-class-envelope-resolve.ts, which carries
 *  `import "server-only"`, and no scripts/ probe imports from
 *  src/lib/calculations/server/. This mirrors verify-ebatt-453:38's
 *  FLOOR_NOTE_PREFIX exactly. The constant<->engine link is pinned in
 *  unit-land by ieee485-class-disclosure-surface-guard.test.ts case 8;
 *  this probe's job is to prove the note REACHES the edge. */
const CLASS_DEGRADE_NOTE_PREFIX =
  "Selected-model construction class not recognised:";

/** Load literal unchanged from verify-ebatt-452:58-79. `batteryId` is spread
 *  CONDITIONALLY (absent, not `undefined`) so the no-model body stays
 *  byte-identical to the shipped 452 baseline body. */
function makeBody(durationMinutes: number, batteryId?: number) {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 500 / 48,
        startTime: 0,
        endTime: durationMinutes,
        duration: durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `Continuous ${durationMinutes} min load`,
      },
    ],
    batteryType: "vrla",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
    ...(batteryId !== undefined ? { batteryId } : {}),
  };
}

interface ProbeResult {
  status: number;
  body: unknown;
}

async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    { label: `§8.A EBATT-454 class conditionality POST ${label}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `data`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ?? {}) as Record<string, unknown>;
}

type Period = { duration?: unknown; Kt?: unknown; ktFloorApplied?: unknown };
function periodsOf(result: Record<string, unknown>): Period[] {
  return Array.isArray(result.periods) ? (result.periods as Period[]) : [];
}

function selectSolePeriod(result: Record<string, unknown>, durationMinutes: number): Period | null {
  const periods = periodsOf(result);
  if (periods.length !== 1) return null;
  if (periods[0].duration !== durationMinutes) return null;
  return periods[0];
}

function ktOf(period: Period | null): number | null {
  return typeof period?.Kt === "number" ? period.Kt : null;
}
function near(actual: number | null, expected: number): boolean {
  return actual !== null && Math.abs(actual - expected) < KT_TOLERANCE;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}
function periodDump(result: Record<string, unknown>): string {
  return `periods=${JSON.stringify(periodsOf(result)).slice(0, 400)}`;
}

function notesOf(result: Record<string, unknown>): string[] {
  return Array.isArray(result.complianceNotes) ? (result.complianceNotes as string[]) : [];
}
function notesDump(result: Record<string, unknown>): string {
  return `complianceNotes=${JSON.stringify(notesOf(result)).slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-454 class conditionality moves a customer-visible number, against ${BASE_URL}`);

  const r1 = await post(makeBody(30, FIXTURE.stProbe.id), "RA-0/RA-1 ST-454-PROBE 30 min");
  const result1 = resultOf(r1);
  const period1 = selectSolePeriod(result1, 30);
  check("RA-0a status === 200", r1.status === 200, slice(r1));
  check(
    "RA-0b constructionClassBasis === \"inferred\" (else: seed absent/invisible to tenant \"ebatt\")",
    result1.constructionClassBasis === "inferred",
    `got ${JSON.stringify(result1.constructionClassBasis)}; ${slice(r1)}`,
  );
  check("RA-1a exactly one period, duration 30", period1 !== null, periodDump(result1));
  check("RA-1b Kt ~= 0.5093", near(ktOf(period1), 0.5093), `got ${JSON.stringify(ktOf(period1))}; ${periodDump(result1)}`);
  check("RA-1c requiredCellCapacity === 15", result1.requiredCellCapacity === 15, `got ${JSON.stringify(result1.requiredCellCapacity)}; ${slice(r1)}`);
  check("RA-1d ktFloorApplied === true", period1?.ktFloorApplied === true, `got ${JSON.stringify(period1?.ktFloorApplied)}; ${periodDump(result1)}`);

  const r2 = await post(makeBody(200, FIXTURE.stProbe.id), "RA-2 ST-454-PROBE 200 min");
  const result2 = resultOf(r2);
  const period2 = selectSolePeriod(result2, 200);
  const r3 = await post(makeBody(200), "RA-2 comparator no-model 200 min");
  const result3 = resultOf(r3);
  check("RA-2a exactly one period, duration 200", period2 !== null, periodDump(result2));
  check("RA-2b Kt ~= 0.8141413", near(ktOf(period2), 0.8141413), `got ${JSON.stringify(ktOf(period2))}; ${periodDump(result2)}`);
  check("RA-2c requiredCellCapacity === 62", result2.requiredCellCapacity === 62, `got ${JSON.stringify(result2.requiredCellCapacity)}; ${slice(r2)}`);
  check(
    "RA-2d requiredCellCapacity identical to the no-model 200 min response",
    r3.status === 200 && result2.requiredCellCapacity === result3.requiredCellCapacity,
    `model=${JSON.stringify(result2.requiredCellCapacity)} no-model=${JSON.stringify(result3.requiredCellCapacity)}; ${slice(r3)}`,
  );

  const r4 = await post(makeBody(30), "RA-3 no-model 30 min");
  const result4 = resultOf(r4);
  const period4 = selectSolePeriod(result4, 30);
  check("RA-3a status === 200", r4.status === 200, slice(r4));
  check("RA-3b exactly one period, duration 30", period4 !== null, periodDump(result4));
  check("RA-3c Kt ~= 0.2955", near(ktOf(period4), 0.2955), `got ${JSON.stringify(ktOf(period4))}; ${periodDump(result4)}`);
  check("RA-3d requiredCellCapacity === 26", result4.requiredCellCapacity === 26, `got ${JSON.stringify(result4.requiredCellCapacity)}; ${slice(r4)}`);
  check("RA-3e ktFloorApplied === true", period4?.ktFloorApplied === true, `got ${JSON.stringify(period4?.ktFloorApplied)}; ${periodDump(result4)}`);
  check(
    "RA-1e requiredCellCapacity (class-conditional) !== RA-3's OBSERVED requiredCellCapacity (unchanged baseline)",
    result4.requiredCellCapacity !== undefined && result1.requiredCellCapacity !== result4.requiredCellCapacity,
    `RA-1=${JSON.stringify(result1.requiredCellCapacity)} RA-3=${JSON.stringify(result4.requiredCellCapacity)}`,
  );

  // RA-4: an uncatalogued model (DP-37 — matches none of inferConstructionClass's
  // five rules) must still return 200, size on the aggregate envelope, and
  // disclose the coverage gap. Asserting basis === "degraded-no-match" doubles
  // as the fixture non-vacuity check: a missing seed row resolves basis
  // "no-model" instead, a different value, so this leg cannot pass vacuously.
  const r5 = await post(makeBody(30, FIXTURE.uncatalogued.id), "RA-4 uncatalogued model 30 min");
  const result5 = resultOf(r5);
  const period5 = selectSolePeriod(result5, 30);
  check("RA-4a status === 200 (DP-37 degrade, not a 500)", r5.status === 200, slice(r5));
  check(
    "RA-4b constructionClassBasis === \"degraded-no-match\" (also the fixture 4540002 non-vacuity check)",
    result5.constructionClassBasis === "degraded-no-match",
    `got ${JSON.stringify(result5.constructionClassBasis)}; ${slice(r5)}`,
  );
  check("RA-4c exactly one period, duration 30", period5 !== null, periodDump(result5));
  check("RA-4d Kt ~= 0.2955", near(ktOf(period5), 0.2955), `got ${JSON.stringify(ktOf(period5))}; ${periodDump(result5)}`);
  check("RA-4e requiredCellCapacity === 26", result5.requiredCellCapacity === 26, `got ${JSON.stringify(result5.requiredCellCapacity)}; ${slice(r5)}`);
  check(
    "RA-4f complianceNotes contains a note starting with CLASS_DEGRADE_NOTE_PREFIX",
    notesOf(result5).some((n) => n.startsWith(CLASS_DEGRADE_NOTE_PREFIX)),
    notesDump(result5),
  );

  // RA-5: the named stop signal. 480 min, no batteryId, is the unchanged
  // no-model production pin (verify-ebatt-448:116-117, verify-ebatt-447:97-98).
  // A miss here means the wiring is MIS-SCOPED — escalate, do not adjust.
  const r6 = await post(makeBody(480), "RA-5 no-model 480 min (stop signal)");
  const result6 = resultOf(r6);
  const period6 = selectSolePeriod(result6, 480);
  check("RA-5a status === 200", r6.status === 200, slice(r6));
  check("RA-5b exactly one period, duration 480", period6 !== null, periodDump(result6));
  check(
    "RA-5c requiredCellCapacity === 120 (STOP SIGNAL — a miss means the wiring is MIS-SCOPED, escalate, do not adjust)",
    result6.requiredCellCapacity === 120,
    `got ${JSON.stringify(result6.requiredCellCapacity)}; ${slice(r6)}`,
  );
  check("RA-5d Kt ~= 1.0", near(ktOf(period6), 1.0), `got ${JSON.stringify(ktOf(period6))}; ${periodDump(result6)}`);

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-454 class conditionality assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status. Catch it so the
// failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
