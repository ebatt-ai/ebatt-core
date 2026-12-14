/**
 * EBATT-946 §8.A Runtime Acceptance — NiCd Kt from a product's printed IEEE 1115 discharge rows.
 *
 * Browser-free, same-origin probe. Against a Workers preview whose local D1 is migrated
 * through 0129:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nicd-kt.ts      (or npm run verify -- nicd-kt)
 *
 * Against https://ebatt.ai the operator supplies PROBE_COOKIE; the probe seeds nothing.
 *
 * Legs (a–d always run; leg e is the conditional in-process owner check vector):
 *   RA-946a  EBL10 + no EODV + one 60-min load → the C.1 curve governs (5-hour C5 basis), the
 *            IEEE 1115 note pair replaces the generic pair, and no IEEE 485 attribution appears.
 *   RA-946b  The frozen `governing-last-nicad-t25C-m1.15` args (no batteryId) → the frozen capacity,
 *            with notes carrying `IEEE Std 1115` and no `IEEE Std 485` (the FX-2 regression pin).
 *   RA-946c  EBL10 + one 300-min load → the curve does not bite (C.1 fraction 1.03 > table 0.995):
 *            the table-governed note block (old or Sprint-5 wording), 8-hour basis, end voltage
 *            not applied.
 *   RA-946d  EBL10 + endOfDischargeVoltage 1.12 (in bounds, not a printed group) → 200, no curve,
 *            no nearest-group substitution, generic notes.
 *   RA-946e  in-process, only when the owner fixture exists: the engine reproduces 90 cells and
 *            the owner's uncorrected 162.74 Ah within 0.5 %. While the fixture is absent the probe
 *            prints exactly `NOTE RA-946e not-yet-runnable — owner check vector absent` and
 *            records no leg; a present fixture's import/parse/assertion error is a FAIL, not a skip.
 *
 * Legs a–d are HTTP-only, so they assert on stable substrings and the exact C.2 sentence, not on
 * imports of `server-only` note constants. Leg e installs the server-only stub before its dynamic
 * engine import and can import them. The exact note equality is pinned by
 * `src/__tests__/calculations/ieee485-nicad-engine.test.ts`.
 *
 * `--seed-only` seeds the `ra946-` session fixture, reads it back, cleans up and exits. On a local
 * preview the fixture is a user, a personal organisation, an owner membership and a session row;
 * it is deleted child-first (usage_events first) in `finally`.
 *
 * EBATT-992 (migration 0137) withdraws EBL10 from the offered list. A local run therefore saves
 * EBL10's `deactivated_at`, clears it before the list resolution, and restores the exact prior
 * value in `finally` (a `946-restore` FAIL records a mismatch). A remote run mutates nothing: it
 * keeps the list resolution and reports the row as not offered once it is withdrawn.
 */
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import type { LoadStep } from "../src/lib/calculations/shared/types";
import type { DatasheetCurve } from "../src/lib/calculations/server/tables/kt-datasheet-curve";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { NICAD_METHOD_NOTE_TABLE } from "../src/lib/calculations/shared/nicad-method";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|$)/.test(BASE_URL);
const MANUFACTURER = "EverExceed";
const MODEL = "EBL10";
const USER_ID = "ra946-user";
const ORG_ID = "ra946-org";
const SESSION_ID = "ra946-session";
const LOCAL_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const COOKIE = IS_LOCAL ? LOCAL_COOKIE : process.env.PROBE_COOKIE;
const FIXTURE_PATH = "src/__tests__/calculations/fixtures/ieee485-frozen-lead-acid.json";
const FIXTURE_ID = "governing-last-nicad-t25C-m1.15";
const CHECK_VECTOR_PATH =
  "src/__tests__/calculations/fixtures/ieee485-nicd-check-vector.json";
const RA_E_ABSENT = "NOTE RA-946e not-yet-runnable — owner check vector absent";

/** The empty ES module `server-only` resolves to inside this probe process. */
const EMPTY_MODULE_URL = "data:text/javascript,export {};";

type ResolveHook = (
  specifier: string,
  context: unknown,
  next: (specifier: string, context: unknown) => unknown,
) => unknown;
type RegisterHooks = (hooks: { resolve: ResolveHook }) => unknown;

/** Maps the bare `server-only` specifier to an empty module for the rest of this process. */
function stubServerOnly(): void {
  const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;
  if (typeof registerHooks !== "function") {
    throw new Error(
      `node:module registerHooks is unavailable on Node ${process.version} (needs >= 22.15)`,
    );
  }
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return { url: EMPTY_MODULE_URL, shortCircuit: true };
      return next(specifier, context);
    },
  });
}

/** Stable note substrings / sentences (no `server-only` import in this probe). */
const BASIS_PHRASE =
  "NiCd capacity rating factor from this product's own printed discharge table";
const C1_ANCHOR_PHRASE = "Annex C, C.1";
const C2_SENTENCE =
  "No float-charging correction factor applied (IEEE 1115-2025 Annex C, C.2): " +
  "the datasheet does not state its charging basis.";
const DATASHEET_PREFIX = "Cell-specific datasheet factor applied:";
const GENERIC_LABEL = "Generic estimate, not IEEE 485 and not manufacturer data";
const NICAD_NOTE = "NiCd sizing belongs to IEEE Std 1115, which eBatt does not implement yet.";
/**
 * EBATT-964 Sprint 5: the table-governed NiCd block replaces the pre-Sprint-5
 * "not implemented yet" sentence. RA-946c accepts either so the probe holds on
 * both sides of the wiring change.
 */
const NICAD_METHOD_NOTE = NICAD_METHOD_NOTE_TABLE;
/** DATASHEET_KT_NOTE's lead-acid-only phrase; a NiCd result must never carry it. */
const LEAD_DATASHEET_PHRASE = "for VRLA and VLA duty cycle";
const IEEE_485 = "IEEE Std 485";

type Json = Record<string, unknown>;

interface FrozenEntry {
  id: string;
  args: Json;
  headline: { requiredCellCapacity: number; complianceNotes: string[] };
}

interface FrozenFixture {
  entries: FrozenEntry[];
}

/** SPEC §4.5's owner check-vector schema (fixture supplied at the held deploy gate). */
interface NicadCheckVector {
  source: string;
  cellsInSeries: number;
  systemVoltage: number;
  temperatureC: number;
  designMargin: number;
  agingFactor: number;
  endOfDischargeVoltageVpc: number;
  anchorMinutes: number;
  ktFractions: Record<string, number>;
  measuredRange: { minMinutes: number; maxMinutes: number };
  loads: Array<{ currentA: number; startTime: number; endTime: number }>;
  expectedUncorrectedAh: number;
  tolerancePct: number;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns the parsed vector, or a failure string naming the first malformed field. */
function parseCheckVector(raw: unknown): NicadCheckVector | string {
  if (!isRecord(raw)) return "check vector is not a JSON object";
  const numbers = [
    "cellsInSeries",
    "systemVoltage",
    "temperatureC",
    "designMargin",
    "agingFactor",
    "endOfDischargeVoltageVpc",
    "anchorMinutes",
    "expectedUncorrectedAh",
    "tolerancePct",
  ];
  for (const field of numbers) {
    if (typeof raw[field] !== "number" || !Number.isFinite(raw[field])) {
      return `check vector ${field} is missing or not a finite number`;
    }
  }
  if (!Array.isArray(raw.loads) || raw.loads.length === 0) {
    return "check vector loads is missing or not a non-empty array";
  }
  for (const [index, load] of raw.loads.entries()) {
    if (
      !isRecord(load) ||
      ["currentA", "startTime", "endTime"].some((field) => typeof load[field] !== "number")
    ) {
      return `check vector loads[${index}] is missing currentA/startTime/endTime`;
    }
  }
  if (
    !isRecord(raw.ktFractions) ||
    Object.keys(raw.ktFractions).length === 0 ||
    Object.values(raw.ktFractions).some((value) => typeof value !== "number")
  ) {
    return "check vector ktFractions is missing, empty or not numeric";
  }
  if (
    !isRecord(raw.measuredRange) ||
    typeof raw.measuredRange.minMinutes !== "number" ||
    typeof raw.measuredRange.maxMinutes !== "number"
  ) {
    return "check vector measuredRange is missing minMinutes/maxMinutes";
  }
  return raw as unknown as NicadCheckVector;
}

const probe = createProbe("EBATT-946");

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteSql(): string {
  return `DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`;
}

/** Writes the `ra946-` session fixture the local HTTP legs authenticate with. */
export function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra946-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '946', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA946 probe workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});`);
}

export function cleanup(): void {
  runSqlite(deleteSql());
}

function countOf(sql: string): number {
  const row = runSqlite(sql)[0];
  return row ? Number(row.n) : 0;
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

async function get(
  path: string,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: COOKIE ?? "" } },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-946 GET ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

async function postSizing(
  body: Json,
  label: string,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/calculate/ieee485`,
    {
      method: "POST",
      headers: { cookie: COOKIE ?? "", "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { timeoutMs: TIMEOUT_MS, label },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** `{ success, result }` — the envelope `src/lib/api/response.ts` ships. */
function resultOf(json: Json | null): Json {
  return (json?.result ?? {}) as Json;
}

function notesOf(result: Json): string[] {
  return Array.isArray(result.complianceNotes)
    ? (result.complianceNotes as unknown[]).filter((n): n is string => typeof n === "string")
    : [];
}

function load(durationMinutes: number, powerKw: number, startTime = 0, id = 1): Json {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime: startTime + durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `RA-946 ${durationMinutes} min load`,
  };
}

/** A NiCd sizing body; callers add `batteryId` / `endOfDischargeVoltage` as needed. */
function nicadBody(loads: Json[], extra: Json = {}): Json {
  return {
    loads,
    batteryType: "nicad",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
    ...extra,
  };
}

/** The EBL10 id: from the authenticated list, cross-checked against local D1. */
async function ebl10Id(): Promise<number> {
  const list = await get(
    `/api/v1/batteries?manufacturer=${MANUFACTURER}&chemistry=NiCd&limit=100`,
  );
  const result = resultOf(list.json);
  const batteries = Array.isArray(result.batteries) ? (result.batteries as Json[]) : [];
  const row = batteries.find((b) => b.model_name === MODEL);
  const fromList = row ? Number(row.id) : 0;
  if (!IS_LOCAL) return fromList;
  const fromD1 = countOf(
    `SELECT id AS n FROM batteries WHERE model_name = ${sqlLit(MODEL)}`,
  );
  if (fromList !== fromD1) {
    throw new Error(
      `${MODEL} id disagrees: list=${fromList} localD1=${fromD1} — the preview is not ` +
        "reading the migrated local D1, or the seed has not run",
    );
  }
  return fromD1;
}

/** The EBL10 row's withdrawn state; the query is scoped to the seeded manufacturer. */
function ebl10DeactivationSql(): string {
  return `SELECT deactivated_at FROM batteries
     WHERE model_name = ${sqlLit(MODEL)}
       AND manufacturer_id = (SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`;
}

/** EBATT-992 A2: EBL10's current `deactivated_at`; throws when the seeded row is absent. */
function saveEbl10Deactivation(): number | null {
  const rows = runSqlite(ebl10DeactivationSql());
  if (rows.length === 0) {
    throw new Error(`${MODEL} not found under ${MANUFACTURER} — migrations 0107/0129 have not run`);
  }
  const value = rows[0].deactivated_at;
  return value === null || value === undefined ? null : Number(value);
}

/**
 * EBATT-992 A2: saves EBL10's value, then clears it so the list resolution keeps working after
 * migration 0137 withdraws the row. Returns the saved value for the exact restore.
 */
function forceEbl10Active(): number | null {
  const saved = saveEbl10Deactivation();
  runSqlite(
    `UPDATE batteries SET deactivated_at = NULL
      WHERE model_name = ${sqlLit(MODEL)}
        AND manufacturer_id = (SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`,
  );
  return saved;
}

/** Restores EBL10's saved `deactivated_at` exactly and reports whether the re-read matches. */
function restoreEbl10Deactivation(saved: number | null): boolean {
  const value = saved === null ? "NULL" : sqlInt(saved);
  runSqlite(
    `UPDATE batteries SET deactivated_at = ${value}
      WHERE model_name = ${sqlLit(MODEL)}
        AND manufacturer_id = (SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`,
  );
  const rows = runSqlite(ebl10DeactivationSql());
  const current = rows[0]?.deactivated_at;
  const currentValue = current === null || current === undefined ? null : Number(current);
  return currentValue === saved;
}

/** RA-946a: EBL10, no EODV, one 60-min load → the C.1 curve governs at the C5 basis. */
async function legA(batteryId: number): Promise<string | null> {
  const res = await postSizing(
    nicadBody([load(60, 0.5)], { batteryId }),
    "EBATT-946 RA-946a",
  );
  const result = resultOf(res.json);
  const basis = (result.capacityRatingBasis ?? {}) as Json;
  const notes = notesOf(result);
  const noteText = notes.join("\n");
  const hasAll = [
    BASIS_PHRASE,
    "6.5.2",
    C1_ANCHOR_PHRASE,
    DATASHEET_PREFIX,
    C2_SENTENCE,
  ].every((needle) => noteText.includes(needle));
  const hasNone = [
    GENERIC_LABEL,
    NICAD_NOTE,
    LEAD_DATASHEET_PHRASE,
    IEEE_485,
    "IEEE 485",
  ].every((needle) => !noteText.includes(needle));
  const ok =
    res.status === 200 &&
    basis.rateHours === 5 &&
    basis.endCellVoltage === 1 &&
    basis.endVoltageAppliedToCapacity === true &&
    result.sizingProvenance === "out-of-scope-chemistry" &&
    hasAll &&
    hasNone;
  return ok
    ? null
    : `status=${res.status}, basis=${clip(basis)}, provenance=${clip(result.sizingProvenance)}, ` +
        `hasAll=${hasAll} hasNone=${hasNone} — ${clip(res.text)}`;
}

/** RA-946b: the frozen FX-2 entry, replayed through the route with no batteryId. */
async function legB(entry: FrozenEntry | undefined): Promise<string | null> {
  if (!entry) return `fixture entry ${FIXTURE_ID} is missing from ${FIXTURE_PATH}`;
  const res = await postSizing(entry.args, "EBATT-946 RA-946b");
  const result = resultOf(res.json);
  const notes = notesOf(result);
  const noteText = notes.join("\n");
  const sameCapacity = result.requiredCellCapacity === entry.headline.requiredCellCapacity;
  const has1115 = noteText.includes("IEEE Std 1115");
  const has485 = noteText.includes(IEEE_485);
  return res.status === 200 && sameCapacity && has1115 && !has485
    ? null
    : `status=${res.status}, requiredCellCapacity=${clip(result.requiredCellCapacity)} ` +
        `(expected ${entry.headline.requiredCellCapacity}), hasIEEE1115=${has1115}, ` +
        `hasIEEE485=${has485} — ${clip(res.text)}`;
}

/** RA-946c: EBL10, one 300-min load → the curve does not bite, generic notes, 8-hour basis. */
async function legC(batteryId: number): Promise<string | null> {
  const res = await postSizing(
    nicadBody([load(300, 0.5)], { batteryId }),
    "EBATT-946 RA-946c",
  );
  const result = resultOf(res.json);
  const basis = (result.capacityRatingBasis ?? {}) as Json;
  const noteText = notesOf(result).join("\n");
  const hasNicadWording =
    noteText.includes(NICAD_NOTE) || noteText.includes(NICAD_METHOD_NOTE);
  const ok =
    res.status === 200 &&
    basis.rateHours === 8 &&
    basis.endVoltageAppliedToCapacity === false &&
    noteText.includes(GENERIC_LABEL) &&
    hasNicadWording &&
    !noteText.includes(BASIS_PHRASE) &&
    !noteText.includes(DATASHEET_PREFIX);
  return ok
    ? null
    : `status=${res.status}, basis=${clip(basis)}, generic=${noteText.includes(GENERIC_LABEL)}, ` +
        `nicadWording=${hasNicadWording} — ${clip(res.text)}`;
}

/** RA-946d: EBL10, EODV 1.12 (not a printed group) → 200, no curve, no nearest-group fallback. */
async function legD(batteryId: number): Promise<string | null> {
  const res = await postSizing(
    nicadBody([load(60, 0.5)], { batteryId, endOfDischargeVoltage: 1.12 }),
    "EBATT-946 RA-946d",
  );
  const result = resultOf(res.json);
  const basis = (result.capacityRatingBasis ?? {}) as Json;
  const noteText = notesOf(result).join("\n");
  const ok =
    res.status === 200 &&
    basis.endVoltageAppliedToCapacity === false &&
    !noteText.includes(BASIS_PHRASE) &&
    !noteText.includes(DATASHEET_PREFIX);
  return ok
    ? null
    : `status=${res.status}, basis=${clip(basis)}, basisNote=${noteText.includes(BASIS_PHRASE)}, ` +
        `datasheet=${noteText.includes(DATASHEET_PREFIX)} — ${clip(res.text)}`;
}

/** RA-946e: in-process, the owner's IEEE 1115 check vector (only when the fixture exists). */
async function legE(): Promise<string | null> {
  stubServerOnly();
  const { calculateIEEE485BatterySize } = await import(
    "../src/lib/calculations/server/engine-ieee485"
  );
  const parsed = parseCheckVector(JSON.parse(readFileSync(CHECK_VECTOR_PATH, "utf8")));
  if (typeof parsed === "string") return parsed;
  const v = parsed;
  if (v.cellsInSeries !== 90) {
    return `fixture cellsInSeries ${v.cellsInSeries} (want 90)`;
  }
  if (v.tolerancePct !== 0.5) {
    return `fixture tolerancePct ${v.tolerancePct} (want 0.5; a change needs an ADR-081 amendment)`;
  }
  const curve: DatasheetCurve = {
    endVoltageVpc: v.endOfDischargeVoltageVpc,
    anchorMinutes: v.anchorMinutes,
    fractions: Object.fromEntries(
      Object.entries(v.ktFractions).map(([minutes, fraction]) => [Number(minutes), fraction]),
    ),
    measuredRange: v.measuredRange,
    pointCount: Object.keys(v.ktFractions).length,
  };
  const loads: LoadStep[] = v.loads.map((load, index) => ({
    id: index + 1,
    type: "dc",
    // `convertLoadToDCCurrent` reads `power`, not `current`; the fixture states current only.
    power: (load.currentA * v.systemVoltage) / 1000,
    current: load.currentA,
    startTime: load.startTime,
    endTime: load.endTime,
    duration: load.endTime - load.startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `RA-946e check-vector load ${index + 1}`,
  }));
  const result = calculateIEEE485BatterySize(
    loads,
    "nicad",
    v.temperatureC,
    v.designMargin,
    v.systemVoltage,
    v.agingFactor,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  if (result === null) return "engine returned null for the owner check vector";
  const deltaPct =
    (Math.abs(result.uncorrectedCellSize - v.expectedUncorrectedAh) / v.expectedUncorrectedAh) * 100;
  const ok =
    result.cellsInSeries === v.cellsInSeries && deltaPct <= v.tolerancePct;
  return ok
    ? null
    : `cellsInSeries=${result.cellsInSeries} (want ${v.cellsInSeries}), ` +
        `uncorrectedCellSize=${result.uncorrectedCellSize} Ah (want ${v.expectedUncorrectedAh} Ah; ` +
        `delta ${deltaPct.toFixed(3)} %, tolerance ${v.tolerancePct} %)`;
}

function loadFixture(): FrozenFixture {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf-8")) as FrozenFixture;
}

/** Seeds, reads the fixture back, cleans up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    seed();
    const sessions = countOf(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(`seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`);
      return 1;
    }
    console.log(`seed-only: seeded and read back ${SESSION_ID}; cleaning up`);
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`seed-only cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  let savedEbl10: number | null = null;
  let forcedEbl10 = false;
  try {
    if (COOKIE === undefined) {
      probe.fail(
        "946-setup",
        "PROBE_COOKIE is required against a remote BASE_URL; no session fixture is seeded there",
      );
      probe.finish();
      return;
    }
    if (IS_LOCAL) {
      seed();
      // EBATT-992 A2: force EBL10 active for this local run so the list resolution below keeps
      // working after migration 0137 withdraws it; the exact prior value is restored in `finally`.
      savedEbl10 = forceEbl10Active();
      forcedEbl10 = true;
    }
    const batteryId = await ebl10Id();
    if (batteryId <= 0) {
      probe.fail(
        "946-setup",
        `${MODEL} not found under ${MANUFACTURER} (NiCd) — not offered after EBATT-992's ` +
          "migration 0137, or migrations 0107/0129 have not run",
      );
      probe.finish();
      return;
    }
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-946 preview liveness",
    });
    const fixture = loadFixture();
    const entry = fixture.entries.find((e) => e.id === FIXTURE_ID);
    const verdicts: Array<[string, string | null]> = [
      ["946a", await legA(batteryId)],
      ["946b", await legB(entry)],
      ["946c", await legC(batteryId)],
      ["946d", await legD(batteryId)],
    ];
    for (const [id, verdict] of verdicts) {
      probe.check(id, verdict === null, verdict ?? "ok");
    }
    if (existsSync(CHECK_VECTOR_PATH)) {
      await probe.leg("946e", legE);
    } else {
      console.log(RA_E_ABSENT);
    }
  } catch (error) {
    probe.fail("946-setup", errorText(error));
  } finally {
    if (IS_LOCAL) {
      if (forcedEbl10) {
        try {
          if (!restoreEbl10Deactivation(savedEbl10)) {
            probe.fail(
              "946-restore",
              `${MODEL} deactivated_at was not restored to its saved value`,
            );
          }
        } catch (error) {
          probe.fail("946-restore", `restore threw: ${errorText(error)}`);
        }
      }
      try {
        cleanup();
      } catch (error) {
        console.error(`cleanup failed: ${errorText(error)}`);
      }
    }
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-946 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
