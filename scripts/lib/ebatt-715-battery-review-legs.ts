/**
 * EBATT-715 §8.A (FINAL sprint) fixture, tables and legs RA-715a–h, used only by
 * scripts/verify-battery-review-status.ts. Split out only to keep that probe under the file-length
 * cap (precedent: scripts/lib/ebatt-548-battery-search-legs.ts:1-8).
 *
 * Each leg returns `null` on pass or the reason string; the probe records them with
 * `probe.leg`, so a throw becomes that leg's FAIL. RA-715h is a `Verdict` because its
 * `baseline=N` detail must stay visible on a pass. `seedOnlyCheck` is D-S6-4: it seeds, reads the
 * fixture back, cleans up and records no leg.
 */
import { sqlInt, sqlLit } from "./probe-sql";
import { probeFetch } from "./probe-fetch";
import { runSqlite } from "./local-d1-sqlite";
import { REVIEW_GUARD_MESSAGES } from "../../src/lib/catalogue-review/types";
import { brandsFromManufacturersSql, productsFromBatteriesSql } from "../../src/lib/products/registry-writer";

const MANUFACTURER_ID = 7150000;
const MANUFACTURER = "EBATT-715 Fixture Co";
const F1_ID = 7150001;
const F1_MODEL = "EBATT715-12V150";
const F2_MODEL = "EBATT715-12V200";
const BYSTANDER_ID = 7150002;
const BYSTANDER_MODEL = "EBATT715-12V050";
const PRODUCT_F1 = "prd_bat_7150001";
/** A7: six rows over both end-voltage columns; a lower end voltage buys more amps (DR-MON-002). */
const RATES = [[1.75, 60, 100], [1.75, 120, 60], [1.75, 240, 35], [1.8, 60, 90], [1.8, 120, 55], [1.8, 240, 32]] as const;
/** The same table with one current changed by −1 %; both monotonicity axes still hold. */
const CHANGED_RATES: readonly (readonly number[])[] = [[1.75, 60, 99], ...RATES.slice(1)];

type Json = Record<string, unknown>;
interface Resp { status: number; raw: string; json: Json | null }
type Verdict = string | null;

/** What the probe hands this module: its target, its operator session and the raw-raise value. */
export interface ProbeContext {
  baseUrl: string;
  timeoutMs: number;
  cookie: string;
  operatorId: string;
  operatorEmail: string;
  /** The cookie value; the seeded `user_sessions.id` must be exactly this. */
  operatorSession: string;
  /** Never inline the literal: review-record-writers.test.ts rule 3 forbids the assignment. */
  raisedStatus: string;
  evidence: { title: string; documentDate: string; sourceUrl: string };
}

export interface FixtureCheck { ok: boolean; detail: string }

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text === undefined ? "undefined" : text.length > 300 ? `${text.slice(0, 300)}…` : text;
};
const scalar = (sql: string): string | null => {
  const value = Object.values(runSqlite(sql)[0] ?? {})[0];
  return value === null || value === undefined ? null : String(value);
};
const resultOf = (response: Resp): Json => (response.json?.result ?? {}) as Json;
const errorMessage = (response: Resp): string => {
  const error = response.json?.error as Json | undefined;
  return typeof error?.message === "string" ? error.message : "";
};

const dischargeCsv = (rows: readonly (readonly number[])[]): string =>
  ["model_name,end_voltage_vpc,duration_minutes,amps", ...rows.map((r) => `${F1_MODEL},${r[0]},${r[1]},${r[2]}`)].join("\n");

/** F1's nameplate unchanged with its basis stated, plus F2 (new; its review_status cell is ignored). */
function batteriesCsv(): string {
  const header = "manufacturer,model_name,product_range,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,weight_kg,length_mm,width_mm,height_mm,design_life_years,capacity_rate_hours,end_cell_voltage,capacity_ref_temp_c,review_status";
  const f1 = `${MANUFACTURER},${F1_MODEL},EBATT715,VRLA,12,6,150,55.5,330,171,220,10,10,1.8,25,`;
  const f2 = `${MANUFACTURER},${F2_MODEL},EBATT715,VRLA,12,6,200,70.5,330,171,220,10,,,,verified`;
  return [header, f1, f2].join("\n");
}

/** `{1.75: {60: amps}}` → sorted `[end_voltage_vpc, duration_minutes, amps]` tuples. */
function tuples(rates: Json): number[][] {
  const out: number[][] = [];
  for (const [volts, byDuration] of Object.entries(rates as Record<string, Record<string, number>>)) {
    for (const [minutes, amps] of Object.entries(byDuration)) out.push([Number(volts), Number(minutes), Number(amps)]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** A copy of the attested values without the three basis columns (A6). */
function withoutBasis(attested: Json): Json {
  const copy: Json = { ...attested };
  delete copy.capacity_rate_hours;
  delete copy.end_cell_voltage;
  delete copy.capacity_ref_temp_c;
  return copy;
}

/** A raw UPDATE expected to raise `REVIEW_GUARD_MESSAGES.raise`; null when it did. */
function rawUpdateRefused(sql: string): string | null {
  try {
    runSqlite(sql);
    return "the raw UPDATE was accepted";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes(REVIEW_GUARD_MESSAGES.raise) ? null : `aborted with "${message}"`;
  }
}

export function createBatteryReviewFixture(ctx: ProbeContext) {
  /** One same-origin request through the bounded helper; cookie or bearer, never both. */
  async function request(path: string, init: { method?: string; body?: string; contentType?: string } = {}): Promise<Resp> {
    const headers: Record<string, string> = {};
    if (init.contentType) headers["content-type"] = init.contentType;
    headers.cookie = ctx.cookie;
    const method = init.method ?? "GET";
    const response = await probeFetch(`${ctx.baseUrl}${path}`, { method, body: init.body, headers }, { timeoutMs: ctx.timeoutMs, label: `EBATT-715 ${method} ${path}` });
    let json: Json | null = null;
    try {
      json = JSON.parse(response.text) as Json;
    } catch {
      json = null;
    }
    return { status: response.status, raw: response.text, json };
  }

  /** A row's review history (newest first) plus its current row; throws unless the GET is 200. */
  async function history(id: string): Promise<{ count: number; newest: Json | null; current: Json | null }> {
    const response = await request(`/api/v1/admin/catalogue/reviews?table=batteries&id=${encodeURIComponent(id)}`);
    if (response.status !== 200) throw new Error(`history ${id}: status ${response.status} ${clip(response.raw)}`);
    const result = resultOf(response);
    const records = Array.isArray(result.records) ? (result.records as Json[]) : [];
    return { count: records.length, newest: records[0] ?? null, current: (result.current ?? null) as Json | null };
  }

  /** A product's review_status, or null when the product route does not answer 200. */
  async function productStatus(id: string): Promise<string | null> {
    const response = await request(`/api/v1/products/${id}`);
    if (response.status !== 200) return null;
    const product = (resultOf(response).product ?? {}) as Json;
    return product.review_status === undefined ? null : String(product.review_status);
  }

  /** F1's stored row and discharge table through the battery route. */
  async function readFixture(): Promise<{ battery: Json; rates: Json }> {
    const response = await request(`/api/v1/batteries/${F1_ID}`);
    if (response.status !== 200) throw new Error(`battery ${F1_ID}: status ${response.status} ${clip(response.raw)}`);
    const result = resultOf(response);
    return { battery: (result.battery ?? {}) as Json, rates: (result.discharge_rates ?? {}) as Json };
  }

  /** The §4.4 review body: one row, verified, its 15 attested values and the table it was shown. */
  function reviewBody(attested: unknown, rows: number[][]): string {
    return JSON.stringify({
      table: "batteries",
      status: "verified",
      rows: [{ id: String(F1_ID), attested, sets: { discharge_rates: rows } }],
      evidence: ctx.evidence,
      note: "RA-715 probe",
    });
  }

  /** Deletes every fixture this probe writes, in FK-safe order. Runs before seeding and in `finally`. */
  function cleanup(): void {
    runSqlite(`DELETE FROM products WHERE spec_table = 'batteries'
  AND spec_id IN (SELECT CAST(id AS TEXT) FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)});
DELETE FROM brands WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)};
DELETE FROM discharge_rates WHERE battery_id IN (SELECT id FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)});
DELETE FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER)};
DELETE FROM memberships WHERE user_id = ${sqlLit(ctx.operatorId)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(ctx.operatorId)};
DELETE FROM users WHERE id = ${sqlLit(ctx.operatorId)};`);
  }

  /** Seeds F1 (six-rate table), the bystander battery, the operator admin, their products and brand. */
  function seed(): void {
    cleanup();
    const user = `(${sqlLit(ctx.operatorId)}, ${sqlLit(ctx.operatorEmail)}, 1, 'example.test', 'business', 'RA715', 'probe', 'active', 'ebatt', 'admin')`;
    const session = `(${sqlLit(ctx.operatorSession)}, ${sqlLit(ctx.operatorId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1)`;
    const battery = (id: number, model: string, ah: number, kg: number): string =>
      `(${sqlInt(id)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(model)}, 'EBATT715', 'VRLA', 12.0, 6, ${ah.toFixed(1)}, ${kg.toFixed(1)}, 330, 171, 220, 10, 'ebatt')`;
    const rates = RATES.map((r) => `(${sqlInt(F1_ID)}, ${r[0]}, ${sqlInt(r[1])}, ${r[2]})`).join(", ");
    runSqlite(`INSERT INTO manufacturers (id, name, country) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)}, 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count,
  nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id)
VALUES ${battery(F1_ID, F1_MODEL, 150, 55.5)}, ${battery(BYSTANDER_ID, BYSTANDER_MODEL, 50, 24)};
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${rates};
INSERT OR REPLACE INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES ${user};
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES (${sqlLit(ctx.operatorId)}, 'org_ebatt', 'admin', 'operator');
INSERT OR REPLACE INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES ${session};`);
    runSqlite(brandsFromManufacturersSql(`m.id = ${sqlInt(MANUFACTURER_ID)}`));
    runSqlite(productsFromBatteriesSql(`b.manufacturer_id = ${sqlInt(MANUFACTURER_ID)}`));
  }

  /** Every pre-existing battery's status, read before seeding (RA-715h's baseline). */
  function readBaseline(): Map<string, string> {
    const rows = runSqlite(`SELECT id, review_status FROM batteries WHERE manufacturer_id <> ${sqlInt(MANUFACTURER_ID)}`);
    return new Map(rows.map((row) => [String(row.id), String(row.review_status)]));
  }

  function assertMigration(): void {
    const table = scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalogue_reviews'");
    const column = scalar("SELECT COUNT(*) FROM pragma_table_info('batteries') WHERE name = 'review_status'");
    if (table === null || column !== "1") {
      throw new Error("migration 0103 is not applied; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first");
    }
  }

  async function legA(): Promise<Verdict> {
    const { battery, rates } = await readFixture();
    if (Number(battery.id) !== F1_ID) return `id=${String(battery.id)}`;
    if (battery.model_name !== F1_MODEL) return `model_name=${String(battery.model_name)}`;
    if (battery.review_status !== "unreviewed") return `review_status=${String(battery.review_status)}`;
    if (battery.rating_basis !== null) return `rating_basis=${clip(battery.rating_basis)}`;
    const columns = Object.keys(rates).sort();
    if (JSON.stringify(columns) !== JSON.stringify(["1.75", "1.8"])) return `columns=${columns.join(",")}`;
    for (const column of columns) {
      const durations = Object.keys((rates as Record<string, Json>)[column]);
      if (durations.length !== 3) return `${column}V has ${durations.length} durations`;
    }
    return null;
  }

  async function legB(): Promise<Verdict> {
    const before = (await history(String(F1_ID))).count;
    const attested = (await history(String(F1_ID))).current?.attested;
    if (attested === undefined) return "history current carries no attested values";
    const table = tuples((await readFixture()).rates);
    const response = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body: reviewBody(attested, table) });
    if (response.status !== 200) return `POST ${response.status} ${errorMessage(response)} ${clip(response.raw)}`;
    const reviewed = resultOf(response).reviewed;
    const reviewId = Array.isArray(reviewed) ? Number((reviewed[0] as Json | undefined)?.reviewId) : NaN;
    if (!Number.isFinite(reviewId)) return `result.reviewed=${clip(reviewed)}`;
    if ((await readFixture()).battery.review_status !== "verified") return "the battery is not verified";
    if (await productStatus(PRODUCT_F1) !== "verified") return `${PRODUCT_F1} is not verified`;
    const after = await history(String(F1_ID));
    if (after.count !== before + 1) return `history ${before} -> ${after.count}`;
    if (after.newest?.action !== "review") return `newest action=${String(after.newest?.action)}`;
    if (after.newest?.statusAfter !== "verified") return `newest statusAfter=${String(after.newest?.statusAfter)}`;
    const reviewer = (after.newest?.reviewer ?? {}) as Json;
    if (reviewer.email !== ctx.operatorEmail) return `reviewer.email=${String(reviewer.email)}`;
    const changed = table.map((tuple, index) => (index === 0 ? [tuple[0], tuple[1], tuple[2] + 1] : tuple));
    const stale = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body: reviewBody(attested, changed) });
    if (stale.status !== 409) return `stale POST ${stale.status} ${clip(stale.raw)}`;
    if ((await history(String(F1_ID))).count !== after.count) return "the stale POST moved the history";
    return (await readFixture()).battery.review_status === "verified" ? null : "the stale POST changed the status";
  }

  async function legC(): Promise<Verdict> {
    const before = (await history(String(F1_ID))).count;
    const response = await request("/api/v1/batteries/import?type=discharge_rates", { method: "POST", contentType: "text/csv", body: dischargeCsv(CHANGED_RATES) });
    if (response.status !== 200) return `import ${response.status} ${clip(response.raw)}`;
    if (Number(resultOf(response).imported) !== CHANGED_RATES.length) return `result.imported=${String(resultOf(response).imported)}`;
    if ((await readFixture()).battery.review_status !== "unreviewed") return "the battery is not unreviewed";
    if (await productStatus(PRODUCT_F1) !== "unreviewed") return `${PRODUCT_F1} is not unreviewed`;
    const after = await history(String(F1_ID));
    if (after.count !== before + 1) return `history ${before} -> ${after.count}`;
    if (after.newest?.action !== "lapse") return `newest action=${String(after.newest?.action)}`;
    return after.newest?.statusBefore === "verified" ? null : `newest statusBefore=${String(after.newest?.statusBefore)}`;
  }

  async function legD(): Promise<Verdict> {
    const attested = (await history(String(F1_ID))).current?.attested;
    if (attested === undefined) return "history current carries no attested values";
    const review = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body: reviewBody(attested, tuples((await readFixture()).rates)) });
    if (review.status !== 200) return `re-review ${review.status} ${clip(review.raw)}`;
    if ((await readFixture()).battery.review_status !== "verified") return "the re-review did not verify the row";
    const before = (await history(String(F1_ID))).count;
    const response = await request("/api/v1/batteries/import?type=discharge_rates", { method: "POST", contentType: "text/csv", body: dischargeCsv(CHANGED_RATES) });
    if (response.status !== 200) return `import ${response.status} ${clip(response.raw)}`;
    if (Number(resultOf(response).imported) !== CHANGED_RATES.length) return `result.imported=${String(resultOf(response).imported)}`;
    if ((await readFixture()).battery.review_status !== "verified") return "the unchanged table lapsed the review";
    const after = (await history(String(F1_ID))).count;
    return after === before ? null : `history moved ${before} -> ${after}`;
  }

  async function legE(): Promise<Verdict> {
    const before = (await history(String(F1_ID))).count;
    const attestedBefore = (await history(String(F1_ID))).current?.attested;
    if (attestedBefore === undefined) return "history current carries no attested values";
    const response = await request("/api/v1/batteries/import?type=batteries", { method: "POST", contentType: "text/csv", body: batteriesCsv() });
    if (response.status !== 200) return `import ${response.status} ${clip(response.raw)}`;
    const written = Number(resultOf(response).imported) + Number(resultOf(response).updated);
    if (written !== 2) return `imported+updated=${String(written)}`;
    const { battery } = await readFixture();
    const expected = { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 };
    if (JSON.stringify(battery.rating_basis) !== JSON.stringify(expected)) return `rating_basis=${clip(battery.rating_basis)}`;
    const current = (await history(String(F1_ID))).current;
    if (current === null) return "history current vanished";
    if (JSON.stringify(withoutBasis(current.attested as Json)) !== JSON.stringify(withoutBasis(attestedBefore as Json))) return "the nameplate moved, not only the basis";
    if (battery.review_status !== "unreviewed") return `review_status=${String(battery.review_status)}`;
    if (await productStatus(PRODUCT_F1) !== "unreviewed") return `${PRODUCT_F1} is not unreviewed`;
    const after = await history(String(F1_ID));
    if (after.count !== before + 1) return `history ${before} -> ${after.count}`;
    return after.newest?.action === "lapse" ? null : `newest action=${String(after.newest?.action)}`;
  }

  async function legF(): Promise<Verdict> {
    const f2 = scalar(`SELECT id FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)} AND model_name = ${sqlLit(F2_MODEL)}`);
    if (f2 === null) return `${F2_MODEL} was not created`;
    const response = await request(`/api/v1/batteries/${f2}`);
    if (response.status !== 200) return `battery ${f2}: status ${response.status} ${clip(response.raw)}`;
    const battery = (resultOf(response).battery ?? {}) as Json;
    if (battery.review_status !== "unreviewed") return `F2 review_status=${String(battery.review_status)}`;
    const product = await productStatus(`prd_bat_${f2}`);
    return product === "unreviewed" ? null : `prd_bat_${f2} review_status=${String(product)}`;
  }

  async function legG(): Promise<Verdict> {
    const refused = rawUpdateRefused(`UPDATE batteries SET review_status = ${sqlLit(ctx.raisedStatus)} WHERE id = ${sqlInt(F1_ID)}`);
    if (refused !== null) return refused;
    const status = scalar(`SELECT review_status FROM batteries WHERE id = ${sqlInt(F1_ID)}`);
    return status === "unreviewed" ? null : `F1 review_status=${String(status)}`;
  }

  /** RA-715h: every pre-existing status and the untouched bystander (D-S6-3, so it cannot be vacuous). */
  function legH(baseline: Map<string, string>): FixtureCheck {
    const problems: string[] = [];
    for (const [id, status] of baseline) {
      const stored = scalar(`SELECT review_status FROM batteries WHERE id = ${sqlInt(Number(id))}`);
      if (stored === null) problems.push(`battery ${id} disappeared`);
      else if (stored !== status) problems.push(`battery ${id} moved ${status} -> ${stored}`);
    }
    const bystander = scalar(`SELECT review_status FROM batteries WHERE id = ${sqlInt(BYSTANDER_ID)}`);
    if (bystander !== "unreviewed") problems.push(`bystander ${BYSTANDER_ID} status=${String(bystander)}`);
    return { ok: problems.length === 0, detail: problems.length > 0 ? problems.join("; ") : `baseline=${baseline.size}` };
  }

  /** D-S6-4: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
  function seedOnlyCheck(): FixtureCheck {
    try {
      assertMigration();
      seed();
      const states = [
        scalar(`SELECT review_status FROM batteries WHERE id = ${sqlInt(F1_ID)}`),
        scalar(`SELECT COUNT(*) FROM discharge_rates WHERE battery_id = ${sqlInt(F1_ID)}`),
        scalar(`SELECT COUNT(*) FROM products WHERE spec_table = 'batteries' AND spec_id IN (${sqlLit(String(F1_ID))}, ${sqlLit(String(BYSTANDER_ID))})`),
        scalar(`SELECT COUNT(*) FROM memberships WHERE user_id = ${sqlLit(ctx.operatorId)} AND org_id = 'org_ebatt' AND source = 'operator'`),
      ];
      if (states[0] !== "unreviewed" || states[1] !== "6" || states[2] !== "2" || states[3] !== "1") {
        return { ok: false, detail: `read back ${states.map((v) => String(v)).join("/")}` };
      }
      return { ok: true, detail: `fixture read back (status=${String(states[0])} rates=${String(states[1])} products=${String(states[2])} memberships=${String(states[3])})` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    } finally {
      cleanup();
    }
  }

  function leftBehind(): string {
    return scalar(`SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(F1_ID))}`) ?? "?";
  }

  return { cleanup, seed, readBaseline, assertMigration, leftBehind, seedOnlyCheck, legH, legs: { a: legA, b: legB, c: legC, d: legD, e: legE, f: legF, g: legG } };
}
