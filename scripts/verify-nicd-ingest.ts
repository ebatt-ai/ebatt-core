/**
 * EBATT-932 §8.A Runtime Acceptance (final sprint) — the EverExceed NiCd seed's catalogue
 * and sizing surface.
 *
 * Browser-free, against a Workers preview whose local D1 is migrated through 0129:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- nicd-ingest
 *
 * Legs RA-932a–h: the 160 seeded NiCd cells and their NULL rating basis (a); the 7,320 printed
 * discharge rows and EBL10 1.00 V / 1 min = 15 A (b); the six excluded models, the audited
 * removals and GNZ800 1.00 V / 30 min absent with EBL10 1.14 V / 90 min present (c); the 160
 * `prd_bat_` products and one brand (d); GET /api/v1/batteries?manufacturer=EverExceed&chemistry=NiCd
 * = 160 total with rating_basis null (e); the detail route's printed table (f); the frozen NiCd
 * sizing answer (g); and the same answer with the seeded EBL10 `batteryId` (h).
 *
 * The list leg scopes `manufacturer=EverExceed` because scripts/seed-ebatt-522-design-life-
 * unranked-e2e.ts inserts four active NiCd fixtures under another manufacturer into the preview
 * D1; the unscoped count is printed as information only (EBATT-932 plan C10 / R13).
 *
 * EBATT-992 (migration 0137) withdraws the 160 NiCd rows from the list. So leg RA-932e — the one
 * list-backed leg — runs on a forced input: the probe saves their `deactivated_at`, clears it for
 * that leg, and restores the exact prior values in `finally`; a mismatch records a `932-restore`
 * FAIL. On a preview without 0137 the save/update/restore are no-ops (all 160 are already active).
 * Every other leg reads D1 or the by-id route, which do not filter, and needs no forcing.
 *
 * The probe seeds only its own `ra932-` session fixture (one user, personal organisation, owner
 * membership and session row), deletes it in a `finally` (usage_events first), and writes nothing
 * else. It never verifies a seeded catalogue row into existence: RA-932a fails when migrations
 * 0107/0129 have not run. `--seed-only` seeds, reads the session back, cleans up and exits — the
 * CLAUDE.md pre-handoff proof for a new §8.A probe, runnable without a preview.
 */
import { readFileSync } from "node:fs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { EXCLUDED_MODELS, EXCLUDED_VALUES } from "./lib/nicd-seed";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const MANUFACTURER = "EverExceed";
const MODEL = "EBL10";
/** The seeded user/organisation/session ids; fixed so a re-run replaces, never duplicates. */
const USER_ID = "ra932-user";
const ORG_ID = "ra932-org";
const SESSION_ID = "ra932-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const EXPECTED_BATTERIES = 160;
const EXPECTED_DISCHARGE = 7320;
const FIXTURE_PATH = "src/__tests__/calculations/fixtures/ieee485-frozen-lead-acid.json";
const FIXTURE_ID = "governing-last-nicad-t25C-m1.15";
const IEEE_1115_NOTE = "IEEE Std 1115";

type Json = Record<string, unknown>;

interface FrozenEntry {
  id: string;
  args: Record<string, unknown>;
  headline: { requiredCellCapacity: number };
}

interface FrozenFixture {
  entries: FrozenEntry[];
}

const probe = createProbe("EBATT-932");

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteSql(): string {
  return `DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`;
}

/** Writes the `ra932-` session fixture the HTTP legs authenticate with. */
export function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra932-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '932', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA932 probe workspace', ${sqlLit(USER_ID)});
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

/** `SELECT … AS n` → number; a missing row reads as 0 (never NaN). */
function countOf(sql: string): number {
  const row = runSqlite(sql)[0];
  return row ? Number(row.n) : 0;
}

function rowsOf(sql: string): Json[] {
  return runSqlite(sql) as Json[];
}

/** The seeded manufacturer id, or null when neither seed migration has run. */
function manufacturerId(): number | null {
  const row = runSqlite(
    `SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)}`,
  )[0];
  return row ? Number(row.id) : null;
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null; // a non-JSON body is reported in the leg's detail
  }
}

async function get(path: string): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: COOKIE } },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-932 GET ${path}` },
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
      headers: { cookie: COOKIE, "content-type": "application/json" },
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

/** `Object.hasOwn` is ES2022; the repo compiles to ES2017. */
const hasOwn = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

/** The EBL10 id under the seeded manufacturer, or 0 when the seed has not run. */
function ebl10Id(mfrId: number): number {
  return countOf(
    `SELECT id AS n FROM batteries
     WHERE manufacturer_id = ${sqlInt(mfrId)} AND model_name = ${sqlLit(MODEL)}`,
  );
}

/** One EverExceed NiCd row's saved withdrawal state (EBATT-992 Sprint 1). */
interface DeactivationRow {
  id: number;
  deactivated_at: number | null;
}

/** The EverExceed + NiCd scope every forced-reactivation statement uses. */
function everExceedNicdScope(): string {
  return `manufacturer_id = (SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})
     AND chemistry = 'NiCd'`;
}

/** Reads the current `deactivated_at` of every EverExceed NiCd row. */
function saveEverExceedNicdDeactivation(): DeactivationRow[] {
  return rowsOf(
    `SELECT id, deactivated_at FROM batteries WHERE ${everExceedNicdScope()} ORDER BY id`,
  ).map((row) => ({
    id: Number(row.id),
    deactivated_at: row.deactivated_at === null ? null : Number(row.deactivated_at),
  }));
}

/**
 * EBATT-992 A2: saves the rows, then clears `deactivated_at` so leg RA-932e's list read sees the
 * 160 rows both before migration 0137 and after it. Returns the saved values for the exact restore.
 */
function forceEverExceedNicdActive(): DeactivationRow[] {
  const saved = saveEverExceedNicdDeactivation();
  runSqlite(
    `UPDATE batteries SET deactivated_at = NULL WHERE ${everExceedNicdScope()}
       AND deactivated_at IS NOT NULL;`,
  );
  return saved;
}

/** Restores each saved value exactly: NULL when it was NULL, else its timestamp. */
function restoreEverExceedNicdDeactivation(saved: DeactivationRow[]): void {
  const statements = saved
    .map((row) => {
      const value = row.deactivated_at === null ? "NULL" : sqlInt(row.deactivated_at);
      return `UPDATE batteries SET deactivated_at = ${value} WHERE id = ${sqlInt(row.id)};`;
    })
    .join("\n");
  if (statements !== "") runSqlite(statements);
}

/** True when every saved row re-reads its exact saved value. */
function restoreVerified(saved: DeactivationRow[]): boolean {
  if (saved.length === 0) return true;
  const ids = saved.map((row) => sqlInt(row.id)).join(", ");
  const current = new Map(
    rowsOf(`SELECT id, deactivated_at FROM batteries WHERE id IN (${ids})`).map((row) => [
      Number(row.id),
      row.deactivated_at === null ? null : Number(row.deactivated_at),
    ]),
  );
  return saved.every((row) => current.get(row.id) === row.deactivated_at);
}

/** RA-932a: the 160 NiCd batteries, NULL basis, and the five printed range counts. */
function legA(mfrId: number): void {
  const mfrCount = countOf(
    `SELECT COUNT(*) AS n FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)}`,
  );
  const rows = rowsOf(
    `SELECT model_name, product_range, capacity_rate_hours, end_cell_voltage,
            capacity_ref_temp_c, capacity_tolerance_pct, product_designation
     FROM batteries WHERE manufacturer_id = ${sqlInt(mfrId)} AND chemistry = 'NiCd'
     ORDER BY model_name`,
  );
  const offBasis = rows.filter(
    (r) =>
      r.capacity_rate_hours !== null ||
      r.end_cell_voltage !== null ||
      r.capacity_ref_temp_c !== null ||
      r.capacity_tolerance_pct !== null ||
      r.product_designation !== null,
  );
  const ranges = new Map<string, number>();
  for (const row of rows) {
    const name = String(row.product_range);
    ranges.set(name, (ranges.get(name) ?? 0) + 1);
  }
  const expectedRanges: Array<[string, number]> = [
    ["EBL Range", 88],
    ["GNC Series", 16],
    ["GNG Series", 15],
    ["GNZ Series", 18],
    ["GN Series", 23],
  ];
  const wrongRanges = expectedRanges.filter(([name, count]) => ranges.get(name) !== count);
  const unexpectedRanges = [...ranges.keys()].filter(
    (name) => !expectedRanges.some(([expected]) => expected === name),
  );
  const summary = [...ranges.entries()].map(([name, count]) => `${name}:${count}`).join(", ");
  probe.check(
    "932a",
    mfrCount === 1 &&
      rows.length === EXPECTED_BATTERIES &&
      offBasis.length === 0 &&
      wrongRanges.length === 0 &&
      unexpectedRanges.length === 0,
    `manufacturers(${MANUFACTURER})=${mfrCount}, NiCd batteries=${rows.length} (expected ${EXPECTED_BATTERIES}), ` +
      `off-basis=${clip(offBasis.map((r) => r.model_name))}, ranges=[${summary}] ` +
      `(need EBL Range 88, GNC 16, GNG 15, GNZ 18, GN 23), unexpected=${clip(unexpectedRanges)}`,
  );
}

/** RA-932b: the 7,320 printed discharge rows, one pinned amp figure and the duration set. */
function legB(mfrId: number): void {
  const joined = `FROM discharge_rates dr JOIN batteries b ON dr.battery_id = b.id
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.chemistry = 'NiCd'`;
  const total = countOf(`SELECT COUNT(*) AS n ${joined}`);
  const amps = countOf(
    `SELECT dr.amps AS n ${joined} AND b.model_name = ${sqlLit(MODEL)}
       AND dr.end_voltage_vpc = 1.0 AND dr.duration_minutes = 1`,
  );
  const short = countOf(`SELECT COUNT(*) AS n ${joined} AND dr.duration_minutes < 1`);
  const durations = countOf(`SELECT COUNT(DISTINCT dr.duration_minutes) AS n ${joined}`);
  probe.check(
    "932b",
    total === EXPECTED_DISCHARGE && amps === 15 && short === 0 && durations === 14,
    `discharge_rates=${total} (expected ${EXPECTED_DISCHARGE}), ${MODEL} 1.0 VPC / 1 min = ${amps} A ` +
      `(expected 15), durations<1=${short} (expected 0), distinct durations=${durations} (expected 14)`,
  );
}

/** RA-932c: the six excluded models and the audited removals absent; one retained value present. */
function legC(mfrId: number): void {
  const modelList = EXCLUDED_MODELS.map((model) => sqlLit(model)).join(", ");
  const excludedModels = countOf(
    `SELECT COUNT(*) AS n FROM batteries
     WHERE manufacturer_id = ${sqlInt(mfrId)} AND model_name IN (${modelList})`,
  );
  const valueClauses = EXCLUDED_VALUES.map((key) => {
    const [model, voltage, duration] = key.split("|");
    // 1.05 V is a real, not an integer; the values come from the seed's own constant list.
    return `(b.model_name = ${sqlLit(model)} AND dr.end_voltage_vpc = ${String(Number(voltage))} ` +
      `AND dr.duration_minutes = ${sqlInt(Number(duration))})`;
  }).join(" OR ");
  const removed = countOf(
    `SELECT COUNT(*) AS n FROM discharge_rates dr JOIN batteries b ON dr.battery_id = b.id
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND (${valueClauses})`,
  );
  const present = countOf(
    `SELECT COUNT(*) AS n FROM discharge_rates dr JOIN batteries b ON dr.battery_id = b.id
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.model_name = ${sqlLit(MODEL)}
       AND dr.end_voltage_vpc = 1.14 AND dr.duration_minutes = 90`,
  );
  probe.check(
    "932c",
    excludedModels === 0 && removed === 0 && present === 1,
    `excluded models=${excludedModels} (expected 0), audited removals=${removed} ` +
      `(expected 0 for ${EXCLUDED_VALUES.length} keys incl. GNZ800 1.00 V / 30 min), ` +
      `${MODEL} 1.14 VPC / 90 min rows=${present} (expected 1)`,
  );
}

/** RA-932d: one brand and 160 unreviewed, provenance-free registry products. */
function legD(mfrId: number): void {
  const brands = countOf(
    `SELECT COUNT(*) AS n FROM brands WHERE manufacturer_id = ${sqlInt(mfrId)}`,
  );
  const rows = rowsOf(
    `SELECT p.id AS product_id, b.id AS battery_id, p.category, p.review_status,
            p.data_vintage, p.source_citation
     FROM products p
     JOIN batteries b ON p.spec_table = 'batteries' AND p.spec_id = CAST(b.id AS TEXT)
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.chemistry = 'NiCd'`,
  );
  const wrong = rows.filter(
    (r) =>
      r.product_id !== `prd_bat_${String(r.battery_id)}` ||
      r.category !== "battery" ||
      r.review_status !== "unreviewed" ||
      r.data_vintage !== null ||
      r.source_citation !== null,
  );
  probe.check(
    "932d",
    brands === 1 && rows.length === EXPECTED_BATTERIES && wrong.length === 0,
    `brands=${brands} (expected 1), NiCd products=${rows.length} (expected ${EXPECTED_BATTERIES}), ` +
      `off-shape=${clip(wrong.map((r) => r.product_id))}`,
  );
}

/** RA-932e: the list route returns the 160 EverExceed NiCd rows with a NULL basis. */
async function legE(): Promise<void> {
  const list = await get(
    `/api/v1/batteries?manufacturer=${MANUFACTURER}&chemistry=NiCd&limit=100`,
  );
  const result = resultOf(list.json);
  const pagination = (result.pagination ?? {}) as Json;
  const batteries = Array.isArray(result.batteries) ? (result.batteries as Json[]) : [];
  const bad = batteries.filter((r) => r.chemistry !== "NiCd" || r.rating_basis !== null);
  const unscoped = countOf(
    `SELECT COUNT(*) AS n FROM batteries
     WHERE chemistry = 'NiCd' AND tenant_id = 'ebatt' AND deactivated_at IS NULL`,
  );
  console.log(
    `[§8.A] unscoped active NiCd batteries on the preview (information only, EBATT-522 fixtures may add 4): ${unscoped}`,
  );
  probe.check(
    "932e",
    list.status === 200 &&
      Number(pagination.total) === EXPECTED_BATTERIES &&
      batteries.length === 100 &&
      bad.length === 0,
    `status=${list.status}, total=${clip(pagination.total)} (expected ${EXPECTED_BATTERIES}), ` +
      `rows=${batteries.length} (expected 100), first bad row=${clip(bad[0] ?? null)} — ${clip(list.text)}`,
  );
}

/** RA-932f: the detail route's printed table, including the audited 1.05 V / 90 min removal. */
async function legF(mfrId: number): Promise<void> {
  const id = ebl10Id(mfrId);
  const detail = await get(`/api/v1/batteries/${id}`);
  const result = resultOf(detail.json);
  // The detail payload nests the battery fields under `battery` (src/lib/batteries/queries.ts
  // getBatteryById → { battery, discharge_rates }).
  const battery = (result.battery ?? {}) as Json;
  const rates = (result.discharge_rates ?? {}) as Json;
  const at1 = (rates["1"] ?? {}) as Json;
  const at105 = (rates["1.05"] ?? {}) as Json;
  probe.check(
    "932f",
    detail.status === 200 &&
      id > 0 &&
      battery.chemistry === "NiCd" &&
      at1["1"] === 15 &&
      !hasOwn(at105, "90") &&
      at105["60"] === 6.67,
    `status=${detail.status}, id=${id}, chemistry=${clip(battery.chemistry)} (expected NiCd), ` +
      `discharge_rates["1"]["1"]=${clip(at1["1"])} (expected 15), ` +
      `has 1.05/90=${hasOwn(at105, "90")} (expected false), 1.05/60=${clip(at105["60"])} (expected 6.67) ` +
      `— ${clip(detail.text)}`,
  );
}

/** RA-932g: the frozen NiCd sizing answer and its IEEE Std 1115 note. */
async function legG(entry: FrozenEntry | undefined): Promise<void> {
  if (!entry) {
    probe.fail("932g", `fixture entry ${FIXTURE_ID} is missing from ${FIXTURE_PATH}`);
    return;
  }
  const res = await postSizing(entry.args, "EBATT-932 NiCd sizing");
  const result = resultOf(res.json);
  const notes = Array.isArray(result.complianceNotes) ? (result.complianceNotes as unknown[]) : [];
  const has1115 = notes.some((note) => typeof note === "string" && note.includes(IEEE_1115_NOTE));
  probe.check(
    "932g",
    res.status === 200 &&
      result.requiredCellCapacity === entry.headline.requiredCellCapacity &&
      has1115,
    `status=${res.status}, requiredCellCapacity=${clip(result.requiredCellCapacity)} ` +
      `(expected ${entry.headline.requiredCellCapacity}), IEEE 1115 note=${has1115} — ${clip(res.text)}`,
  );
}

/** RA-932h: the seeded EBL10 batteryId does not move the answer (Gate 1 refuses a NiCd curve). */
async function legH(mfrId: number, entry: FrozenEntry | undefined): Promise<void> {
  if (!entry) {
    probe.fail("932h", `fixture entry ${FIXTURE_ID} is missing from ${FIXTURE_PATH}`);
    return;
  }
  const id = ebl10Id(mfrId);
  const res = await postSizing(
    { ...entry.args, batteryId: id },
    "EBATT-932 NiCd sizing with the seeded EBL10 batteryId",
  );
  const result = resultOf(res.json);
  probe.check(
    "932h",
    res.status === 200 && id > 0 && result.requiredCellCapacity === entry.headline.requiredCellCapacity,
    `status=${res.status}, batteryId=${id}, requiredCellCapacity=${clip(result.requiredCellCapacity)} ` +
      `(expected ${entry.headline.requiredCellCapacity}, unchanged) — ${clip(res.text)}`,
  );
}

function loadFixture(): FrozenFixture {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf-8")) as FrozenFixture;
}

/** D-S6-4: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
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
  try {
    const mfrId = manufacturerId();
    if (mfrId === null) {
      probe.fail("932a", `manufacturer ${MANUFACTURER} not found — migrations 0107/0129 have not been applied`);
      probe.finish();
      return;
    }
    const fixture = loadFixture();
    const entry = fixture.entries.find((e) => e.id === FIXTURE_ID);
    seed();
    legA(mfrId);
    legB(mfrId);
    legC(mfrId);
    legD(mfrId);
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-932 preview liveness",
    });
    // EBATT-992 A2: RA-932e is the only list-backed leg, so force the 160 rows active for it and
    // restore their exact prior deactivated_at values in `finally`, even when the leg throws.
    const savedDeactivation = forceEverExceedNicdActive();
    try {
      await legE();
    } catch (error) {
      probe.fail("932e", `transport error: ${errorText(error)}`);
    } finally {
      try {
        restoreEverExceedNicdDeactivation(savedDeactivation);
        if (!restoreVerified(savedDeactivation)) {
          probe.fail(
            "932-restore",
            `deactivated_at was not restored to its saved value for all ${savedDeactivation.length} EverExceed NiCd rows`,
          );
        }
      } catch (error) {
        probe.fail("932-restore", `restore threw: ${errorText(error)}`);
      }
    }
    try {
      await legF(mfrId);
    } catch (error) {
      probe.fail("932f", `transport error: ${errorText(error)}`);
    }
    try {
      await legG(entry);
    } catch (error) {
      probe.fail("932g", `transport error: ${errorText(error)}`);
    }
    try {
      await legH(mfrId, entry);
    } catch (error) {
      probe.fail("932h", `transport error: ${errorText(error)}`);
    }
  } catch (error) {
    probe.fail("932-setup", errorText(error));
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-932 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
