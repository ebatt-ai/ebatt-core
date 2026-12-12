/**
 * EBATT-725 §8.A (FINAL sprint) fixture, seed, cleanup and legs RA-725a–e, used only by
 * scripts/verify-dc-rating-basis-columns.ts. The HTTP/response helpers live in that probe (A7/FB-5);
 * this file keeps the SQL fixtures and the leg bodies, under 300 lines (A7).
 *
 * Every leg returns `null` on pass or the reason. The two fixtures (X states the basis, Y does not)
 * live under the quiet organisation Q, never P, so P still has no publication when RA-725a uploads;
 * the raise in RA-725d happens only through the reviewer route (review-record-writers rule 3).
 */
import { sqlInt, sqlLit } from "./probe-sql";
import { runSqlite } from "./local-d1-sqlite";
import { brandsFromManufacturersSql, productsFromDcSystemsSql } from "../../src/lib/products/registry-writer";

const OPERATOR_ORG = "org_ebatt";
const YEAR = String(new Date().getUTCFullYear());
const RA_PREFIX = "RA725-";
/** The seed holds 24/48/108 V only; other dc probes use 12/16/48/96/108/125/220. */
export const FIXTURE_VOLTAGE = 110;
/** Queue pages are 50 rows (QUEUE_PAGE_MAX); the Eaton brand adds ~62 rows, so 3 pages is enough. */
const QUEUE_PAGE = 50;
const QUEUE_PAGES_MAX = 3;
const BASIS_FIELDS = ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"] as const;

export type Json = Record<string, unknown>;
export interface Resp { status: number; raw: string; json: Json | null }
/** The probe's HTTP layer, built there so this module imports no fetch and no cookie config. */
export interface ProbeClient {
  request(path: string, init?: { method?: string; body?: string; contentType?: string; cookie?: string | null }): Promise<Resp>;
  clip(value: unknown): string;
  asObject(value: unknown): Json | null;
  resultOf(response: Resp): Json;
  errorOf(response: Resp): Json;
  errorMessage(response: Resp): string;
  idOf(entry: Json | null): number | null;
}
type Verdict = string | null;
export interface ProbeContext { run: string; operator: { id: string; email: string; session: string };
  publisher: { userId: string; email: string; session: string; orgId: string }; quietOrgId: string }
export interface Requirement { optimumBatteryCapacityAh: number; optimumChargerContinuousRatingA: number }
export interface FixtureReadBack { rows: number; basis: number; products: number; sessions: number }

export function createRatingBasisFixture(ctx: ProbeContext, http: ProbeClient) {
  const code = (suffix: string): string => `${RA_PREFIX}${ctx.run}-${suffix}`;
  const X = code("X");
  const Y = code("Y");
  const N = code("N");
  const orgList = [ctx.publisher.orgId, ctx.quietOrgId].map(sqlLit).join(", ");
  const { clip, asObject, resultOf, errorOf, errorMessage, idOf, request } = http;
  let xId = -1;
  let yId = -1;
  let manufacturerId = -1;

  const scalar = (sql: string): string | null => { const value = Object.values(runSqlite(sql)[0] ?? {})[0]; return value === null || value === undefined ? null : String(value); };
  const count = (sql: string): number => Number(scalar(sql) ?? -1);
  const rowsOf = (org: string): string => `SELECT CAST(id AS TEXT) FROM dc_systems WHERE publisher_org_id = ${sqlLit(org)}`;

  /** Delete every row this probe can own, FK-safe; `catalogue_reviews` rows stay (append-only). */
  function cleanup(): void {
    runSqlite(`
UPDATE dc_systems SET superseded_by = NULL WHERE publisher_org_id IN (${orgList});
DELETE FROM products WHERE spec_table = 'dc_systems' AND spec_id IN (${rowsOf(ctx.publisher.orgId)});
DELETE FROM products WHERE spec_table = 'dc_systems' AND spec_id IN (${rowsOf(ctx.quietOrgId)});
DELETE FROM products WHERE owner_org_id IN (${orgList});
DELETE FROM dc_systems WHERE publisher_org_id IN (${orgList});
DELETE FROM capability_grants WHERE org_id IN (${orgList});
DELETE FROM memberships WHERE user_id IN (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.publisher.userId)}) OR org_id IN (${orgList});
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.publisher.userId)});
DELETE FROM users WHERE id IN (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.publisher.userId)});
DELETE FROM organisations WHERE id IN (${orgList});`);
  }

  /** The two orgs, two users, their memberships, sessions and P's active C1 grant. */
  function seed(): void {
    cleanup();
    runSqlite(`
INSERT INTO organisations (id, slug, kind, name) VALUES
  (${sqlLit(ctx.publisher.orgId)}, ${sqlLit(`ra725p-${ctx.run}`)}, 'business', 'RA725 Publisher'),
  (${sqlLit(ctx.quietOrgId)}, ${sqlLit(`ra725q-${ctx.run}`)}, 'business', 'RA725 Quiet');
INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role) VALUES
  (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.operator.email)}, 1, 'example.test', 'business', 'RA', '725', 'active', 'ebatt', 'admin'),
  (${sqlLit(ctx.publisher.userId)}, ${sqlLit(ctx.publisher.email)}, 1, 'example.test', 'business', 'RA', '725', 'active', 'ebatt', 'user');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(ctx.operator.id)}, ${sqlLit(OPERATOR_ORG)}, 'admin', 'all', 1, 'operator'),
  (${sqlLit(ctx.publisher.userId)}, ${sqlLit(ctx.publisher.orgId)}, 'owner', 'all', 1, 'operator');
INSERT OR REPLACE INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${sqlLit(ctx.publisher.orgId)}, 'C1', 'active', 'probe:EBATT-725');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES
  (${sqlLit(ctx.operator.session)}, ${sqlLit(ctx.operator.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1, ${sqlLit(OPERATOR_ORG)}),
  (${sqlLit(ctx.publisher.session)}, ${sqlLit(ctx.publisher.userId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1, ${sqlLit(ctx.publisher.orgId)});`);
  }

  /** The four new columns and the manufacturer the fixtures use; a named failure before any leg. */
  function assertMigration(): void {
    const columns = count("SELECT COUNT(*) AS n FROM pragma_table_info('dc_systems') WHERE name IN " +
      "('capacity_rate_hours', 'end_cell_voltage', 'capacity_ref_temp_c', 'last_review_id')");
    if (columns !== 4) throw new Error("migration 0105 is not applied; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`");
    const eaton = scalar("SELECT id FROM manufacturers WHERE name = 'Eaton'");
    if (eaton === null) throw new Error("local D1 has no 'Eaton' manufacturer; apply migrations through 0090 first");
    manufacturerId = Number(eaton);
  }

  /** The prefilter's row predicate (queries.ts:80-84) over every row at the fixture voltage. */
  function feasibleFor(requirement: Requirement): number[] {
    return runSqlite(
      `SELECT d.id, d.charger_amps AS amps, d.battery_capacity_amp_hours AS ah, d.status AS row_status,
        o.status AS org_status FROM dc_systems d JOIN organisations o ON o.id = d.publisher_org_id
        WHERE d.battery_voltage = ${sqlInt(FIXTURE_VOLTAGE)}`,
    )
      .filter((row) => row.row_status === "published" && row.org_status === "active" &&
        Number(row.amps) >= requirement.optimumChargerContinuousRatingA &&
        Number(row.ah) >= requirement.optimumBatteryCapacityAh)
      .map((row) => Number(row.id)).sort((a, b) => a - b);
  }

  /** X and Y under Q at the fixture voltage; X states 8 h / 1.80 V / 25 °C, Y states none. */
  function seedFixtureRows(requirement: Requirement): void {
    const amps = Math.ceil(requirement.optimumChargerContinuousRatingA * 1.2);
    const ah = Math.ceil(requirement.optimumBatteryCapacityAh * 1.2);
    const columns = "battery_voltage, charger_amps, battery_capacity_amp_hours, charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, charger_enclosure_description, " +
      "battery_enclosure_height_mm, battery_enclosure_width_mm, battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, charger_input_mcb_poles_count, charger_input_mcb_poles_rating, " +
      "vendor_description, country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage, publisher_org_id, manufacturer_id, system_code, version, status, published_at, price_minor, capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c";
    const tuple = (systemCode: string, priceMinor: number, basis: string): string => `(${sqlInt(FIXTURE_VOLTAGE)}, ${sqlInt(amps)}, ${sqlInt(ah)}, 2100, 800, 800, 'Floor-standing charger', 2100, 1200, 800, 'Floor-standing battery', 3, 3, 32, 'Eaton', 'Australia', '-33.921010, 151.184037', ${sqlInt(priceMinor / 100)}, 'AUD', ${sqlLit(YEAR)}, ${sqlLit(ctx.quietOrgId)}, ${sqlInt(manufacturerId)}, ${sqlLit(systemCode)}, 1, 'published', datetime('now'), ${sqlInt(priceMinor)}, ${basis})`;
    runSqlite(`INSERT INTO dc_systems (${columns}) VALUES ${tuple(X, 100_000, "8, 1.8, 25")}, ${tuple(Y, 200_000, "NULL, NULL, NULL")};`);
    runSqlite(brandsFromManufacturersSql(`m.id = (SELECT manufacturer_id FROM dc_systems WHERE system_code IN (${sqlLit(X)}, ${sqlLit(Y)}))`));
    runSqlite(productsFromDcSystemsSql(`d.system_code IN (${sqlLit(X)}, ${sqlLit(Y)})`));
    xId = Number(scalar(`SELECT id FROM dc_systems WHERE system_code = ${sqlLit(X)}`));
    yId = Number(scalar(`SELECT id FROM dc_systems WHERE system_code = ${sqlLit(Y)}`));
    if (!Number.isFinite(xId) || !Number.isFinite(yId)) throw new Error("the fixture rows did not insert");
  }

  /** Non-probe rows per stored review_status, as a sorted `status=n` string. */
  const baselineCounts = (): string => runSqlite(
    `SELECT review_status AS status, COUNT(*) AS n FROM dc_systems
      WHERE COALESCE(publisher_org_id, '') NOT IN (${orgList}) GROUP BY review_status ORDER BY status`,
  ).map((row) => `${String(row.status)}=${String(row.n)}`).join(",");

  /** The publisher row RA-725a uploads: the form field set minus provenance, basis included. */
  const publisherRow = (): Record<string, string | number> => ({
    system_code: N, battery_voltage: FIXTURE_VOLTAGE, charger_amps: 120, battery_capacity_amp_hours: 480,
    charger_enclosure_height_mm: 2100, charger_enclosure_width_mm: 800, charger_enclosure_depth_mm: 800,
    charger_enclosure_description: "Floor-standing charger", battery_enclosure_height_mm: 2100,
    battery_enclosure_width_mm: 1200, battery_enclosure_depth_mm: 800, battery_enclosure_description: "Floor-standing battery",
    charger_input_supply: 3, charger_input_mcb_poles_count: 3, charger_input_mcb_poles_rating: 32,
    vendor_description: "RA725 Publisher Co", country_of_origin: "Australia", origin_lat_lng: "-33.921010, 151.184037",
    total_price: 1500, currency_type: "AUD", capacity_rate_hours: "8", end_cell_voltage: "1.80", capacity_ref_temp_c: "25" });

  const upload = (query: string, body: unknown): Promise<Resp> => request(`/api/v1/publisher/standard-systems/upload?${query}`, {
    method: "POST", contentType: "application/json", body: JSON.stringify(body), cookie: ctx.publisher.session,
  });
  const historyOf = (id: number): Promise<Resp> => request(`/api/v1/admin/catalogue/reviews?table=dc_systems&id=${sqlInt(id)}`);
  const productStatus = async (id: number): Promise<string> =>
    String(asObject(resultOf(await request(`/api/v1/products/prd_dcs_${id}`)).product)?.review_status ?? "");

  /** RA-725a: a basis-less new row is refused naming the fields; with the basis it publishes. */
  async function legA(): Promise<Verdict> {
    const row = publisherRow();
    const without: Record<string, string | number> = { ...row };
    for (const field of BASIS_FIELDS) delete without[field];
    const refused = await upload("mode=preview", { dataVintage: YEAR, row: without });
    if (refused.status !== 400) return `basis-less preview ${refused.status} ${clip(refused.raw)}`;
    const message = errorMessage(refused);
    for (const field of BASIS_FIELDS) if (!message.includes(field)) return `message does not name ${field}: ${clip(message)}`;
    const details = asObject(errorOf(refused).details) ?? {};
    const errors = Array.isArray(details.errors) ? (details.errors as Json[]) : [];
    const fields = [...new Set(errors.map((error) => String(error.field)))].sort();
    if (fields.join(",") !== [...BASIS_FIELDS].sort().join(",")) return `details.errors fields=${clip(fields)}`;
    const preview = await upload("mode=preview", { dataVintage: YEAR, row });
    if (preview.status !== 200) return `preview ${preview.status} ${clip(preview.raw)}`;
    const hash = String(resultOf(preview).previewHash ?? "");
    if (hash === "") return "preview returned no previewHash";
    const confirm = await upload(`mode=confirm&previewHash=${hash}`, { dataVintage: YEAR, row });
    if (confirm.status !== 200) return `confirm ${confirm.status} ${clip(confirm.raw)}`;
    if (resultOf(confirm).written !== true) return `confirm written=${clip(resultOf(confirm).written)}`;
    const listed = await request(`/api/v1/publisher/standard-systems?status=all&systemCode=${N}`, { cookie: ctx.publisher.session });
    if (listed.status !== 200) return `list ${listed.status} ${clip(listed.raw)}`;
    const rows = Array.isArray(resultOf(listed).rows) ? (resultOf(listed).rows as Json[]) : [];
    if (rows.length !== 1) return `list returned ${rows.length} rows`;
    const stored = rows[0];
    if (stored.capacity_rate_hours !== 8 || stored.end_cell_voltage !== 1.8 || stored.capacity_ref_temp_c !== 25) return `stored basis=${clip([stored.capacity_rate_hours, stored.end_cell_voltage, stored.capacity_ref_temp_c])}`;
    return stored.status === "pending_review" ? null : `status=${String(stored.status)}`;
  }

  /** RA-725b: the recommend payload carries ratingBasis for X and null for Y. */
  async function legB(requirement: Requirement, body: string): Promise<Verdict> {
    const response = await request("/api/v1/dc-systems/recommend", { method: "POST", contentType: "application/json", body });
    if (response.status !== 200) return `recommend ${response.status} ${clip(response.raw)}`;
    const recommendation = asObject(resultOf(response).recommendation) ?? {};
    const options = Array.isArray(recommendation.options) ? (recommendation.options as Json[]) : [];
    const byId = new Map<number, Json>();
    for (const option of options) { const id = idOf(option); if (id !== null) byId.set(id, option); }
    for (const id of feasibleFor(requirement)) if (!byId.has(id)) return `feasible id ${id} is not among options`;
    const expected = JSON.stringify({ rateHours: 8, endCellVoltage: 1.8, refTempC: 25 });
    const x = byId.get(xId);
    const y = byId.get(yId);
    if (x === undefined || JSON.stringify(x.ratingBasis) !== expected) return `X ratingBasis=${clip(x?.ratingBasis)}`;
    if (y === undefined || !("ratingBasis" in y) || y.ratingBasis !== null) return `Y ratingBasis=${clip(y?.ratingBasis)}`;
    for (const pick of ["cheapest", "smallest"]) {
      const entry = asObject(recommendation[pick]); const id = idOf(entry);
      if (entry === null || id === null) return `${pick} missing`;
      if (JSON.stringify(entry.ratingBasis) !== JSON.stringify(byId.get(id)?.ratingBasis ?? null)) return `${pick} ratingBasis=${clip(entry.ratingBasis)}`;
    }
    return null;
  }

  /** RA-725c: seeded rows carry ratingBasis null, and their columns are NULL in local D1. */
  async function legC(baseline: string, body: string): Promise<Verdict> {
    const response = await request("/api/v1/dc-systems/recommend", { method: "POST", contentType: "application/json", body });
    if (response.status !== 200) return `recommend ${response.status} ${clip(response.raw)}`;
    const recommendation = asObject(resultOf(response).recommendation) ?? {};
    const options = Array.isArray(recommendation.options) ? (recommendation.options as Json[]) : [];
    if (options.length === 0) return "no option at 48 V";
    const seededIds = new Set<number>();
    for (const entry of [...options, asObject(recommendation.cheapest), asObject(recommendation.smallest)]) {
      const id = idOf(entry);
      if (entry === null || id === null || id === xId || id === yId) continue;
      if (!("ratingBasis" in entry) || entry.ratingBasis !== null) return `seed row ${id} ratingBasis=${clip(entry.ratingBasis)}`;
      seededIds.add(id);
    }
    if (seededIds.size > 0) {
      const nonNull = count(`SELECT COUNT(*) AS n FROM dc_systems WHERE id IN (${[...seededIds].map(sqlInt).join(", ")}) AND ` +
        "(capacity_rate_hours IS NOT NULL OR end_cell_voltage IS NOT NULL OR capacity_ref_temp_c IS NOT NULL)");
      if (nonNull !== 0) return `${nonNull} seeded row(s) state a basis in local D1`;
    }
    const now = baselineCounts();
    return now === baseline ? null : `baseline moved ${baseline} -> ${now}`;
  }

  /** RA-725e: dc_systems is in the queue with counts and X carries its labelled basis. */
  async function legE(): Promise<Verdict> {
    let seen: Json | null = null;
    let basisColumn: string | null = null;
    let total = 0;
    for (let page = 0; page < QUEUE_PAGES_MAX; page += 1) {
      const response = await request(`/api/v1/admin/catalogue/queue?table=dc_systems&status=unreviewed&manufacturerId=${sqlInt(manufacturerId)}&limit=${QUEUE_PAGE}&offset=${page * QUEUE_PAGE}`);
      if (response.status !== 200) return `queue ${response.status} ${clip(response.raw)}`;
      const result = resultOf(response);
      total = Number(result.total ?? 0);
      const counts = Array.isArray(result.counts) ? (result.counts as Json[]) : [];
      if (!counts.some((entry) => entry.table === "dc_systems")) return "counts carry no dc_systems entry";
      const columns = Array.isArray(result.columns) ? (result.columns as Json[]) : [];
      const labelled = columns.find((column) => column.label === "Capacity rating rate");
      if (labelled === undefined || labelled === null) return "queue columns carry no 'Capacity rating rate' label";
      basisColumn = String(labelled.column);
      const rows = Array.isArray(result.rows) ? (result.rows as Json[]) : [];
      seen = rows.find((row) => Number(row.id) === xId) ?? null;
      if (seen !== null || page * QUEUE_PAGE + QUEUE_PAGE >= total) break;
    }
    if (seen === null) return `X is not in the unreviewed queue (total=${total})`;
    const attested = asObject(seen.attested) ?? {};
    if (basisColumn === null || attested[basisColumn] !== 8) return `X attested ${String(basisColumn)}=${clip(attested[basisColumn ?? ""])}`;
    return seen.name === X ? null : `X queue name=${clip(seen.name)}`;
  }

  /** RA-725d: the reviewer action verifies X; a basis edit lapses row and product. */
  async function legD(): Promise<Verdict> {
    const before = await historyOf(xId);
    const attested = asObject(asObject(resultOf(before).current)?.attested);
    if (before.status !== 200 || attested === null) return `history ${before.status} ${clip(before.raw)}`;
    const body = JSON.stringify({
      table: "dc_systems", status: "verified", rows: [{ id: String(xId), attested }],
      evidence: { title: "RA-725 datasheet", documentDate: `${YEAR}-01-01`, sourceUrl: "https://example.test/ra725.pdf" },
      note: "RA-725 probe",
    });
    const reviewed = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body });
    if (reviewed.status !== 200) return `review ${reviewed.status} ${errorMessage(reviewed)} ${clip(reviewed.raw)}`;
    const afterReview = asObject(resultOf(await historyOf(xId)).current);
    if (afterReview?.reviewStatus !== "verified") return `reviewStatus=${String(afterReview?.reviewStatus)}`;
    if (await productStatus(xId) !== "verified") return "product is not verified";
    const rowVersion = Number(scalar(`SELECT row_version FROM dc_systems WHERE id = ${sqlInt(xId)}`));
    runSqlite(`UPDATE dc_systems SET capacity_rate_hours = 10 WHERE id = ${sqlInt(xId)};`);
    const afterLapse = resultOf(await historyOf(xId));
    const records = Array.isArray(afterLapse.records) ? (afterLapse.records as Json[]) : [];
    if (records[0]?.action !== "lapse") return `newest action=${String(records[0]?.action)}`;
    if (asObject(afterLapse.current)?.reviewStatus !== "unreviewed") return `lapsed reviewStatus=${clip(asObject(afterLapse.current)?.reviewStatus)}`;
    if (await productStatus(xId) !== "unreviewed") return "product is not unreviewed after the lapse";
    const risen = Number(scalar(`SELECT row_version FROM dc_systems WHERE id = ${sqlInt(xId)}`));
    return risen > rowVersion ? null : `row_version ${rowVersion} -> ${risen}`;
  }

  /** The fixture rows and their products as seed-only reads them back (S40). */
  const readBack = (): FixtureReadBack => ({
    rows: count(`SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id = ${sqlLit(ctx.quietOrgId)} AND status = 'published'`),
    basis: count(`SELECT COUNT(*) AS n FROM dc_systems WHERE system_code = ${sqlLit(X)} AND capacity_rate_hours = 8 AND end_cell_voltage = 1.8 AND capacity_ref_temp_c = 25`),
    products: count(`SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems' AND spec_id IN (${sqlLit(String(xId))}, ${sqlLit(String(yId))})`),
    sessions: count(`SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.publisher.userId)})`),
  });

  /** Probe-owned `dc_systems` rows still present; 0 after cleanup. */
  const leftBehind = (): number => count(`SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id IN (${orgList})`);
  /** Rows already live at the fixture voltage; the probe requires 0 before it seeds. */
  const countAtVoltage = (): number => count(`SELECT COUNT(*) AS n FROM dc_systems WHERE battery_voltage = ${sqlInt(FIXTURE_VOLTAGE)}`);

  return {
    assertMigration, cleanup, seed, seedFixtureRows, baselineCounts, readBack, leftBehind, countAtVoltage,
    legs: { a: legA, b: legB, c: legC, e: legE, d: legD },
  };
}
