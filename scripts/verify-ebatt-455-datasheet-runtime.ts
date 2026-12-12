/**
 * EBATT-455 §8.A runtime acceptance (Sprint 6 of 6, final) — all seven legs
 * RA-0 through RA-6. RA-6 is not EBATT-455's: it is EBATT-484 §8.A leg RA-5,
 * renumbered because RA-5 was already taken here (see the RA-6 block below).
 * CI executes this script on every run as an `npx tsx`
 * step in the `ebatt-269-runtime` job in
 * `.github/workflows/e2e-runtime-acceptance.yml`; the
 * `verify:runtime:ieee485-datasheet-path` npm alias is the
 * local-development entry point.
 * See `docs/plans/EBATT-455-sprint6-implementation-plan.md`.
 *
 * PROVES: selecting catalogue battery `EBATT455-DATASHEET-MEASURED`
 * (id 4550001, seeded by `scripts/seed-ebatt-455-datasheet-e2e.ts`) on a
 * 120-minute duty cycle sizes on THIS product's own measured discharge curve
 * (Kt 0.85) instead of the aggregate class envelope (Kt 0.6857); that a
 * non-measured series (`EBATT455-DATASHEET-SYNTHETIC`, id 4550002) is
 * refused by Gate 3 and falls back silently to the SAME envelope-governed
 * result as no `batteryId` at all (RA-1/RA-2); that outside the measured span
 * `[120,480]` the envelope governs, never the clamped datasheet value
 * (RA-3); and that the 480-minute production pin stays at 120 Ah with
 * and without a model (RA-5).
 *
 * ⚠ DIRECTION: the datasheet Kt (0.85) is HIGHER than the envelope Kt
 * (0.6857), and Kt is a DIVISOR (`ieee485-section-walk.ts:90`), so supplying
 * the measured fixture makes `requiredCellCapacity` go DOWN, not up. This is
 * spec-intended (SPEC §1.2) and already shipped in Sprint 3. RA-1e names
 * this explicitly so a future reader cannot misread the direction — do not
 * "fix" the engine if this leg fails; stop and escalate instead.
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data`. `status === 200` always, never a
 * lax 2xx. `EXPECTED_BASELINE_AH`/`EXPECTED_DATASHEET_AH` are HAND-DERIVED
 * literals (arithmetic below) — never read back from a first probe run.
 *
 * RA-0 reads local D1 DIRECTLY (`npx wrangler d1 execute --json --command`,
 * precedent `scripts/verify-calcom-webhook-runtime.ts:103-109`): every
 * `src/app/api/v1/batteries/*` route requires an authenticated session with
 * no anon fallback, so no HTTP route can show the 480-minute anchor row.
 * RA-0 must fail LOUDLY (an uncaught throw propagates to `main().catch`
 * below and exits 1) — never silently skipped — because CI's local D1 has
 * zero `batteries` rows by default, and without this leg RA-1/RA-2 would
 * both pass vacuously against an empty catalogue.
 *
 * SEVEN cookie-free POSTs plus one D1 read pair, no retries (each POST mints
 * its own anon id).
 *
 * A red leg is NEVER re-baselined. A wrong-direction RA-1e or a moved
 * baseline fixture is a real signal — escalate, do not adjust the engine,
 * the seed, or an expected value to make this green.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-ebatt-455-datasheet-e2e.ts
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-datasheet-path
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { execFileSync } from "node:child_process";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-455-datasheet-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_URL = `${BASE_URL}/api/v1/calculate/ieee485`;
const D1_NAME = "DB"; // the binding, not database_name (EBATT-344)
const WRANGLER_CONFIG = "wrangler.jsonc";
const PROBE_DURATION_MINUTES = 120; // exact grid point on all 3 tables — no interpolation (plan §2.2)
const END_VOLTAGE_VPC = 1.85; // DEFAULT_EODV_VPC.vrla — matches the seeded rows without an explicit override

// Server-only trap (plan §2.5): DATASHEET_KT_NOTE / SUB_HOUR_FLOOR_NOTE live
// behind `import "server-only"` (kt-datasheet-resolve.ts:42,
// kt-floor-lead-acid.ts:59), so a tsx probe cannot import them. In-file
// prefix literals instead, per verify-ebatt-453-sub60-disclosure-runtime.ts:38.
const DATASHEET_NOTE_PREFIX = "Cell-specific datasheet factor applied:";
const FLOOR_NOTE_PREFIX = "Conservative envelope bound applied:";

// EBATT-484 Sprint 5 — spec §8.A leg RA-5, shipping as probe legs RA-6a/RA-6b:
// this file already ships RA-0…RA-5 for EBATT-455's own spec, and two
// different assertions under one leg id make the probe's output ambiguous.
// Same call as verify-ebatt-464's RA-7 legs (EBATT-484 Sprint 4, 7127702d).
const DATASHEET_NOTE_CHEMISTRY_PHRASE = "for VRLA and VLA duty cycle periods";
const DATASHEET_NOTE_RETIRED_SENTENCE = "Provisional pending ADR-016.";

const LOAD_POWER_KW = 5;
const SYSTEM_VOLTAGE = 48;
const DESIGN_MARGIN = 1.15;

/**
 * Hand-derivation (plan §3.2/§2.3, done before writing any leg below — never
 * read back from a probe run):
 *
 *   loadCurrentA(powerKw) = (powerKw * 1000) / SYSTEM_VOLTAGE
 *   uncorrectedAh(kt) = (loadCurrentA * (durationMinutes / 60)) / kt
 *                       (ieee485-section-walk.ts:90) — a single period, so
 *                       this IS uncorrectedCellSize, no section summation.
 *   correction = temperatureFactor(1.0 @ 25°C — getTemperatureFactor returns
 *                1.0 whenever temperature >= REFERENCE_TEMP=25,
 *                engine-ieee485.ts:239-245) *
 *                agingFactor(1.25, BATTERY_SPECS.vrla, battery-specs.ts:24) *
 *                designMargin(1.15) = 1.4375     (engine-ieee485.ts:705-716)
 *   requiredCellCapacity = Math.ceil(uncorrectedAh(kt) * correction)
 *                          (engine-ieee485.ts:792)
 *
 *   RA-1/RA-2 (5 kW, 120 min — loadCurrentA = 104.1666... A):
 *
 *   baseline (no batteryId): envelope Kt = 0.6857 @ 120 min — exact grid
 *   cell, AGGREGATE_CONSERVATIVE_CURVE[120], monotone repair is a no-op here
 *   (kt-class-envelope.ts):
 *     uncorrectedAh = 104.1666... * 2 / 0.6857 = 303.825774...
 *     requiredCellCapacity = ceil(303.825774... * 1.4375)
 *                          = ceil(436.749550...) = 437
 *
 *   datasheet (measured fixture): Kt = 0.85 @ 120 min — fraction =
 *   42.5 * 120 / 60 / 100 (kt-datasheet-derive.ts:174,183; reference =
 *   12.5 * 480/60 = 100):
 *     uncorrectedAh = 104.1666... * 2 / 0.85 = 245.098039...
 *     requiredCellCapacity = ceil(245.098039... * 1.4375)
 *                          = ceil(352.328431...) = 353
 *
 *   Sanity (plan §2.3 direction — DOWN, since Kt is a divisor):
 *     352.328431... / 436.749550... = 0.806706... = 0.6857 / 0.85
 *
 *   RA-3 (5 kW, 60 min — loadCurrentA = 104.1666... A, plan §2.1/§2.3): 60 is
 *   below the fixture's measured span [120,480] and an exact grid point on
 *   both the datasheet table and the envelope curve, so the envelope Kt
 *   (0.4879, kt-class-envelope-resolve.ts:103-117) governs identically for
 *   the measured fixture and the no-model baseline:
 *     uncorrectedAh = 104.1666... * 1 / 0.4879 = 213.5000342...
 *     requiredCellCapacity = ceil(213.5000342... * 1.4375)
 *                          = ceil(306.9063...) = 307
 *
 *   RA-5 (0.5 kW, 480 min — loadCurrentA = 10.4166667 A, plan §2.3): the
 *   datasheet fraction at the 480-minute anchor is exactly 1.0, so
 *   capNotLift(1.0, 1.0) ties to the table (`floored: false`,
 *   engine-ieee485.ts:212-216) — identical for the measured fixture and the
 *   no-model baseline:
 *     uncorrectedAh = 10.4166667 * 8 / 1.0 = 83.3333333...
 *     requiredCellCapacity = ceil(83.3333333... * 1.4375)
 *                          = ceil(119.7916667...) = 120
 */
const EXPECTED_BASELINE_AH = 437;
const EXPECTED_DATASHEET_AH = 353;
const RA3_DURATION_MINUTES = 60;
const EXPECTED_RA3_AH = 307;
const RA5_DURATION_MINUTES = 480;
const RA5_POWER_KW = 0.5;
const EXPECTED_RA5_AH = 120;

/** Load literal follows the shipped idiom (verify-ebatt-454…:74-96). `batteryId` is
 *  spread CONDITIONALLY (absent, not `undefined`) so the no-model body is
 *  byte-identical to every other sibling probe's no-model body. `durationMinutes`
 *  and `powerKw` default to the RA-1/RA-2 values so the three original call
 *  sites (`post(undefined, ...)`, `post(FIXTURE.measured.id, ...)`,
 *  `post(FIXTURE.synthetic.id, ...)`) stay byte-identical (plan Phase 1). */
function makeBody(
  batteryId?: number,
  durationMinutes: number = PROBE_DURATION_MINUTES,
  powerKw: number = LOAD_POWER_KW,
): unknown {
  const current = (powerKw * 1000) / SYSTEM_VOLTAGE;
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: powerKw,
        current,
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
    designMargin: DESIGN_MARGIN,
    systemVoltage: SYSTEM_VOLTAGE,
    ...(batteryId !== undefined ? { batteryId } : {}),
  };
}

interface ProbeResult {
  status: number;
  body: unknown;
}

async function post(
  batteryId: number | undefined,
  label: string,
  durationMinutes: number = PROBE_DURATION_MINUTES,
  powerKw: number = LOAD_POWER_KW,
): Promise<ProbeResult> {
  const res = await probeFetch(
    CALC_URL,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(makeBody(batteryId, durationMinutes, powerKw)),
    },
    { label: `§8.A EBATT-455 datasheet-Kt POST ${label}` },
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

function notesOf(result: Record<string, unknown>): string[] {
  return Array.isArray(result.complianceNotes) ? (result.complianceNotes as string[]) : [];
}
function notesDump(result: Record<string, unknown>): string {
  return `complianceNotes=${JSON.stringify(notesOf(result)).slice(0, 400)}`;
}
function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

// --- RA-0: local D1 read (plan §2.7/§3.3). No try/catch here — a thrown
// error from execFileSync propagates to `main().catch` below, which prints a
// labelled failure and exits 1. That IS "fail loudly", not a suppressor.

function execWrangler(sql: string): string {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", sql],
    { encoding: "utf8" },
  );
}

/** Mirrors seed-ebatt-455-datasheet-e2e.ts:113-116 — handles both the array-wrapped and bare `{results}` shapes. */
function parseD1Rows<T>(jsonOutput: string): T[] {
  const parsed = JSON.parse(jsonOutput);
  return Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? []);
}

/** wrangler 4.x `--json` serialises SQL NULL as the STRING "null" (verify-calcom-webhook-runtime.ts:130-132). */
function denull(v: unknown): unknown {
  return v === "null" ? null : v;
}

interface BatteryRow {
  id: number;
  model_name: string;
  chemistry: string;
  tenant_id: string;
  deactivated_at: unknown;
}
interface RateRow {
  duration_minutes: number;
  amps: number;
}

function runRA0(): void {
  const batteryRows = parseD1Rows<BatteryRow>(
    execWrangler(
      `SELECT id, model_name, chemistry, tenant_id, deactivated_at FROM batteries WHERE id IN (${FIXTURE.measured.id}, ${FIXTURE.synthetic.id}) ORDER BY id;`,
    ),
  );
  const byId = new Map(batteryRows.map((r) => [r.id, r]));
  const measuredRow = byId.get(FIXTURE.measured.id);
  const syntheticRow = byId.get(FIXTURE.synthetic.id);
  check(
    "RA-0a both seeded batteries readable from local D1",
    batteryRows.length === 2 && !!measuredRow && !!syntheticRow,
    `got ${batteryRows.length} rows: ${JSON.stringify(batteryRows).slice(0, 400)}`,
  );
  for (const [label, row] of [
    ["measured", measuredRow],
    ["synthetic", syntheticRow],
  ] as const) {
    check(
      `RA-0b ${label} row: chemistry VRLA, tenant "ebatt", not deactivated`,
      !!row && row.chemistry === "VRLA" && row.tenant_id === FIXTURE.tenantId && denull(row.deactivated_at) === null,
      `got ${JSON.stringify(row)}`,
    );
  }

  const rateRows = parseD1Rows<RateRow>(
    execWrangler(
      `SELECT duration_minutes, amps FROM discharge_rates WHERE battery_id = ${FIXTURE.measured.id} AND end_voltage_vpc = ${END_VOLTAGE_VPC} ORDER BY duration_minutes;`,
    ),
  );
  const byDuration = new Map(rateRows.map((r) => [r.duration_minutes, r.amps]));
  check(
    "RA-0c the measured fixture's 480-minute anchor row is present",
    byDuration.has(480),
    `got durations ${JSON.stringify([...byDuration.keys()])}`,
  );
  check(
    "RA-0d all four FIXTURE.measured.rows durations/amps match D1",
    FIXTURE.measured.rows.every((r) => byDuration.get(r.durationMinutes) === r.amps),
    `expected ${JSON.stringify(FIXTURE.measured.rows)}, got ${JSON.stringify(rateRows)}`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-455 datasheet-Kt sizes on the product's own measured curve, against ${BASE_URL}`);

  runRA0();

  const rBaseline = await post(undefined, "baseline (no batteryId) 120 min");
  const resultBaseline = resultOf(rBaseline);
  const rMeasured = await post(FIXTURE.measured.id, "measured fixture 120 min");
  const resultMeasured = resultOf(rMeasured);
  const rSynthetic = await post(FIXTURE.synthetic.id, "synthetic fixture 120 min");
  const resultSynthetic = resultOf(rSynthetic);

  // RA-1: the datasheet governs (measured fixture).
  check("RA-1a status === 200", rMeasured.status === 200, slice(rMeasured));
  check(
    `RA-1b requiredCellCapacity === ${EXPECTED_DATASHEET_AH}`,
    resultMeasured.requiredCellCapacity === EXPECTED_DATASHEET_AH,
    `got ${JSON.stringify(resultMeasured.requiredCellCapacity)}; ${slice(rMeasured)}`,
  );
  check(
    "RA-1c complianceNotes contains a note starting with DATASHEET_NOTE_PREFIX",
    notesOf(resultMeasured).some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)),
    notesDump(resultMeasured),
  );
  check(
    "RA-1d complianceNotes contains NO note starting with FLOOR_NOTE_PREFIX",
    !notesOf(resultMeasured).some((n) => n.startsWith(FLOOR_NOTE_PREFIX)),
    notesDump(resultMeasured),
  );
  check(
    "RA-1e DIRECTION: measured requiredCellCapacity < baseline requiredCellCapacity (datasheet Kt 0.85 > envelope Kt 0.6857, Kt is a divisor — see file header)",
    typeof resultMeasured.requiredCellCapacity === "number" &&
      typeof resultBaseline.requiredCellCapacity === "number" &&
      resultMeasured.requiredCellCapacity < resultBaseline.requiredCellCapacity,
    `measured=${JSON.stringify(resultMeasured.requiredCellCapacity)} baseline=${JSON.stringify(resultBaseline.requiredCellCapacity)}`,
  );
  check(
    `RA-1f baseline requiredCellCapacity === ${EXPECTED_BASELINE_AH} (else RA-2 mismatches are a drifted baseline, not a wiring defect)`,
    resultBaseline.requiredCellCapacity === EXPECTED_BASELINE_AH,
    `got ${JSON.stringify(resultBaseline.requiredCellCapacity)}; ${slice(rBaseline)}`,
  );

  // RA-2: a non-measured series (synthetic fixture) refuses at Gate 3 and
  // falls back silently to the SAME envelope-governed result as no batteryId.
  check("RA-2a status === 200 (a refusal is never a 4xx — SPEC §4.5)", rSynthetic.status === 200, slice(rSynthetic));
  check(
    `RA-2b requiredCellCapacity === ${EXPECTED_BASELINE_AH}`,
    resultSynthetic.requiredCellCapacity === EXPECTED_BASELINE_AH,
    `got ${JSON.stringify(resultSynthetic.requiredCellCapacity)}; ${slice(rSynthetic)}`,
  );
  check(
    "RA-2c requiredCellCapacity identical to the SAME-RUN baseline response",
    resultSynthetic.requiredCellCapacity === resultBaseline.requiredCellCapacity,
    `synthetic=${JSON.stringify(resultSynthetic.requiredCellCapacity)} baseline=${JSON.stringify(resultBaseline.requiredCellCapacity)}`,
  );
  check(
    "RA-2d complianceNotes contains a note starting with FLOOR_NOTE_PREFIX",
    notesOf(resultSynthetic).some((n) => n.startsWith(FLOOR_NOTE_PREFIX)),
    notesDump(resultSynthetic),
  );
  check(
    "RA-2e complianceNotes contains NO note starting with DATASHEET_NOTE_PREFIX",
    !notesOf(resultSynthetic).some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)),
    notesDump(resultSynthetic),
  );

  // RA-3: outside the measured span [120,480], the envelope governs — no
  // extrapolation is ever dressed as a cell-specific measurement (plan
  // §2.1/§2.4). 60 min is an exact grid point on both tables, so no
  // interpolation enters the derivation.
  const rRA3Baseline = await post(undefined, "baseline (no batteryId) 60 min", RA3_DURATION_MINUTES);
  const resultRA3Baseline = resultOf(rRA3Baseline);
  const rRA3Measured = await post(FIXTURE.measured.id, "measured fixture 60 min", RA3_DURATION_MINUTES);
  const resultRA3Measured = resultOf(rRA3Measured);

  check("RA-3a status === 200", rRA3Measured.status === 200, slice(rRA3Measured));
  check(
    `RA-3b measured-fixture requiredCellCapacity === ${EXPECTED_RA3_AH}`,
    resultRA3Measured.requiredCellCapacity === EXPECTED_RA3_AH,
    `got ${JSON.stringify(resultRA3Measured.requiredCellCapacity)}; ${slice(rRA3Measured)}`,
  );
  check(
    "RA-3c measured-fixture requiredCellCapacity === the SAME-RUN 60-min baseline (the clamped-short datasheet value is not used — plan §2.4)",
    resultRA3Measured.requiredCellCapacity === resultRA3Baseline.requiredCellCapacity,
    `measured=${JSON.stringify(resultRA3Measured.requiredCellCapacity)} baseline=${JSON.stringify(resultRA3Baseline.requiredCellCapacity)}`,
  );
  check(
    "RA-3d complianceNotes contains a note starting with FLOOR_NOTE_PREFIX",
    notesOf(resultRA3Measured).some((n) => n.startsWith(FLOOR_NOTE_PREFIX)),
    notesDump(resultRA3Measured),
  );
  check(
    "RA-3e complianceNotes contains NO note starting with DATASHEET_NOTE_PREFIX",
    !notesOf(resultRA3Measured).some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)),
    notesDump(resultRA3Measured),
  );
  check(
    `RA-3f 60-min baseline itself requiredCellCapacity === ${EXPECTED_RA3_AH} (so a RA-3c pass cannot be a both-drifted-together false green)`,
    resultRA3Baseline.requiredCellCapacity === EXPECTED_RA3_AH,
    `got ${JSON.stringify(resultRA3Baseline.requiredCellCapacity)}; ${slice(rRA3Baseline)}`,
  );
  // NOTE (plan §4 R-1, BLOCKING — do not "fix" this into deep equality): the
  // fixture's model names match no inferConstructionClass rule, so
  // resolveConstructionClass degrades to basis "degraded-no-match"
  // (class-resolution.ts:64), and the measured-fixture response legitimately
  // carries CLASS_DEGRADE_NOTE (engine-ieee485.ts:584) while the no-model
  // baseline does not. Their complianceNotes arrays legitimately differ, so
  // RA-3 asserts requiredCellCapacity equality plus explicit note-prefix
  // presence/absence above — the same shape RA-2 already uses — never deep
  // equality of the two `result` objects or their complianceNotes arrays.

  // RA-4: no model, unchanged (plan Phase 3). No new POST — reuses
  // rBaseline/resultBaseline from RA-1/RA-2 above (RA-1f already pins
  // requiredCellCapacity === 437) so RA-4 can never disagree with RA-1/RA-2
  // about what the baseline was.
  check(
    "RA-4a complianceNotes contains a note starting with FLOOR_NOTE_PREFIX (baseline, no model, 120 min)",
    notesOf(resultBaseline).some((n) => n.startsWith(FLOOR_NOTE_PREFIX)),
    notesDump(resultBaseline),
  );
  check(
    "RA-4b complianceNotes contains NO note starting with DATASHEET_NOTE_PREFIX (baseline, no model, 120 min)",
    !notesOf(resultBaseline).some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)),
    notesDump(resultBaseline),
  );

  // RA-5: the 480-minute production pin (plan §2.3/§7.2) — the NAMED STOP
  // SIGNAL (verify-ebatt-454-class-conditionality-runtime.ts:239 idiom): a
  // miss means the item is mis-scoped — escalate, do not adjust the engine,
  // the seed, or the expected value.
  const rRA5NoId = await post(undefined, "baseline (no batteryId) 480 min / 0.5 kW", RA5_DURATION_MINUTES, RA5_POWER_KW);
  const resultRA5NoId = resultOf(rRA5NoId);
  const rRA5WithId = await post(
    FIXTURE.measured.id,
    "measured fixture 480 min / 0.5 kW",
    RA5_DURATION_MINUTES,
    RA5_POWER_KW,
  );
  const resultRA5WithId = resultOf(rRA5WithId);

  check("RA-5a status === 200 (no batteryId)", rRA5NoId.status === 200, slice(rRA5NoId));
  check("RA-5a2 status === 200 (with batteryId)", rRA5WithId.status === 200, slice(rRA5WithId));
  check(
    `RA-5b STOP SIGNAL: no-batteryId requiredCellCapacity === ${EXPECTED_RA5_AH}`,
    resultRA5NoId.requiredCellCapacity === EXPECTED_RA5_AH,
    `got ${JSON.stringify(resultRA5NoId.requiredCellCapacity)}; ${slice(rRA5NoId)}`,
  );
  check(
    `RA-5c STOP SIGNAL: with-batteryId requiredCellCapacity === ${EXPECTED_RA5_AH}`,
    resultRA5WithId.requiredCellCapacity === EXPECTED_RA5_AH,
    `got ${JSON.stringify(resultRA5WithId.requiredCellCapacity)}; ${slice(rRA5WithId)}`,
  );
  check(
    "RA-5d neither response carries a note starting with DATASHEET_NOTE_PREFIX (the datasheet bound ties the table at the 480-min anchor and does not govern — plan §2.3)",
    !notesOf(resultRA5NoId).some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)) &&
      !notesOf(resultRA5WithId).some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)),
    `noId=${notesDump(resultRA5NoId)} withId=${notesDump(resultRA5WithId)}`,
  );
  check(
    "RA-5e neither response carries a note starting with FLOOR_NOTE_PREFIX (the envelope ties at 480 min — floored: false, plan §2.2)",
    !notesOf(resultRA5NoId).some((n) => n.startsWith(FLOOR_NOTE_PREFIX)) &&
      !notesOf(resultRA5WithId).some((n) => n.startsWith(FLOOR_NOTE_PREFIX)),
    `noId=${notesDump(resultRA5NoId)} withId=${notesDump(resultRA5WithId)}`,
  );

  // RA-6 (EBATT-484 spec §8.A RA-5): the datasheet note's chemistry scope and
  // its retired provisional sentence, asserted on the live edge. NO new POST —
  // reuses resultMeasured from RA-1, whose RA-1c already proves a
  // DATASHEET_NOTE_PREFIX note is present in that very response.
  const datasheetNote = notesOf(resultMeasured).find((n) =>
    n.startsWith(DATASHEET_NOTE_PREFIX),
  );
  check(
    `RA-6a the datasheet note contains "${DATASHEET_NOTE_CHEMISTRY_PHRASE}" (the tier admits VLA — kt-datasheet-derive.ts:96)`,
    datasheetNote !== undefined &&
      datasheetNote.includes(DATASHEET_NOTE_CHEMISTRY_PHRASE),
    notesDump(resultMeasured),
  );
  check(
    `RA-6b the datasheet note does NOT contain "${DATASHEET_NOTE_RETIRED_SENTENCE}"`,
    datasheetNote !== undefined &&
      !datasheetNote.includes(DATASHEET_NOTE_RETIRED_SENTENCE),
    notesDump(resultMeasured),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-455 datasheet-Kt RA-0/RA-1/RA-2/RA-3/RA-4/RA-5 assertions passed, plus EBATT-484's RA-6.");
}

// An unreachable preview (or a failed D1 read) makes this throw rather than
// return a status. Catch it so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
