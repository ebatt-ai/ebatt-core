/**
 * EBATT-456 §8.A runtime acceptance (Sprint 5 of 5, final) — RA-0 through
 * RA-5. CI executes this script as an `npx tsx` step in
 * `.github/workflows/e2e-runtime-acceptance.yml`, immediately after the
 * EBATT-455 probe step; `verify:runtime:ieee485-sizing-provenance` is the
 * local-development entry point.
 * See `docs/plans/EBATT-456-sprint5-implementation-plan.md`.
 *
 * PROVES: the customer-facing `sizingProvenance` label discriminates between
 * a datasheet-measured curve (RA-1), a conservative catalogue-wide envelope
 * (RA-2), the shipped per-chemistry table (RA-3), an out-of-scope chemistry
 * (RA-4), and the long-end-clamped table (RA-5) — reusing the EBATT-455
 * datasheet fixture (id 4550001, VRLA) rather than seeding a new one.
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data`. `status === 200` is asserted per
 * leg before any field is read (R4: an anon-quota 429 must not surface as an
 * `undefined`-field failure). Every expected capacity below is HAND-DERIVED
 * (plan §3) or cited from the shipped EBATT-455 probe — never read back from
 * a first run of this script.
 *
 * RA-0 reads local D1 directly, mirroring
 * `verify-ebatt-455-datasheet-runtime.ts:232-238` — the calculate route is
 * anon-allowed but the fixture rows themselves are only visible via D1. It
 * must fail LOUDLY (a thrown error propagates to `main().catch` and exits 1)
 * so an unseeded fixture cannot make RA-1 pass vacuously.
 *
 * SEVEN cookie-free POSTs plus one D1 read, no retries (each POST mints its
 * own anon id).
 *
 * A red leg is NEVER re-baselined — see FB-2/FB-3 in the sprint plan. A
 * mismatch is a real signal: escalate, do not adjust the engine, the seed,
 * or an expected value to make this green.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-ebatt-455-datasheet-e2e.ts
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-sizing-provenance
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { execFileSync } from "node:child_process";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-455-datasheet-e2e";
import { SIZING_PROVENANCE_COPY } from "../src/lib/calculations/shared/sizing-provenance";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_URL = `${BASE_URL}/api/v1/calculate/ieee485`;
const D1_NAME = "DB"; // the binding, not database_name (EBATT-344)
const WRANGLER_CONFIG = "wrangler.jsonc";

const SYSTEM_VOLTAGE = 48;
const DESIGN_MARGIN = 1.15;

// Server-only trap (plan §2 F1): DATASHEET_KT_NOTE / LONG_END_CLAMP_NOTE live
// behind `import "server-only"` (kt-datasheet-resolve.ts:42,
// kt-long-end-clamp.ts:14), so a tsx probe cannot import them. Hand-mirrored
// leading-prefix literals instead, per verify-ebatt-438-out-of-range-runtime.ts:155.
// source of truth: src/lib/calculations/server/tables/kt-datasheet-resolve.ts:104
const DATASHEET_NOTE_PREFIX = "Cell-specific datasheet factor applied:";
// source of truth: src/lib/calculations/server/tables/kt-long-end-clamp.ts:90
const LONG_END_CLAMP_NOTE_PREFIX = "Capacity rating factor held at the table's last measured point:";

/**
 * Hand-derivation (plan §3), done before writing any leg below — never read
 * back from a probe run. Shared arithmetic: loadCurrentA = powerKw*1000/48,
 * uncorrectedAh = loadCurrentA * (durationMinutes/60) / Kt
 * (ieee485-section-walk.ts:90), correction = temperatureFactor(1.0 @ 25C) *
 * agingFactor(1.25, vrla) * designMargin(1.15) = 1.4375
 * (engine-ieee485.ts:705-716), requiredCellCapacity = ceil(uncorrectedAh *
 * correction) (engine-ieee485.ts:792).
 *
 *   RA-1 (5 kW, 120 min, batteryId 4550001 — datasheet Kt 0.85 @ 120 min):
 *     loadCurrentA = 104.1666... A
 *     uncorrectedAh = 104.1666... * 2 / 0.85 = 245.098039...
 *     requiredCellCapacity = ceil(245.098039... * 1.4375) = ceil(352.328431...) = 353
 *     — matches EXPECTED_DATASHEET_AH, verify-ebatt-455-datasheet-runtime.ts:136
 *
 *   RA-2 (5 kW, 120 min, no batteryId — envelope Kt 0.6857 @ 120 min):
 *     uncorrectedAh = 104.1666... * 2 / 0.6857 = 303.825774...
 *     requiredCellCapacity = ceil(303.825774... * 1.4375) = ceil(436.749550...) = 437
 *     — matches EXPECTED_BASELINE_AH, verify-ebatt-455-datasheet-runtime.ts:135
 *
 *   RA-3 (0.5 kW, 480 min, no batteryId — table anchor Kt 1.0 @ 480 min, the
 *   envelope TIES the table at this exact anchor so capNotLift's strict `<`
 *   does not fire, `floored: false` -> tier "table", engine-ieee485.ts:163-165,
 *   :213-216). Same fixture as the shipped production pin
 *   (ieee485-sizing-provenance.test.ts:140-144, E1 — 0.5 kW, not 5 kW):
 *     loadCurrentA = 0.5*1000/48 = 10.4166667 A
 *     uncorrectedAh = 10.4166667 * 8 / 1.0 = 83.3333333...
 *     requiredCellCapacity = ceil(83.3333333... * 1.4375) = ceil(119.7916667...) = 120
 *
 *   RA-5 (0.5 kW, 600 min, no batteryId — 600 > 480, the envelope band test
 *   fails outright and the envelope is never consulted, engine-ieee485.ts
 *   :173-175/:190; `interpolateFromTable` (kt-long-end-clamp.ts:1-9) holds
 *   the table's TERMINAL value — 1.0, the same 480-min anchor — for any
 *   duration at or past the last key, so Kt is unchanged from RA-3):
 *     loadCurrentA = 10.4166667 A
 *     uncorrectedAh = 10.4166667 * 10 / 1.0 = 104.1666667...
 *     requiredCellCapacity = ceil(104.1666667... * 1.4375) = ceil(149.7395833...) = 150
 */
const RA1_DURATION_MINUTES = 120;
const RA1_POWER_KW = 5;
const EXPECTED_RA1_AH = 353;

const RA2_DURATION_MINUTES = 120;
const RA2_POWER_KW = 5;
const EXPECTED_RA2_AH = 437;

const RA3_DURATION_MINUTES = 480;
const RA3_POWER_KW = 0.5;
const EXPECTED_RA3_AH = 120;

const RA4_DURATION_MINUTES = 480;
const RA4_POWER_KW = 0.5;

const RA5_DURATION_MINUTES = 600;
const RA5_POWER_KW = 0.5;
const EXPECTED_RA5_AH = 150;

/** Load literal follows the shipped idiom (verify-ebatt-455…:149-176). `batteryId`
 *  and `batteryType` are the only axes that vary per leg. */
function makeBody(
  batteryType: string,
  durationMinutes: number,
  powerKw: number,
  batteryId?: number,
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
    batteryType,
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
  label: string,
  batteryType: string,
  durationMinutes: number,
  powerKw: number,
  batteryId?: number,
): Promise<ProbeResult> {
  const res = await probeFetch(
    CALC_URL,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(makeBody(batteryType, durationMinutes, powerKw, batteryId)),
    },
    { label: `§8.A EBATT-456 sizing-provenance POST ${label}` },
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

// --- RA-0: local D1 read (mirrors verify-ebatt-455-datasheet-runtime.ts:232-238).
// No try/catch here — a thrown error from execFileSync propagates to
// `main().catch` below, which prints a labelled failure and exits 1. That IS
// "fail loudly", not a suppressor.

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

function runRA0(): void {
  const batteryRows = parseD1Rows<{ id: number }>(
    execWrangler(`SELECT id FROM batteries WHERE id = ${FIXTURE.measured.id};`),
  );
  check(
    "RA-0 the EBATT-455 measured battery fixture is readable from local D1",
    batteryRows.length === 1 && batteryRows[0]?.id === FIXTURE.measured.id,
    `got ${JSON.stringify(batteryRows)}`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-456 sizing-provenance label discriminates its source, against ${BASE_URL}`);

  runRA0();

  // RA-1: datasheet-measured — this product's own measured curve.
  const rRA1 = await post("RA-1 datasheet-measured 120 min", "vrla", RA1_DURATION_MINUTES, RA1_POWER_KW, FIXTURE.measured.id);
  const resultRA1 = resultOf(rRA1);
  check("RA-1a status === 200", rRA1.status === 200, slice(rRA1));
  check(
    "RA-1b sizingProvenance === datasheet-measured",
    resultRA1.sizingProvenance === "datasheet-measured",
    `got ${JSON.stringify(resultRA1.sizingProvenance)}; ${slice(rRA1)}`,
  );
  check(
    `RA-1c requiredCellCapacity === ${EXPECTED_RA1_AH}`,
    resultRA1.requiredCellCapacity === EXPECTED_RA1_AH,
    `got ${JSON.stringify(resultRA1.requiredCellCapacity)}; ${slice(rRA1)}`,
  );
  check(
    "RA-1d complianceNotes contains a note starting with DATASHEET_NOTE_PREFIX",
    notesOf(resultRA1).some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)),
    notesDump(resultRA1),
  );

  // RA-2: envelope-estimate — a conservative envelope over the catalogue
  // population. The load-bearing assertion (RA-2c) is that this label
  // DIFFERS from RA-1's — that difference is the entire point of the spec.
  const rRA2 = await post("RA-2 envelope-estimate 120 min", "vrla", RA2_DURATION_MINUTES, RA2_POWER_KW);
  const resultRA2 = resultOf(rRA2);
  check("RA-2a status === 200", rRA2.status === 200, slice(rRA2));
  check(
    "RA-2b sizingProvenance === envelope-estimate",
    resultRA2.sizingProvenance === "envelope-estimate",
    `got ${JSON.stringify(resultRA2.sizingProvenance)}; ${slice(rRA2)}`,
  );
  check(
    "RA-2c LOAD-BEARING: sizingProvenance differs from RA-1's (the label discriminates its source, not a constant)",
    resultRA2.sizingProvenance !== resultRA1.sizingProvenance,
    `RA-1=${JSON.stringify(resultRA1.sizingProvenance)} RA-2=${JSON.stringify(resultRA2.sizingProvenance)}`,
  );
  check(
    `RA-2d requiredCellCapacity === ${EXPECTED_RA2_AH}`,
    resultRA2.requiredCellCapacity === EXPECTED_RA2_AH,
    `got ${JSON.stringify(resultRA2.requiredCellCapacity)}; ${slice(rRA2)}`,
  );

  // RA-3: catalogue-table — the shipped generic per-chemistry table, at the
  // 480-minute anchor where the envelope ties the table (floored: false).
  const rRA3 = await post("RA-3 catalogue-table 480 min", "vrla", RA3_DURATION_MINUTES, RA3_POWER_KW);
  const resultRA3 = resultOf(rRA3);
  check("RA-3a status === 200", rRA3.status === 200, slice(rRA3));
  check(
    "RA-3b sizingProvenance === catalogue-table",
    resultRA3.sizingProvenance === "catalogue-table",
    `got ${JSON.stringify(resultRA3.sizingProvenance)}; ${slice(rRA3)}`,
  );
  check(
    `RA-3c requiredCellCapacity === ${EXPECTED_RA3_AH}`,
    resultRA3.requiredCellCapacity === EXPECTED_RA3_AH,
    `got ${JSON.stringify(resultRA3.requiredCellCapacity)}; ${slice(rRA3)}`,
  );

  // RA-4: out-of-scope-chemistry — chemistry is tested first and
  // unconditionally, regardless of which tier resolved the number. Two
  // arms: lithium and nicad.
  const rRA4Lithium = await post("RA-4 out-of-scope-chemistry lithium 480 min", "lithium", RA4_DURATION_MINUTES, RA4_POWER_KW);
  const resultRA4Lithium = resultOf(rRA4Lithium);
  check("RA-4a status === 200 (lithium)", rRA4Lithium.status === 200, slice(rRA4Lithium));
  check(
    "RA-4b sizingProvenance === out-of-scope-chemistry (lithium)",
    resultRA4Lithium.sizingProvenance === "out-of-scope-chemistry",
    `got ${JSON.stringify(resultRA4Lithium.sizingProvenance)}; ${slice(rRA4Lithium)}`,
  );

  const rRA4Nicad = await post("RA-4 out-of-scope-chemistry nicad 480 min", "nicad", RA4_DURATION_MINUTES, RA4_POWER_KW);
  const resultRA4Nicad = resultOf(rRA4Nicad);
  check("RA-4c status === 200 (nicad)", rRA4Nicad.status === 200, slice(rRA4Nicad));
  check(
    "RA-4d sizingProvenance === out-of-scope-chemistry (nicad)",
    resultRA4Nicad.sizingProvenance === "out-of-scope-chemistry",
    `got ${JSON.stringify(resultRA4Nicad.sizingProvenance)}; ${slice(rRA4Nicad)}`,
  );
  check(
    "RA-4e CLAIM<->EFFECT PARITY: SIZING_PROVENANCE_COPY.out-of-scope-chemistry carries no IEEE 485 sizing claim",
    !SIZING_PROVENANCE_COPY["out-of-scope-chemistry"].includes("This is IEEE 485 sizing"),
    `copy=${JSON.stringify(SIZING_PROVENANCE_COPY["out-of-scope-chemistry"])}`,
  );

  // RA-5: catalogue-table via the long-end clamp — 600 > 480 means the band
  // test fails outright and the envelope is never consulted; the table's
  // last measured point governs and the clamp note discloses it. Three
  // distinct signals, not one.
  const rRA5 = await post("RA-5 long-end-clamp 600 min", "vrla", RA5_DURATION_MINUTES, RA5_POWER_KW);
  const resultRA5 = resultOf(rRA5);
  check("RA-5a status === 200", rRA5.status === 200, slice(rRA5));
  check(
    "RA-5b longEndClampApplied === true",
    resultRA5.longEndClampApplied === true,
    `got ${JSON.stringify(resultRA5.longEndClampApplied)}; ${slice(rRA5)}`,
  );
  check(
    "RA-5c complianceNotes contains a note starting with LONG_END_CLAMP_NOTE_PREFIX",
    notesOf(resultRA5).some((n) => n.startsWith(LONG_END_CLAMP_NOTE_PREFIX)),
    notesDump(resultRA5),
  );
  check(
    "RA-5d sizingProvenance === catalogue-table (the clamp holds the table value; it is never mislabelled envelope-estimate)",
    resultRA5.sizingProvenance === "catalogue-table",
    `got ${JSON.stringify(resultRA5.sizingProvenance)}; ${slice(rRA5)}`,
  );
  check(
    `RA-5e requiredCellCapacity === ${EXPECTED_RA5_AH}`,
    resultRA5.requiredCellCapacity === EXPECTED_RA5_AH,
    `got ${JSON.stringify(resultRA5.requiredCellCapacity)}; ${slice(rRA5)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-456 sizing-provenance RA-0/RA-1/RA-2/RA-3/RA-4/RA-5 assertions passed.");
}

// An unreachable preview (or a failed D1 read) makes this throw rather than
// return a status. Catch it so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
