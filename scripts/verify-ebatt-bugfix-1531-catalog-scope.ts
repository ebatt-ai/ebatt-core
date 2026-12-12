/**
 * EBATT-BUGFIX-1531 §8.A Runtime Acceptance — the battery catalogue honours the
 * tenant's catalog_scope (Kereru, `tenant_plus_global`, sees the eBatt catalogue).
 *
 * Browser-free. Runs against a real opennext/workerd preview (`npm run preview`,
 * BASE_URL defaults to http://localhost:8788) whose local D1 is migrated and
 * fixture-seeded (scripts/fixtures/test-tenant.sql seeds the `kereru` tenant row):
 *
 *   npm run verify -- ebatt-bugfix-1531-catalog-scope
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts`
 * `runSqlite`), own fixtures only:
 *   - manufacturer 15310000 and ONE ebatt battery 15310001 (12 V VRLA, 100 Ah) with
 *     three 1.75 Vpc discharge-rate rows. It is DELETED again in a `finally`, so it
 *     never enters another leg's candidate set (scripts/seed-ebatt-515-wh-per-kg-e2e.ts:4).
 *   - one ebatt-home admin user (id 1531e000-…, ra1531-admin@example.test). Its
 *     sessions are deleted first and the user is written with INSERT OR REPLACE, so
 *     reruns are idempotent. It completes one login token on the Kereru host (a
 *     kereru session, the EBATT-618 staff path) and one on the default host (an
 *     ebatt session), so both sides read as the same user.
 *   - that admin's `org_ebatt` `admin` membership (EBATT-651 §2), as a production
 *     ebatt-home admin has.
 *
 * Legs (each prints `PASS  RA-1531x` / `FAIL  RA-1531x`; exit 1 on any FAIL):
 *   RA-1531a  GET /api/v1/batteries on the Kereru host → 200; `total` equals the
 *             eBatt total plus Kereru's own active rows, and is > 0.
 *   RA-1531b  GET /api/v1/batteries/15310001 on the Kereru host → 200 with rates.
 *   RA-1531c  POST /api/v1/batteries/search { query: "EBATT1531" } on the Kereru
 *             host → 200, contains 15310001.
 *   RA-1531d  POST /api/v1/batteries/select (IEEE 485 auto-select) on the Kereru
 *             host with a requirement the fixture meets → 200, ≥ 1 candidate.
 *   RA-1531e  the same four calls on the default (eBatt) host → the same total,
 *             detail 200, the same search ids and the same candidate ids. For the
 *             eBatt tenant the SQL is byte-identical to the pre-fix SQL; the unit
 *             tests (queries-read-tenant.test.ts) pin that.
 *   RA-1531f  write paths as the Kereru admin: a batteries CSV import of the
 *             fixture's model at 999 Ah, then a discharge-rates CSV import for that
 *             model → the ebatt row and its rates are unchanged.
 *
 * Kereru-host requests use `node:http` `request()`, which transmits the given
 * `host` header (WHATWG fetch forbids setting it), as in the EBATT-618 probe.
 * Every request sends a user-agent and an x-forwarded-for and no `Origin` (see
 * scripts/verify-ebatt-618-staff-signin.ts for why). PROBE_TIMEOUT_MS bounds each
 * request; the leg file's timeout-minutes bounds the total.
 */
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-1531-probe", "x-forwarded-for": "127.0.0.1",
};
const NAME = SESSION_CONFIG.COOKIE_NAME;
const HTTP_OK = 200;
const HTTP_SERVER_ERROR = 500;
const TOKEN_BYTES = 32;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

const ADMIN = { id: "1531e000-0000-4000-8000-000000000001", email: "ra1531-admin@example.test" };
const MFR = { id: 15310000, name: "EBATT-1531 Fixture Co" };
const BATTERY = { id: 15310001, model: "EBATT1531-CATSCOPE-12V100", capacityAh: 100 };
const RATES = [[60, 60], [120, 34], [480, 10]] as const; // [minutes, amps] at 1.75 Vpc
const SELECT_BODY = {
  requiredCapacityAh: 90, systemVoltage: 12, chemistry: "VRLA", dischargeTimeMinutes: 60,
  endVoltagePerCell: 1.75, maxResults: 10,
};

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

function cleanupCatalogue(): void {
  runSqlite(`DELETE FROM discharge_rates WHERE battery_id IN
  (SELECT id FROM batteries WHERE manufacturer_id = ${MFR.id} OR model_name = ${lit(BATTERY.model)});
DELETE FROM batteries WHERE manufacturer_id = ${MFR.id} OR model_name = ${lit(BATTERY.model)};
DELETE FROM manufacturers WHERE id = ${MFR.id} OR name = '${MFR.name}';`);
}

function seedCatalogue(): void {
  cleanupCatalogue();
  const rates = RATES.map(([min, amps]) => `(${BATTERY.id}, 1.75, ${min}, ${amps})`).join(", ");
  runSqlite(`INSERT INTO manufacturers (id, name, country) VALUES (${MFR.id}, '${MFR.name}', 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count,
  nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id)
VALUES (${BATTERY.id}, ${MFR.id}, ${lit(BATTERY.model)}, 'EBATT-1531 RA', 'VRLA', 12.0, 6,
  ${BATTERY.capacityAh}, 30.0, 330, 173, 220, 10, 'ebatt');
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${rates};`);
}

/** Writes a fresh login token for the admin fixture and returns it. */
function issueToken(): string {
  const token = randomBytes(TOKEN_BYTES).toString("hex");
  runSqlite(`UPDATE users SET verification_token = ${lit(token)}, verification_expires = datetime('now', '+1 hour')
WHERE id = ${lit(ADMIN.id)}`);
  return token;
}

function seedUser(): void {
  runSqlite(`DELETE FROM memberships WHERE user_id = ${lit(ADMIN.id)};
DELETE FROM user_sessions WHERE user_id = ${lit(ADMIN.id)};
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${lit(ADMIN.id)}, ${lit(ADMIN.email)}, 1, 'example.test', 'business', 'RA', '1531', 'active', 'ebatt', 'admin');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(ADMIN.id)}, 'org_ebatt', 'admin', 'operator');`);
}

/** The fixture battery row and its rates, as the write leg compares them. */
function ebattSnapshot(): string {
  const row = runSqlite(`SELECT tenant_id, nominal_capacity_ah, updated_at FROM batteries WHERE id = ${BATTERY.id}`);
  const rates = runSqlite(`SELECT end_voltage_vpc, duration_minutes, amps FROM discharge_rates
WHERE battery_id = ${BATTERY.id} ORDER BY end_voltage_vpc, duration_minutes`);
  return JSON.stringify({ row, rates });
}

interface HostResponse { status: number; setCookie: string[]; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown; csv?: string; cookie?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

function prepare(opts: CallOptions): { payload: string | undefined; headers: Record<string, string> } {
  const payload = opts.csv ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = opts.csv === undefined ? "application/json" : "text/csv";
  if (opts.cookie) headers.cookie = opts.cookie;
  return { payload, headers };
}

/** A request with an explicit Host (null = the preview's own host via probeFetch). */
async function call(path: string, host: string | null, opts: CallOptions = {}): Promise<HostResponse> {
  const { payload, headers } = prepare(opts);
  const method = opts.method ?? "GET";
  if (host === null) {
    const r = await probeFetch(`${BASE_URL}${path}`, { method, body: payload, headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-1531 ${method} ${path}` });
    return { status: r.status, setCookie: r.headers.getSetCookie(), json: parseJson(r.text), raw: r.text };
  }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method,
      headers: { ...headers, host, connection: "close" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, setCookie: res.headers["set-cookie"] ?? [], json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-1531 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

async function signIn(host: string | null): Promise<string> {
  const done = await call("/api/auth/login/complete", host, { method: "POST", body: { token: issueToken() } });
  for (const c of done.setCookie) {
    const id = new RegExp(`(?:^|;\\s*)${NAME}=([^;]+)`).exec(c)?.[1];
    if (id && done.status === HTTP_OK) return `${NAME}=${id}`;
  }
  throw new Error(`login/complete on ${host ?? "default host"}: ${done.status} ${clip(done.raw)}`);
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

interface CatalogueView {
  listStatus: number; total: unknown; detailStatus: number; rateCount: number;
  searchStatus: number; searchIds: number[]; selectStatus: number; candidateIds: number[]; raw: string;
}
type Ranked = { battery?: { id?: number } };
const result = (r: HostResponse): Record<string, unknown> => (r.json?.result ?? {}) as Record<string, unknown>;

/** The four read surfaces, as one tenant sees them. */
async function view(host: string | null, cookie: string): Promise<CatalogueView> {
  const list = await call("/api/v1/batteries?limit=1", host, { cookie });
  const detail = await call(`/api/v1/batteries/${BATTERY.id}`, host, { cookie });
  const search = await call("/api/v1/batteries/search", host,
    { method: "POST", body: { query: "EBATT1531", page: 1, limit: 50 }, cookie });
  const select = await call("/api/v1/batteries/select", host, { method: "POST", body: SELECT_BODY, cookie });
  const sel = result(select);
  const ranked = [sel.recommendation, ...((sel.alternatives as unknown[] | undefined) ?? [])].filter(Boolean) as Ranked[];
  const rates = result(detail).discharge_rates as Record<string, Record<string, number>> | undefined;
  return {
    listStatus: list.status,
    total: (result(list).pagination as { total?: unknown } | undefined)?.total,
    detailStatus: detail.status,
    rateCount: Object.values(rates ?? {}).reduce((n, byDuration) => n + Object.keys(byDuration).length, 0),
    searchStatus: search.status,
    searchIds: ((result(search).batteries as { id: number }[] | undefined) ?? []).map((b) => b.id).sort((a, b) => a - b),
    selectStatus: select.status,
    candidateIds: ranked.map((r) => Number(r.battery?.id)).sort((a, b) => a - b),
    raw: [list, detail, search, select].filter((r) => r.status !== HTTP_OK).map((r) => clip(r.raw)).join(" | "),
  };
}

function kereruOwnActive(): number {
  return Number(runSqlite(`SELECT COUNT(*) AS n FROM batteries WHERE tenant_id = 'kereru' AND deactivated_at IS NULL`)[0]?.n ?? 0);
}

function readLegs(pb: CatalogueView, eb: CatalogueView): void {
  const expectedTotal = Number(eb.total) + kereruOwnActive();
  check("RA-1531a", pb.listStatus === HTTP_OK && Number(pb.total) > 0 && Number(pb.total) === expectedTotal,
    `Kereru list ${pb.listStatus} total=${String(pb.total)}; eBatt total=${String(eb.total)} + Kereru own=${expectedTotal - Number(eb.total)}`);
  check("RA-1531b", pb.detailStatus === HTTP_OK && pb.rateCount === RATES.length,
    `Kereru detail ${pb.detailStatus}, ${pb.rateCount} rate(s)` + (pb.detailStatus === HTTP_OK ? "" : `; ${pb.raw}`));
  check("RA-1531c", pb.searchStatus === HTTP_OK && pb.searchIds.includes(BATTERY.id),
    `Kereru search ${pb.searchStatus} ids=[${pb.searchIds.join(",")}]`);
  check("RA-1531d", pb.selectStatus === HTTP_OK && pb.candidateIds.length > 0,
    `Kereru select ${pb.selectStatus}, candidates=[${pb.candidateIds.join(",")}]` + (pb.selectStatus === HTTP_OK ? "" : `; ${pb.raw}`));
  const same = eb.listStatus === HTTP_OK && eb.detailStatus === HTTP_OK && eb.searchStatus === HTTP_OK &&
    eb.selectStatus === HTTP_OK && eb.searchIds.includes(BATTERY.id) && eb.candidateIds.length > 0 &&
    JSON.stringify(eb.searchIds) === JSON.stringify(pb.searchIds) &&
    JSON.stringify(eb.candidateIds) === JSON.stringify(pb.candidateIds);
  check("RA-1531e", same, `eBatt list ${eb.listStatus} total=${String(eb.total)}, detail ${eb.detailStatus}, ` +
    `search ids=[${eb.searchIds.join(",")}], candidates=[${eb.candidateIds.join(",")}]` + (same ? "" : `; ${eb.raw}`));
}

async function writeLeg(cookie: string): Promise<void> {
  const before = ebattSnapshot();
  const header = "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm";
  const batteries = await call("/api/v1/batteries/import?type=batteries", KERERU_HOST, { method: "POST", cookie,
    csv: `${header}\n${MFR.name},${BATTERY.model},VRLA,12,6,999,330,173,220\n` });
  const rates = await call("/api/v1/batteries/import?type=discharge_rates", KERERU_HOST, { method: "POST", cookie,
    csv: `model_name,end_voltage_vpc,duration_minutes,amps\n${BATTERY.model},1.75,60,999\n` });
  const after = ebattSnapshot();
  const others = runSqlite(`SELECT tenant_id AS t FROM batteries WHERE model_name = ${lit(BATTERY.model)} AND id <> ${BATTERY.id}`)
    .map((r) => String(r.t));
  const ok = after === before && others.every((t) => t === "kereru");
  check("RA-1531f", ok, `batteries import ${batteries.status}, discharge_rates import ${rates.status} ` +
    `(5xx: ${batteries.status >= HTTP_SERVER_ERROR || rates.status >= HTTP_SERVER_ERROR}); ebatt row+rates unchanged=${after === before}; ` +
    `other rows with the model: [${others.join(",")}]` + (ok ? "" : `; before ${clip(before)} after ${clip(after)}`));
}

async function main(): Promise<void> {
  seedUser();
  seedCatalogue();
  try {
    console.log(`EBATT-1531 seeded battery ${BATTERY.id} and admin ${ADMIN.email}; BASE_URL=${BASE_URL}`);
    const kereru = await signIn(KERERU_HOST);
    const ebatt = await signIn(null);
    readLegs(await view(KERERU_HOST, kereru), await view(null, ebatt));
    await writeLeg(kereru);
  } finally {
    cleanupCatalogue();
  }
  if (failures.length > 0) {
    console.error(`EBATT-1531: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-1531: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-1531 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
