/**
 * EBATT-801 §8.A Runtime Acceptance — the EverExceed OPzS seed's read surface.
 *
 * Browser-free, against a Workers preview whose local D1 is migrated through 0107:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- opzs-seed
 *
 * Legs RA-801a–h: the seeded manufacturer/batteries (a), the discharge table (b), the two
 * mandated exclusions (c), the three printed designations and 22 NULLs (d), the 25 registry
 * products (e), the list route carrying the new fields (f), the detail route (g), and the exact
 * EverExceed battery total with its active/withdrawn split (h).
 *
 * The manufacturer-scoped queries are scoped to `chemistry = 'VLA'` (and the list route to
 * `chemistry=VLA`) because migration 0129 adds 160 EverExceed NiCd cells under the same
 * manufacturer (EBATT-932). RA-801h asserts the exact migration-seeded total — 223 = 25 OPzS +
 * 160 NiCd + 21 High Rate + 17 Deep Cycle Gel (migration 0136, EBATT-990) — and its active/withdrawn
 * split after EBATT-992's migration 0137: 63 active (25 OPzS + 21 High Rate + 17 Deep Cycle Gel) /
 * 160 withdrawn. Both sides are exact; the withdrawn leg must be the NiCd cells. It prints the
 * whole-preview active total as information; it does not gate on that total, because other runtime
 * legs seed their own fixture batteries (EBATT-932 plan F20).
 *
 * The probe seeds only its own `ra801-` session fixture (one user, personal organisation, owner
 * membership and session row), deletes it in a `finally`, and writes nothing else. It never
 * verifies a seeded catalogue row into existence: RA-801a fails when migration 0107 has not run.
 * `--seed-only` seeds, reads the session back, cleans up and exits — the CLAUDE.md pre-handoff
 * proof for a new §8.A probe, runnable without a preview.
 */
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const MANUFACTURER = "EverExceed";
const MODEL = "2TS030150";
/** The seeded user/organisation/session ids; fixed so a re-run replaces, never duplicates. */
const USER_ID = "ra801-user";
const ORG_ID = "ra801-org";
const SESSION_ID = "ra801-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
/** EBATT-932/990: the exact migration-seeded EverExceed battery total (25 OPzS + 160 NiCd + 21 High Rate + 17 Deep Cycle Gel). */
const EXPECTED_EVEREXCEED_BATTERIES = 223;
/** EBATT-992 A1: the 160 NiCd cells migration 0137 withdraws; they are the only EverExceed rows it stamps. */
const EXPECTED_NICD_WITHDRAWN = 160;
/** EBATT-992 A2: after migration 0137, the 63 still-offered EverExceed rows (25 OPzS + 21 High Rate + 17 Deep Cycle Gel). */
const EXPECTED_EVEREXCEED_ACTIVE = 63;

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-801");

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteSql(): string {
  return `DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`;
}

/** Writes the `ra801-` session fixture the two HTTP legs authenticate with. */
export function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra801-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '801', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA801 probe workspace', ${sqlLit(USER_ID)});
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

/** The seeded manufacturer id, or null when 0107 has not run. */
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
    { timeoutMs: TIMEOUT_MS, label: `EBATT-801 GET ${path}` },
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

/** RA-801a: the seeded manufacturer and its 25 batteries carry the C10 basis and tolerance. */
function legA(mfrId: number): void {
  const mfrCount = countOf(
    `SELECT COUNT(*) AS n FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)}`,
  );
  const rows = rowsOf(
    `SELECT id, model_name, chemistry, capacity_rate_hours, end_cell_voltage,
            capacity_ref_temp_c, capacity_tolerance_pct
     FROM batteries WHERE manufacturer_id = ${sqlInt(mfrId)} AND chemistry = 'VLA'
     ORDER BY model_name`,
  );
  const wrong = rows.filter(
    (r) =>
      r.chemistry !== "VLA" ||
      Number(r.capacity_rate_hours) !== 10 ||
      Number(r.end_cell_voltage) !== 1.8 ||
      Number(r.capacity_ref_temp_c) !== 20 ||
      Number(r.capacity_tolerance_pct) !== 5,
  );
  probe.check(
    "801a",
    mfrCount === 1 && rows.length === 25 && wrong.length === 0,
    `manufacturers(${MANUFACTURER})=${mfrCount}, batteries=${rows.length}, off-basis=${clip(wrong.map((r) => r.model_name))}`,
  );
}

/** RA-801b: the 2,698 printed discharge rows, and one pinned amp figure. */
function legB(mfrId: number): void {
  const total = countOf(
    `SELECT COUNT(*) AS n FROM discharge_rates dr
     JOIN batteries b ON dr.battery_id = b.id
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.chemistry = 'VLA'`,
  );
  const amps = countOf(
    `SELECT dr.amps AS n FROM discharge_rates dr
     JOIN batteries b ON dr.battery_id = b.id
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.model_name = ${sqlLit(MODEL)}
       AND dr.end_voltage_vpc = 1.8 AND dr.duration_minutes = 30`,
  );
  probe.check(
    "801b",
    total === 2698 && amps === 107,
    `discharge_rates=${total} (expected 2698), ${MODEL} 1.8 VPC / 30 min = ${amps} A (expected 107)`,
  );
}

/** RA-801c: no 1.67 VPC row anywhere; 6TS05250 keeps 180/300 min and no 240 min at 1.75 VPC. */
function legC(mfrId: number): void {
  const low = countOf(
    `SELECT COUNT(*) AS n FROM discharge_rates dr
     JOIN batteries b ON dr.battery_id = b.id
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.chemistry = 'VLA'
       AND dr.end_voltage_vpc = 1.67`,
  );
  const durations = rowsOf(
    `SELECT dr.duration_minutes AS d FROM discharge_rates dr
     JOIN batteries b ON dr.battery_id = b.id
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.model_name = '6TS05250'
       AND dr.end_voltage_vpc = 1.75 ORDER BY dr.duration_minutes`,
  ).map((r) => Number(r.d));
  const has = (m: number): boolean => durations.includes(m);
  probe.check(
    "801c",
    low === 0 && has(180) && has(300) && !has(240),
    `1.67 VPC rows=${low} (expected 0); 6TS05250 @1.75 VPC durations=[${durations.join(",")}] (need 180,300 and no 240)`,
  );
}

/** RA-801d: the three printed designations, and 22 rows with no designation. */
function legD(mfrId: number): void {
  const rows = rowsOf(
    `SELECT model_name, product_designation FROM batteries
     WHERE manufacturer_id = ${sqlInt(mfrId)} AND chemistry = 'VLA' ORDER BY model_name`,
  );
  const byModel = new Map(rows.map((r) => [String(r.model_name), r.product_designation]));
  const expected: Array<[string, string]> = [
    ["2TS030150", "3 OPzS 150"],
    ["12TS03150", "12V 3 OPzS 150"],
    ["2TS182250", "18 OPzS 2250"],
  ];
  const wrong = expected.filter(([model, designation]) => byModel.get(model) !== designation);
  const nulls = rows.filter((r) => r.product_designation === null).length;
  probe.check(
    "801d",
    wrong.length === 0 && nulls === 22,
    `designation mismatches=${clip(wrong)}, NULL designations=${nulls} (expected 22)`,
  );
}

/** RA-801e: one brand and 25 unreviewed, provenance-free registry products. */
function legE(mfrId: number): void {
  const brands = countOf(
    `SELECT COUNT(*) AS n FROM brands WHERE manufacturer_id = ${sqlInt(mfrId)}`,
  );
  const rows = rowsOf(
    `SELECT p.id AS product_id, b.id AS battery_id, p.category, p.review_status,
            p.data_vintage, p.source_citation
     FROM products p
     JOIN batteries b ON p.spec_table = 'batteries' AND p.spec_id = CAST(b.id AS TEXT)
     WHERE b.manufacturer_id = ${sqlInt(mfrId)} AND b.chemistry = 'VLA'`,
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
    "801e",
    brands === 1 && rows.length === 25 && wrong.length === 0,
    `brands=${brands} (expected 1), products=${rows.length} (expected 25), off-shape=${clip(wrong.map((r) => r.product_id))}`,
  );
}

/** RA-801f: the list route carries the new fields on the OPzS rows. */
async function legF(): Promise<void> {
  const list = await get(`/api/v1/batteries?manufacturer=${MANUFACTURER}&chemistry=VLA&limit=100`);
  const batteries = resultOf(list.json).batteries;
  const rows = Array.isArray(batteries) ? (batteries as Json[]) : [];
  const target = rows.find((r) => r.model_name === MODEL);
  const basis = (target?.rating_basis ?? null) as Json | null;
  const ok =
    list.status === 200 &&
    rows.length === 25 &&
    rows.every((r) => r.chemistry === "VLA") &&
    basis?.capacity_rate_hours === 10 &&
    basis?.end_cell_voltage === 1.8 &&
    basis?.capacity_ref_temp_c === 20 &&
    target?.product_designation === "3 OPzS 150" &&
    target?.capacity_tolerance_pct === 5;
  probe.check(
    "801f",
    ok,
    `status=${list.status}, rows=${rows.length}, ${MODEL}=${clip(target ?? null)} — ${clip(list.text)}`,
  );
}

/** RA-801g: the detail route's discharge table, and no 1.67 VPC key. */
async function legG(mfrId: number): Promise<void> {
  const id = countOf(
    `SELECT id AS n FROM batteries WHERE manufacturer_id = ${sqlInt(mfrId)} AND model_name = ${sqlLit(MODEL)}`,
  );
  const detail = await get(`/api/v1/batteries/${id}`);
  const rates = (resultOf(detail.json).discharge_rates ?? {}) as Json;
  const at18 = (rates["1.8"] ?? {}) as Json;
  const ok =
    detail.status === 200 &&
    id > 0 &&
    at18["30"] === 107 &&
    !hasOwn(rates, "1.67");
  probe.check(
    "801g",
    ok,
    `status=${detail.status}, id=${id}, discharge_rates["1.8"]["30"]=${clip(at18["30"])} (expected 107), 1.67 key=${hasOwn(rates, "1.67")} — ${clip(detail.text)}`,
  );
}

/**
 * RA-801h (EBATT-932, extended by EBATT-990 and tightened by EBATT-992 A1/A2): the exact
 * migration-seeded EverExceed total, 223 = 25 OPzS + 160 NiCd + 21 High Rate + 17 Deep Cycle Gel,
 * and its post-0137 split: 63 active / 160 withdrawn NiCd. Both counts are exact — after Sprint 2
 * the migration is on `main`, so 63 active is the only correct state and a bare "0 or 160" would
 * pass on a half-applied preview. The whole-preview active total is printed as information only:
 * other runtime legs seed their own fixture batteries into the same preview D1, so it is not a
 * migration-owned count.
 */
function legH(): void {
  const scoped = `FROM batteries b
      JOIN manufacturers m ON b.manufacturer_id = m.id
      WHERE m.name = ${sqlLit(MANUFACTURER)} AND b.tenant_id = 'ebatt'`;
  const total = countOf(`SELECT COUNT(*) AS n ${scoped}`);
  const active = countOf(`SELECT COUNT(*) AS n ${scoped} AND b.deactivated_at IS NULL`);
  const withdrawnNiCd = countOf(
    `SELECT COUNT(*) AS n ${scoped} AND b.chemistry = 'NiCd' AND b.deactivated_at IS NOT NULL`,
  );
  const previewTotal = countOf(
    `SELECT COUNT(*) AS n FROM batteries WHERE tenant_id = 'ebatt' AND deactivated_at IS NULL`,
  );
  console.log(`[§8.A] whole-preview active battery total (tenant ebatt, information only): ${previewTotal}`);
  probe.check(
    "801h",
    total === EXPECTED_EVEREXCEED_BATTERIES &&
      active === EXPECTED_EVEREXCEED_ACTIVE &&
      withdrawnNiCd === EXPECTED_NICD_WITHDRAWN &&
      active + withdrawnNiCd === total,
    `EverExceed batteries total=${total} (expected ${EXPECTED_EVEREXCEED_BATTERIES} = 25 OPzS + 160 NiCd + 21 High Rate + 17 Deep Cycle Gel), ` +
      `active=${active} (expected ${EXPECTED_EVEREXCEED_ACTIVE}), withdrawn NiCd=${withdrawnNiCd} (expected ${EXPECTED_NICD_WITHDRAWN}), ` +
      `whole-preview active total=${previewTotal}`,
  );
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
      probe.fail("801a", `manufacturer ${MANUFACTURER} not found — migration 0107 has not been applied`);
      probe.finish();
      return;
    }
    seed();
    legA(mfrId);
    legB(mfrId);
    legC(mfrId);
    legD(mfrId);
    legE(mfrId);
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-801 preview liveness",
    });
    try {
      await legF();
    } catch (error) {
      probe.fail("801f", `transport error: ${errorText(error)}`);
    }
    try {
      await legG(mfrId);
    } catch (error) {
      probe.fail("801g", `transport error: ${errorText(error)}`);
    }
    legH();
  } catch (error) {
    probe.fail("801-setup", errorText(error));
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
    console.error(`FAIL  RA-801 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
