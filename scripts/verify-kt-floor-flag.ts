/**
 * EBATT-986 §8.A Runtime Acceptance — `subHourFloorApplied` means the ENVELOPE
 * tier, and a product-datasheet-governed result reports `datasheetKtApplied`.
 *
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-kt-floor-flag.ts --seed-only
 *   BASE_URL=http://localhost:8788 npm run verify -- kt-floor-flag
 *
 * Browser-free, same-origin POSTs. The probe seeds its OWN local-D1 fixture
 * (insert-if-absent, no deletes) and refuses to write SQL unless `BASE_URL` is
 * a localhost URL, so it cannot run against a remote database. The fixture
 * replays the frozen `nicd-ds-1v10-derating` inputs: three measured
 * `discharge_rates` at 1.1 V/cell whose delivered Ah (70, 90, 95) rise with
 * duration, so `classifyRateSeries` sees `measured` and IEEE 1115-2025 Annex C
 * C.1 accepts the series.
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data` — `apiSuccess` emits
 * `{ success, result, metadata }`.
 *
 * Every leg asserts `status === 200` exactly, never a 2xx range or `< 500`.
 * Each cookie-free POST mints its own anonymous id, so a 429 means the probe is
 * misbuilt, not that the engine is wrong; retries stay at `probeFetch`'s
 * default of 0.
 *
 * A red leg is a FINDING, never re-baselined: every expected literal comes
 * from the frozen fixture and the already-shipped EBATT-448 probe, not from a
 * fresh engine run.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const URL_PATH = "/api/v1/calculate/ieee485";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SUBPROCESS_TIMEOUT_MS = 120_000;
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";
const SEED_ONLY = process.argv.includes("--seed-only");
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/.test(BASE_URL);
const probe = createProbe("EBATT-986");

const MANUFACTURER_ID = 9860000;
const BATTERY_ID = 9860001;
const TENANT_ID = "ebatt";
const DATASHEET_NOTE_PREFIX = "Cell-specific datasheet factor applied:";
const ENVELOPE_NOTE_PREFIXES = [
  "Conservative envelope bound applied:",
  "Conservative VLA envelope bound applied:",
] as const;
const KT_TOLERANCE = 1e-7;

const RATES = [
  { durationMinutes: 60, amps: 70.0 },
  { durationMinutes: 180, amps: 30.0 },
  { durationMinutes: 300, amps: 19.0 },
] as const;

const BATTERY_ROW = {
  id: BATTERY_ID,
  model_name: "EBATT986-NICD-C5",
  chemistry: "NiCd",
  nominal_capacity_ah: 100,
  tenant_id: TENANT_ID,
  deactivated_at: null,
};
const END_VOLTAGE_VPC = 1.1;

const SEED_SQL = `
INSERT OR IGNORE INTO manufacturers (id, name, country) VALUES (${sqlInt(
  MANUFACTURER_ID,
)}, ${sqlLit("EBATT-986 Fixture Co")}, ${sqlLit("XX")});
INSERT OR IGNORE INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm,
   design_life_years, tenant_id)
VALUES
  (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(
    BATTERY_ROW.model_name,
  )}, ${sqlLit("EBATT-986 §8.A")}, ${sqlLit("NiCd")}, 1.2,
   1, 100.0, 1.0, 100, 50, 200, 20, ${sqlLit(TENANT_ID)});
INSERT OR IGNORE INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES
  ${RATES.map(
    (rate) =>
      `(${sqlInt(BATTERY_ID)}, ${END_VOLTAGE_VPC}, ${sqlInt(rate.durationMinutes)}, ${rate.amps})`,
  ).join(",\n  ")};
`.trim();

/** Runs one SQL batch under wrangler; a failure echoes wrangler's own stderr. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-986-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
    return execFileSync(
      "npx",
      [
        "wrangler",
        "d1",
        "execute",
        D1_NAME,
        "--local",
        "--config",
        WRANGLER_CONFIG,
        "--file",
        file,
        ...extraArgs,
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
        timeout: SUBPROCESS_TIMEOUT_MS,
      },
    );
  } catch (err: unknown) {
    const stderr =
      err && typeof err === "object" && "stderr" in err
        ? String((err as { stderr: unknown }).stderr ?? "")
        : "";
    process.stderr.write(stderr);
    throw err;
  }
}

function parseD1Rows<T>(jsonOutput: string): T[] {
  const parsed = JSON.parse(jsonOutput) as
    | { results?: T[] }
    | Array<{ results?: T[] }>;
  return Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? []);
}

function assertSeed(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[seed] ${message}`);
}

/** Seeds insert-if-absent and reads every fixture row back; throws with wrangler's diagnostics. */
function seed(): void {
  runD1(SEED_SQL, "fixture");
  const batteryRows = parseD1Rows<Record<string, unknown>>(
    runD1(
      `SELECT id, model_name, chemistry, nominal_capacity_ah, tenant_id, deactivated_at FROM batteries WHERE id = ${sqlInt(BATTERY_ID)};`,
      "readback-battery",
      ["--json"],
    ),
  );
  assertSeed(batteryRows.length === 1, `battery readback expected 1 row, got ${batteryRows.length}`);
  const battery = batteryRows[0];
  assertSeed(battery.id === BATTERY_ROW.id, `battery id mismatch: ${String(battery.id)}`);
  assertSeed(
    battery.model_name === BATTERY_ROW.model_name,
    `battery model_name mismatch: "${String(battery.model_name)}"`,
  );
  assertSeed(
    battery.chemistry === BATTERY_ROW.chemistry,
    `battery chemistry expected ${BATTERY_ROW.chemistry}, got "${String(battery.chemistry)}"`,
  );
  assertSeed(
    Number(battery.nominal_capacity_ah) === BATTERY_ROW.nominal_capacity_ah,
    `battery nominal_capacity_ah mismatch: ${String(battery.nominal_capacity_ah)}`,
  );
  assertSeed(
    battery.tenant_id === TENANT_ID,
    `battery tenant_id mismatch: "${String(battery.tenant_id)}"`,
  );
  assertSeed(
    battery.deactivated_at === null,
    `battery deactivated_at expected NULL, got ${String(battery.deactivated_at)}`,
  );

  const rateRows = parseD1Rows<Record<string, unknown>>(
    runD1(
      `SELECT battery_id, end_voltage_vpc, duration_minutes, amps FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)} ORDER BY duration_minutes;`,
      "readback-rates",
      ["--json"],
    ),
  );
  assertSeed(
    rateRows.length === RATES.length,
    `rate readback expected ${RATES.length} rows, got ${rateRows.length}`,
  );
  for (const expected of RATES) {
    const row = rateRows.find(
      (entry) => Number(entry.duration_minutes) === expected.durationMinutes,
    );
    assertSeed(!!row, `rate readback missing ${expected.durationMinutes} min`);
    assertSeed(
      Number(row!.end_voltage_vpc) === END_VOLTAGE_VPC,
      `${expected.durationMinutes} min end_voltage_vpc mismatch: ${String(row!.end_voltage_vpc)}`,
    );
    assertSeed(
      Number(row!.amps) === expected.amps,
      `${expected.durationMinutes} min amps expected ${expected.amps}, got ${String(row!.amps)}`,
    );
  }
}

interface Resp {
  status: number;
  text: string;
  json: {
    success?: boolean;
    result?: Record<string, unknown> | null;
  } | null;
}

function parseJson(text: string): Resp["json"] {
  try {
    return JSON.parse(text) as Resp["json"];
  } catch {
    return null;
  }
}

async function post(body: unknown, label: string): Promise<Resp> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-986 §8.A POST ${label}` },
  );
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

function resultOf(resp: Resp): Record<string, unknown> {
  return (resp.json?.result ?? {}) as Record<string, unknown>;
}

function notesOf(result: Record<string, unknown>): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((note) => String(note)) : [];
}

function periodsOf(result: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(result.periods)
    ? (result.periods as Array<Record<string, unknown>>)
    : [];
}

function near(actual: unknown, expected: number, tolerance: number): boolean {
  return typeof actual === "number" && Math.abs(actual - expected) <= tolerance;
}

function hasDatasheetNote(result: Record<string, unknown>): boolean {
  return notesOf(result).some((note) => note.startsWith(DATASHEET_NOTE_PREFIX));
}

function hasEnvelopeNote(result: Record<string, unknown>): boolean {
  return notesOf(result).some((note) =>
    ENVELOPE_NOTE_PREFIXES.some((prefix) => note.startsWith(prefix)),
  );
}

/** One continuous DC load; `power` is KILOWATTS. */
function makeBody(options: {
  durationMinutes: number;
  batteryType: string;
  includeBattery: boolean;
}) {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 500 / 48,
        startTime: 0,
        endTime: options.durationMinutes,
        duration: options.durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `Continuous ${options.durationMinutes} min load`,
      },
    ],
    batteryType: options.batteryType,
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
    ...(options.batteryType === "nicad" ? { endOfDischargeVoltage: END_VOLTAGE_VPC } : {}),
    ...(options.includeBattery ? { batteryId: BATTERY_ID } : {}),
  };
}

let datasheet: Resp | null = null;

async function setupLeg(): Promise<string | null> {
  if (!IS_LOCAL) return `probe seeds local D1; BASE_URL ${BASE_URL} is not local`;
  seed();
  return null;
}

async function legA(): Promise<string | null> {
  const resp = await post(
    makeBody({ durationMinutes: 300, batteryType: "nicad", includeBattery: true }),
    "RA-986a NiCd 300 min with product",
  );
  if (resp.status !== 200) return `status ${resp.status}: ${resp.text.slice(0, 300)}`;
  if (resp.json?.success !== true) return `success is not true: ${resp.text.slice(0, 300)}`;
  if (resp.json.result === null || typeof resp.json.result !== "object") {
    return "response has no object result";
  }
  datasheet = resp;
  return null;
}

function datasheetResult(): Record<string, unknown> | null {
  return datasheet === null ? null : resultOf(datasheet);
}

async function legB(): Promise<string | null> {
  const result = datasheetResult();
  if (result === null) return "no datasheet result from RA-986a";
  return result.subHourFloorApplied === false
    ? null
    : `subHourFloorApplied=${JSON.stringify(result.subHourFloorApplied)}`;
}

async function legC(): Promise<string | null> {
  const result = datasheetResult();
  if (result === null) return "no datasheet result from RA-986a";
  if (result.datasheetKtApplied !== true) {
    return `datasheetKtApplied=${JSON.stringify(result.datasheetKtApplied)}`;
  }
  if (!near(result.worstCaseKt, 0.95, KT_TOLERANCE)) {
    return `worstCaseKt=${JSON.stringify(result.worstCaseKt)}, expected 0.95`;
  }
  if (typeof result.worstCaseKt !== "number" || Math.abs(result.worstCaseKt - 0.995) <= 1e-3) {
    return `worstCaseKt=${JSON.stringify(result.worstCaseKt)} is the table value 0.995`;
  }
  return null;
}

async function legD(): Promise<string | null> {
  const result = datasheetResult();
  if (result === null) return "no datasheet result from RA-986a";
  const periods = periodsOf(result);
  if (periods.length === 0) return "datasheet result has no periods";
  return periods[0].ktFloorApplied === true
    ? null
    : `periods[0].ktFloorApplied=${JSON.stringify(periods[0].ktFloorApplied)}`;
}

async function legE(): Promise<string | null> {
  const result = datasheetResult();
  if (result === null) return "no datasheet result from RA-986a";
  if (result.requiredCellCapacity !== 76) {
    return `requiredCellCapacity=${JSON.stringify(result.requiredCellCapacity)}`;
  }
  if (!hasDatasheetNote(result)) return "no Cell-specific datasheet factor applied: note";
  if (hasEnvelopeNote(result)) return "an envelope note is present on a datasheet result";
  return null;
}

async function legF(): Promise<string | null> {
  const resp = await post(
    makeBody({ durationMinutes: 300, batteryType: "nicad", includeBattery: false }),
    "RA-986f NiCd 300 min no product",
  );
  if (resp.status !== 200) return `status ${resp.status}: ${resp.text.slice(0, 300)}`;
  const result = resultOf(resp);
  if (!near(result.worstCaseKt, 0.995, KT_TOLERANCE)) {
    return `worstCaseKt=${JSON.stringify(result.worstCaseKt)}, expected 0.995`;
  }
  if (result.subHourFloorApplied !== false) {
    return `subHourFloorApplied=${JSON.stringify(result.subHourFloorApplied)}`;
  }
  if ("datasheetKtApplied" in result) {
    return `datasheetKtApplied present: ${JSON.stringify(result.datasheetKtApplied)}`;
  }
  return result.requiredCellCapacity === 73
    ? null
    : `requiredCellCapacity=${JSON.stringify(result.requiredCellCapacity)}, expected 73`;
}

async function vrlaLeg(
  durationMinutes: number,
  label: string,
  expected: { capacity: number; kt: number; tolerance: number; flag: boolean },
): Promise<string | null> {
  const resp = await post(
    makeBody({ durationMinutes, batteryType: "vrla", includeBattery: false }),
    label,
  );
  if (resp.status !== 200) return `status ${resp.status}: ${resp.text.slice(0, 300)}`;
  const result = resultOf(resp);
  if (result.requiredCellCapacity !== expected.capacity) {
    return `requiredCellCapacity=${JSON.stringify(result.requiredCellCapacity)}, expected ${expected.capacity}`;
  }
  if (!near(result.worstCaseKt, expected.kt, expected.tolerance)) {
    return `worstCaseKt=${JSON.stringify(result.worstCaseKt)}, expected ${expected.kt}`;
  }
  if (result.subHourFloorApplied !== expected.flag) {
    return `subHourFloorApplied=${JSON.stringify(result.subHourFloorApplied)}, expected ${expected.flag}`;
  }
  if ("datasheetKtApplied" in result) {
    return `datasheetKtApplied present: ${JSON.stringify(result.datasheetKtApplied)}`;
  }
  return null;
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-kt-floor-flag.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }
  if (!IS_LOCAL) {
    console.error(`EBATT-986 refused before any SQL: BASE_URL ${BASE_URL} is not local`);
    process.exit(1);
  }
  if (SEED_ONLY) {
    try {
      seed();
      console.log(
        `EBATT-986 seed check: seeded manufacturer ${MANUFACTURER_ID}, battery ${BATTERY_ID} and ${RATES.length} rate rows, read back`,
      );
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-986 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  console.log(`[§8.A] EBATT-986 kt-floor-flag against ${BASE_URL}`);
  await probe.leg("986setup", setupLeg);
  await probe.leg("986a", legA);
  await probe.leg("986b", legB);
  await probe.leg("986c", legC);
  await probe.leg("986d", legD);
  await probe.leg("986e", legE);
  await probe.leg("986f", legF);
  await probe.leg("986g", () =>
    vrlaLeg(30, "RA-986g VRLA 30 min", { capacity: 26, kt: 0.2955, tolerance: 1e-6, flag: true }),
  );
  await probe.leg("986h", () =>
    vrlaLeg(200, "RA-986h VRLA 200 min", {
      capacity: 62,
      kt: 0.8141413,
      tolerance: 1e-6,
      flag: true,
    }),
  );
  await probe.leg("986i", () =>
    vrlaLeg(480, "RA-986i VRLA 480 min", {
      capacity: 120,
      kt: 1.0,
      tolerance: KT_TOLERANCE,
      flag: false,
    }),
  );
  probe.finish();
}

void main();
