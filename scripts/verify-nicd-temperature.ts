/**
 * EBATT-964 §8.A Runtime Acceptance — NiCd temperature derating, ageing and rating basis.
 *
 * Browser-free, same-origin probe. Against a Workers preview whose local D1 is migrated
 * through 0129:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nicd-temperature.ts   (or npm run verify -- nicd-temperature)
 *
 * Against https://ebatt.ai the operator supplies PROBE_COOKIE; the probe seeds nothing.
 *
 * Battery ids are read from D1 by manufacturer and model — never from `GET /api/v1/batteries`,
 * because the EverExceed NiCd cells are being withdrawn and may be absent from the list while
 * the calculate route still accepts their ids. Local reads use `runSqlite`; remote reads use
 * `npx wrangler d1 execute DB --remote` through `execFileSync`. An unreadable id fails the setup
 * leg loudly instead of silently skipping a leg.
 *
 * Legs:
 *   RA-964a  VRLA −10 °C, the frozen `governing-last-vrla-t-10C-m1.15` args → 200, frozen capacity.
 *   RA-964b  NiCd 20 °C, no product → 200, temperatureFactor 1, capacityRatingBasis.refTempC 20.
 *   RA-964c  EBL10, −10 °C, 0.5 kW 60 min → 200, temperatureFactor 1.515 ± 0.001, the Saft source
 *            note present, and no IEEE Std 485 / IEEE 485 Table 1 in notes or warnings.
 *   RA-964d  No product, 5 °C, 0.5 kW 300 min → 200, temperatureFactor 1.064 ± 0.001, the note
 *            names the unknown plate type.
 *   RA-964e  NiCd −25 °C → 400 validation_error naming the special electrolyte.
 *   RA-964f  GNC10 at 10 °C → 400 naming the sintered plate; the same request at 25 °C → 200.
 *   RA-964g  NiCd 25 °C, the frozen `governing-last-nicad-t25C-m1.15` args → 200, frozen capacity.
 *
 * HTTP-only legs assert stable substrings; this probe imports no `server-only` note constant.
 * `--seed-only` seeds the `ra964-` session fixture, reads it back, cleans up and exits.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|$)/.test(BASE_URL);
const MANUFACTURER = "EverExceed";
const EBL_MODEL = "EBL10";
const GNC_MODEL = "GNC10";
const USER_ID = "ra964-user";
const ORG_ID = "ra964-org";
const SESSION_ID = "ra964-session";
const LOCAL_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const COOKIE = IS_LOCAL ? LOCAL_COOKIE : process.env.PROBE_COOKIE;
const FIXTURE_PATH = "src/__tests__/calculations/fixtures/ieee485-frozen-lead-acid.json";
const VRLA_FIXTURE_ID = "governing-last-vrla-t-10C-m1.15";
const NICAD_FIXTURE_ID = "governing-last-nicad-t25C-m1.15";

/** Stable note/warning substrings; no `server-only` import in this probe. */
const DERATING_PREFIX = "Provisional temperature derating by discharge time";
const L_PLATE_PHRASE = "L-type pocket plate cells";
const UNKNOWN_PLATE_PHRASE = "most cautious of the L, M and H pocket plate types";
const IEEE_485 = "IEEE Std 485";
const IEEE_485_TABLE = "IEEE 485 Table 1";

type Json = Record<string, unknown>;

interface FrozenEntry {
  id: string;
  args: Json;
  headline: { requiredCellCapacity: number };
}

interface FrozenFixture {
  entries: FrozenEntry[];
}

const probe = createProbe("EBATT-964");

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteSql(): string {
  return `DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`;
}

/** Writes the `ra964-` session fixture the local HTTP legs authenticate with. */
export function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra964-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '964', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA964 probe workspace', ${sqlLit(USER_ID)});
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

/** `{ success, result|error }` — the envelope `src/lib/api/response.ts` ships. */
function resultOf(json: Json | null): Json {
  return (json?.result ?? {}) as Json;
}

function errorOf(json: Json | null): Json {
  return (json?.error ?? {}) as Json;
}

function notesOf(result: Json): string[] {
  return Array.isArray(result.complianceNotes)
    ? (result.complianceNotes as unknown[]).filter((n): n is string => typeof n === "string")
    : [];
}

function warningsOf(result: Json): string[] {
  return Array.isArray(result.warnings)
    ? (result.warnings as unknown[]).filter((n): n is string => typeof n === "string")
    : [];
}

function load(durationMinutes: number, powerKw: number): Json {
  return {
    id: 1,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime: 0,
    endTime: durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `RA-964 ${durationMinutes} min load`,
  };
}

function nicadBody(loads: Json[], temperature: number, extra: Json = {}): Json {
  return {
    loads,
    batteryType: "nicad",
    temperature,
    designMargin: 1.15,
    systemVoltage: 48,
    ...extra,
  };
}

/** The id of one EverExceed NiCd cell, read from D1 and never from the list endpoint. */
function cellId(model: string): number {
  const sql =
    `SELECT b.id AS id FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id ` +
    `WHERE m.name = ${sqlLit(MANUFACTURER)} AND b.model_name = ${sqlLit(model)} ` +
    `AND b.chemistry = ${sqlLit("NiCd")}`;
  if (IS_LOCAL) {
    const row = runSqlite(`${sql} LIMIT 1`)[0];
    const id = row ? Number(row.id) : 0;
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error(
        `${model} not found under ${MANUFACTURER} (NiCd) in local D1 — migration 0129 has not run`,
      );
    }
    return id;
  }
  const raw = execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "DB",
      "--remote",
      "--config",
      "wrangler.jsonc",
      "--json",
      "--command",
      `${sql} LIMIT 1`,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed: unknown = JSON.parse(raw);
  const batches = Array.isArray(parsed) ? parsed : [parsed];
  let id: unknown;
  for (const batch of batches) {
    if (batch && typeof batch === "object" && Array.isArray((batch as Json).results)) {
      const rows = (batch as Json).results as Json[];
      if (rows[0]) id = rows[0].id;
    }
  }
  if (typeof id !== "number" || id <= 0) {
    throw new Error(
      `remote D1 returned no ${model} id under ${MANUFACTURER} (NiCd): ${clip(raw)}`,
    );
  }
  return id;
}

function loadFixture(): FrozenFixture {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf-8")) as FrozenFixture;
}

function fixtureEntry(id: string): FrozenEntry {
  const entry = loadFixture().entries.find((e) => e.id === id);
  if (!entry) throw new Error(`fixture entry ${id} is missing from ${FIXTURE_PATH}`);
  return entry;
}

/** RA-964a: the frozen VRLA −10 °C request is byte-identical. */
async function legA(): Promise<string | null> {
  const entry = fixtureEntry(VRLA_FIXTURE_ID);
  const res = await postSizing(entry.args, "EBATT-964 RA-964a");
  const result = resultOf(res.json);
  const ok =
    res.status === 200 &&
    result.requiredCellCapacity === entry.headline.requiredCellCapacity;
  return ok
    ? null
    : `status=${res.status}, capacity=${clip(result.requiredCellCapacity)} ` +
        `(expected ${entry.headline.requiredCellCapacity}) — ${clip(res.text)}`;
}

/** RA-964b: NiCd at 20 °C is exactly factor 1 on the 20 °C basis. */
async function legB(): Promise<string | null> {
  const res = await postSizing(nicadBody([load(60, 0.5)], 20), "EBATT-964 RA-964b");
  const result = resultOf(res.json);
  const basis = (result.capacityRatingBasis ?? {}) as Json;
  const ok =
    res.status === 200 &&
    result.temperatureFactor === 1 &&
    basis.refTempC === 20;
  return ok
    ? null
    : `status=${res.status}, temperatureFactor=${clip(result.temperatureFactor)}, ` +
        `basis=${clip(basis)} — ${clip(res.text)}`;
}

/** RA-964c: EBL10 at −10 °C over 60 min is 1 ÷ 0.66 with the Saft source note. */
async function legC(batteryId: number): Promise<string | null> {
  const res = await postSizing(
    nicadBody([load(60, 0.5)], -10, { batteryId }),
    "EBATT-964 RA-964c",
  );
  const result = resultOf(res.json);
  const factor = Number(result.temperatureFactor);
  const noteText = notesOf(result).join("\n");
  const warningText = warningsOf(result).join("\n");
  const ok =
    res.status === 200 &&
    Number.isFinite(factor) &&
    Math.abs(factor - 1.515) <= 0.001 &&
    noteText.includes(DERATING_PREFIX) &&
    noteText.includes(L_PLATE_PHRASE) &&
    !noteText.includes(IEEE_485) &&
    !warningText.includes(IEEE_485) &&
    !noteText.includes(IEEE_485_TABLE) &&
    !warningText.includes(IEEE_485_TABLE);
  return ok
    ? null
    : `status=${res.status}, temperatureFactor=${clip(result.temperatureFactor)}, ` +
        `prefix=${noteText.includes(DERATING_PREFIX)}, lPlate=${noteText.includes(L_PLATE_PHRASE)} — ` +
        clip(res.text);
}

/** RA-964d: no product at 5 °C over 300 min is 1 ÷ 0.94 and says the plate type is unknown. */
async function legD(): Promise<string | null> {
  const res = await postSizing(nicadBody([load(300, 0.5)], 5), "EBATT-964 RA-964d");
  const result = resultOf(res.json);
  const factor = Number(result.temperatureFactor);
  const noteText = notesOf(result).join("\n");
  const ok =
    res.status === 200 &&
    Number.isFinite(factor) &&
    Math.abs(factor - 1.064) <= 0.001 &&
    noteText.includes(UNKNOWN_PLATE_PHRASE);
  return ok
    ? null
    : `status=${res.status}, temperatureFactor=${clip(result.temperatureFactor)}, ` +
        `unknownPlate=${noteText.includes(UNKNOWN_PLATE_PHRASE)} — ${clip(res.text)}`;
}

/** RA-964e: below −20 °C is refused with the special-electrolyte reason. */
async function legE(): Promise<string | null> {
  const res = await postSizing(nicadBody([load(60, 0.5)], -25), "EBATT-964 RA-964e");
  const error = errorOf(res.json);
  const message = typeof error.message === "string" ? error.message : "";
  const ok =
    res.status === 400 &&
    error.type === "validation_error" &&
    message.includes("special electrolyte");
  return ok
    ? null
    : `status=${res.status}, type=${clip(error.type)}, message=${clip(message)} — ${clip(res.text)}`;
}

/** RA-964f: a sintered GNC cell is refused at 10 °C and accepted at 25 °C. */
async function legF(gncId: number): Promise<string | null> {
  const cold = await postSizing(
    nicadBody([load(60, 0.5)], 10, { batteryId: gncId }),
    "EBATT-964 RA-964f cold",
  );
  const coldError = errorOf(cold.json);
  const coldMessage = typeof coldError.message === "string" ? coldError.message : "";
  const warm = await postSizing(
    nicadBody([load(60, 0.5)], 25, { batteryId: gncId }),
    "EBATT-964 RA-964f warm",
  );
  const ok =
    cold.status === 400 &&
    coldError.type === "validation_error" &&
    coldMessage.includes("sintered plate") &&
    warm.status === 200;
  return ok
    ? null
    : `cold status=${cold.status}, type=${clip(coldError.type)}, message=${clip(coldMessage)}, ` +
        `warm status=${warm.status} — ${clip(cold.text)}`;
}

/** RA-964g: the frozen NiCd 25 °C request still returns its frozen capacity. */
async function legG(): Promise<string | null> {
  const entry = fixtureEntry(NICAD_FIXTURE_ID);
  const res = await postSizing(entry.args, "EBATT-964 RA-964g");
  const result = resultOf(res.json);
  const ok =
    res.status === 200 &&
    result.requiredCellCapacity === entry.headline.requiredCellCapacity;
  return ok
    ? null
    : `status=${res.status}, capacity=${clip(result.requiredCellCapacity)} ` +
        `(expected ${entry.headline.requiredCellCapacity}) — ${clip(res.text)}`;
}

/** Seeds, reads the fixture back, cleans up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    seed();
    const sessions = countOf(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(
        `seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`,
      );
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
  try {
    if (COOKIE === undefined) {
      probe.fail(
        "964-setup",
        "PROBE_COOKIE is required against a remote BASE_URL; no session fixture is seeded there",
      );
      probe.finish();
      return;
    }
    if (IS_LOCAL) seed();
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-964 preview liveness",
    });
    const eblId = cellId(EBL_MODEL);
    const gncId = cellId(GNC_MODEL);
    await probe.leg("964a", legA);
    await probe.leg("964b", legB);
    await probe.leg("964c", () => legC(eblId));
    await probe.leg("964d", legD);
    await probe.leg("964e", legE);
    await probe.leg("964f", () => legF(gncId));
    await probe.leg("964g", legG);
  } catch (error) {
    probe.fail("964-setup", errorText(error));
  } finally {
    if (IS_LOCAL) {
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
    console.error(`FAIL  RA-964 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
