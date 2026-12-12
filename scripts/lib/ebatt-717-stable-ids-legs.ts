/**
 * EBATT-717 §8.A (FINAL sprint) fixture, seed, cleanup and legs RA-717f–e, used only by
 * scripts/verify-dc-systems-stable-ids.ts. Split out only to keep that probe under the file-length
 * cap (precedent: scripts/lib/ebatt-715-battery-review-legs.ts:1-10).
 *
 * Every leg returns `null` on pass or the reason string; the probe records them with `probe.leg`,
 * so a throw becomes that leg's FAIL. The custodian fixtures enter through the import only; the
 * publisher row enters through the publisher upload route's JSON preview/confirm. Cleanup runs
 * before seeding and in `finally`, matches the `RA717-` namespace by reading the codes and filtering
 * in JS (never a SQL `LIKE`) and deletes by exact id (S35). All three identities ride the `ebatt`
 * site tenant with `user_sessions.acting_org_id` selecting org_ebatt / P / T (S34).
 */
import { readFileSync } from "node:fs";
import { sqlInt, sqlLit } from "./probe-sql";
import { probeFetch } from "./probe-fetch";
import { runSqlite } from "./local-d1-sqlite";
import { CUSTODIAN_EXPORT_HEADERS } from "../../src/lib/dc-systems/custodian-read";
import { brandsFromManufacturersSql, productsFromDcSystemsSql } from "../../src/lib/products/registry-writer";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

const OPERATOR_ORG = "org_ebatt";
const SEED_CSV = "docs/dc-systems/systems.csv";
const YEAR = String(new Date().getUTCFullYear());
const RA_PREFIX = "RA717-";

type Json = Record<string, unknown>;
interface Resp { status: number; raw: string; json: Json | null }
type Verdict = string | null;

/** What the probe hands this module: its target, its run id and the three per-run identities. */
export interface ProbeContext {
  baseUrl: string;
  timeoutMs: number;
  run: string;
  operator: { id: string; email: string; session: string };
  publisher: { userId: string; email: string; session: string; orgId: string };
  third: { userId: string; email: string; session: string; orgId: string };
}

export interface FixtureCheck { ok: boolean; detail: string }

/** The export split into parts, as RA-717a captures it (E1): header, data lines and id → line map. */
interface ParsedExport { header: string; lines: string[]; byId: Map<string, string> }

export function createStableIdFixture(ctx: ProbeContext) {
  const code = (suffix: string): string => `${RA_PREFIX}${ctx.run}-${suffix}`;
  const F1 = code("F1");
  const F2 = code("F2");
  const F3 = code("F3");
  const P1 = code("P1");
  const FIXTURE_CODES = [F1, F2, F3, P1];

  /**
   * E1: the export RA-717a takes BEFORE it imports the fixtures (spec §8.A, plan P5). RA-717b–e
   * import and assert against this captured copy; re-exporting after RA-717a would already carry
   * F1–F3 as live rows, so B and C would send each fixture code twice (the import refuses that
   * whole file) and C could never withdraw F1.
   */
  let e1: ParsedExport | null = null;

  /** E1 for a leg that runs after RA-717a; a throw there records that leg's FAIL in the probe. */
  function capturedExport(leg: string): ParsedExport {
    if (e1 === null) throw new Error(`${leg} needs RA-717a's E1 export, which was not captured`);
    return e1;
  }

  const clip = (value: unknown): string => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text === undefined ? "undefined" : text.length > 300 ? `${text.slice(0, 300)}…` : text;
  };
  const scalar = (sql: string): string | null => {
    const value = Object.values(runSqlite(sql)[0] ?? {})[0];
    return value === null || value === undefined ? null : String(value);
  };
  const count = (sql: string): number => Number(scalar(sql) ?? -1);
  const resultOf = (response: Resp): Json => (response.json?.result ?? {}) as Json;
  const errorMessage = (response: Resp): string => {
    const error = response.json?.error as Json | undefined;
    return typeof error?.message === "string" ? error.message : "";
  };

  /** One same-origin request through the bounded helper; `cookie: null` sends none. */
  async function request(
    path: string,
    init: { method?: string; body?: string; contentType?: string; cookie?: string | null } = {},
  ): Promise<Resp> {
    const headers: Record<string, string> = {};
    if (init.contentType) headers["content-type"] = init.contentType;
    const cookie = init.cookie === undefined ? ctx.operator.session : init.cookie;
    if (cookie !== null) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${cookie}`;
    const method = init.method ?? "GET";
    const response = await probeFetch(`${ctx.baseUrl}${path}`, { method, body: init.body, headers }, {
      timeoutMs: ctx.timeoutMs, label: `EBATT-717 ${method} ${path}`,
    });
    let json: Json | null = null;
    try { json = JSON.parse(response.text) as Json; } catch { json = null; }
    return { status: response.status, raw: response.text, json };
  }

  /** RFC-4180 field escaping, the custodian export's rule: quote on comma/quote/newline, double `"`. */
  const escape = (value: string | number | null | undefined): string => {
    if (value === null || value === undefined) return "";
    const text = String(value);
    return text.includes(",") || text.includes('"') || text.includes("\n")
      ? `"${text.replace(/"/g, '""')}"`
      : text;
  };

  /** The 24 custodian fields of a fixture row (plan P5, plus the three EBATT-725 basis fields); id/version are provenance the import ignores. */
  function fixtureValues(): Record<string, string | number> {
    return {
      id: "", version: "", battery_voltage: 48, charger_amps: 100, battery_capacity_amp_hours: 200,
      charger_enclosure_height_mm: 2100, charger_enclosure_width_mm: 800, charger_enclosure_depth_mm: 800,
      charger_enclosure_description: "Floor-standing charger",
      battery_enclosure_height_mm: 2100, battery_enclosure_width_mm: 1200, battery_enclosure_depth_mm: 800,
      battery_enclosure_description: "Floor-standing battery", charger_input_supply: 3,
      charger_input_mcb_poles_count: 3, charger_input_mcb_poles_rating: 32,
      vendor_description: "Eltek", country_of_origin: "Australia",
      origin_lat_lng: "-33.921010, 151.184037", total_price: 1000, currency_type: "AUD",
      // EBATT-725 A1: Sprint 6 requires a basis on a new or changed publisher row.
      capacity_rate_hours: 8, end_cell_voltage: 1.8, capacity_ref_temp_c: 25,
      review_status: "unreviewed", data_vintage: YEAR,
    };
  }

  /** One fixture row in CUSTODIAN_EXPORT_HEADERS order, so it appends to the export unchanged. */
  function fixtureLine(systemCode: string, overrides: Record<string, string | number> = {}): string {
    const values: Record<string, string | number> = { ...fixtureValues(), system_code: systemCode, ...overrides };
    return CUSTODIAN_EXPORT_HEADERS.map((header) => escape(values[header])).join(",");
  }

  /** The publisher form row (snake_case, review_status/data_vintage stripped by its schema). */
  function publisherRow(): Record<string, string | number> {
    const { review_status: _review, data_vintage: _vintage, id: _id, version: _version, ...rest } = fixtureValues();
    return { ...rest, system_code: P1, vendor_description: "RA717 Publisher Co" } as Record<string, string | number>;
  }

  /** A minimal RFC-4180 line split: quoted fields, `""` as an escaped quote, no embedded newlines. */
  function splitCsvLine(line: string): string[] {
    const fields: string[] = [];
    let current = "";
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"') {
          if (line[i + 1] === '"') { current += '"'; i += 1; } else quoted = false;
        } else current += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ",") { fields.push(current); current = ""; }
      else current += ch;
    }
    fields.push(current);
    return fields;
  }

  /** Export text → header line, data lines and an id → line map (the export's first column is `id`). */
  function parseExport(text: string): ParsedExport {
    const all = text.split(/\r?\n/).filter((line) => line.trim() !== "");
    const byId = new Map<string, string>();
    for (const line of all.slice(1)) byId.set(splitCsvLine(line)[0], line);
    return { header: all[0] ?? "", lines: all.slice(1), byId };
  }

  /** Delete every row this probe can own, FK-safe: products, rows, grants, memberships, sessions, users, orgs. */
  function cleanup(): void {
    const owned = runSqlite("SELECT id, system_code FROM dc_systems")
      .filter((row) => String(row.system_code ?? "").startsWith(RA_PREFIX))
      .map((row) => Number(row.id));
    const statements: string[] = [];
    if (owned.length > 0) {
      statements.push(`UPDATE dc_systems SET superseded_by = NULL WHERE id IN (${owned.map(sqlInt).join(", ")});`);
      statements.push(
        "DELETE FROM products WHERE spec_table = 'dc_systems' AND spec_id IN " +
          `(${owned.map((id) => sqlLit(String(id))).join(", ")});`,
      );
    }
    // P's products first (owner_org_id is an FK), then P's rows, then this run's rows by exact id.
    statements.push(
      "DELETE FROM products WHERE owner_org_id = " + sqlLit(ctx.publisher.orgId) + ";",
      "DELETE FROM products WHERE spec_table = 'dc_systems' AND spec_id IN " +
        `(SELECT CAST(id AS TEXT) FROM dc_systems WHERE publisher_org_id = ${sqlLit(ctx.publisher.orgId)});`,
      `DELETE FROM dc_systems WHERE publisher_org_id = ${sqlLit(ctx.publisher.orgId)};`,
    );
    if (owned.length > 0) statements.push(`DELETE FROM dc_systems WHERE id IN (${owned.map(sqlInt).join(", ")});`);
    statements.push(
      `DELETE FROM dc_systems WHERE system_code IN (${FIXTURE_CODES.map(sqlLit).join(", ")});`,
      `DELETE FROM capability_grants WHERE org_id = ${sqlLit(ctx.publisher.orgId)};`,
      `DELETE FROM memberships WHERE user_id IN (${[ctx.operator.id, ctx.publisher.userId, ctx.third.userId].map(sqlLit).join(", ")}) ` +
        `OR org_id IN (${sqlLit(ctx.publisher.orgId)}, ${sqlLit(ctx.third.orgId)});`,
      `DELETE FROM user_sessions WHERE user_id IN (${[ctx.operator.id, ctx.publisher.userId, ctx.third.userId].map(sqlLit).join(", ")});`,
      `DELETE FROM users WHERE id IN (${[ctx.operator.id, ctx.publisher.userId, ctx.third.userId].map(sqlLit).join(", ")});`,
      `DELETE FROM organisations WHERE id IN (${sqlLit(ctx.publisher.orgId)}, ${sqlLit(ctx.third.orgId)});`,
    );
    runSqlite(statements.join("\n"));
  }

  /** The two orgs, three users, their memberships, sessions and the publisher's active C1 grant. */
  function seed(): void {
    cleanup();
    const identities = [
      { id: ctx.operator.id, email: ctx.operator.email, role: "admin" },
      { id: ctx.publisher.userId, email: ctx.publisher.email, role: "user" },
      { id: ctx.third.userId, email: ctx.third.email, role: "user" },
    ];
    const userSql = identities
      .map((user) => `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'example.test', 'business',
        'RA', '717', 'active', 'ebatt', ${sqlLit(user.role)})`)
      .join(",\n");
    runSqlite(`
INSERT INTO organisations (id, slug, kind, name) VALUES
  (${sqlLit(ctx.publisher.orgId)}, ${sqlLit(`ra717p-${ctx.run}`)}, 'business', 'RA717 Publisher'),
  (${sqlLit(ctx.third.orgId)}, ${sqlLit(`ra717t-${ctx.run}`)}, 'business', 'RA717 Third Party');
INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role) VALUES
${userSql};
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(ctx.operator.id)}, ${sqlLit(OPERATOR_ORG)}, 'admin', 'all', 1, 'operator'),
  (${sqlLit(ctx.publisher.userId)}, ${sqlLit(ctx.publisher.orgId)}, 'owner', 'all', 1, 'operator'),
  (${sqlLit(ctx.third.userId)}, ${sqlLit(ctx.third.orgId)}, 'member', 'own', 0, 'signup');
INSERT OR REPLACE INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${sqlLit(ctx.publisher.orgId)}, 'C1', 'active', 'probe:EBATT-717');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES
  (${sqlLit(ctx.operator.session)}, ${sqlLit(ctx.operator.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1, ${sqlLit(OPERATOR_ORG)}),
  (${sqlLit(ctx.publisher.session)}, ${sqlLit(ctx.publisher.userId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1, ${sqlLit(ctx.publisher.orgId)}),
  (${sqlLit(ctx.third.session)}, ${sqlLit(ctx.third.userId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1, ${sqlLit(ctx.third.orgId)});`);
  }

  /** Insert the three custodian fixture rows directly (seed-only check only); the normal run imports them. */
  function insertFixtureRows(): void {
    const tuple = (systemCode: string): string => `(${sqlInt(48)}, ${sqlInt(100)}, ${sqlInt(200)},
      ${sqlInt(2100)}, ${sqlInt(800)}, ${sqlInt(800)}, 'Floor-standing charger',
      ${sqlInt(2100)}, ${sqlInt(1200)}, ${sqlInt(800)}, 'Floor-standing battery', ${sqlInt(3)}, ${sqlInt(3)}, ${sqlInt(32)},
      'Eltek', 'Australia', '-33.921010, 151.184037', 1000, 'AUD', 'unreviewed', ${sqlLit(YEAR)},
      ${sqlLit(OPERATOR_ORG)}, (SELECT m.id FROM manufacturers m WHERE m.name = 'Eltek'), ${sqlLit(systemCode)},
      1, 'published', datetime('now'))`;
    const columns =
      "battery_voltage, charger_amps, battery_capacity_amp_hours, charger_enclosure_height_mm, " +
      "charger_enclosure_width_mm, charger_enclosure_depth_mm, charger_enclosure_description, " +
      "battery_enclosure_height_mm, battery_enclosure_width_mm, battery_enclosure_depth_mm, " +
      "battery_enclosure_description, charger_input_supply, charger_input_mcb_poles_count, " +
      "charger_input_mcb_poles_rating, vendor_description, country_of_origin, origin_lat_lng, total_price, " +
      "currency_type, review_status, data_vintage, publisher_org_id, manufacturer_id, system_code, version, " +
      "status, published_at";
    const where = `d.publisher_org_id = ${sqlLit(OPERATOR_ORG)} AND d.system_code IN (${[F1, F2, F3].map(sqlLit).join(", ")})`;
    runSqlite(`INSERT INTO dc_systems (${columns}) VALUES ${[F1, F2, F3].map(tuple).join(",\n")};`);
    runSqlite(brandsFromManufacturersSql(`m.id IN (SELECT d.manufacturer_id FROM dc_systems d WHERE ${where})`));
    runSqlite(productsFromDcSystemsSql(where));
  }

  function assertMigration(): void {
    const uncoded = count(`SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id = ${sqlLit(OPERATOR_ORG)} AND system_code IS NULL`);
    const custodian = count(`SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id = ${sqlLit(OPERATOR_ORG)}`);
    if (uncoded !== 0 || custodian <= 0) {
      throw new Error("migration 0104 is not applied; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first");
    }
  }

  /** The three 48 V Eltek lines of the committed code-less catalogue (the 2370 eltekCsv shape). */
  function eltekCsv(): string {
    const lines = readFileSync(SEED_CSV, "utf8").split(/\r?\n/).filter((line) => line.trim() !== "");
    const header = splitCsvLine(lines[0]);
    const voltage = header.indexOf("battery_voltage");
    const vendor = header.indexOf("vendor_description");
    const picks = lines.slice(1)
      .filter((line) => { const fields = splitCsvLine(line); return fields[voltage] === "48" && fields[vendor] === "Eltek"; })
      .slice(0, 3);
    if (picks.length !== 3) throw new Error(`${SEED_CSV} has ${picks.length} 48 V Eltek rows, expected >= 3`);
    return `${lines[0]}\n${picks.join("\n")}\n`;
  }

  const importCsv = (body: string): Promise<Resp> =>
    request("/api/v1/dc-systems/import?mode=replace", { method: "POST", contentType: "text/csv", body });

  const exportCsv = (): Promise<Resp> => request("/api/v1/dc-systems/export");

  const productsOf = (id: number): Promise<Resp> =>
    request(`/api/v1/products/prd_dcs_${id}`, { cookie: ctx.third.session });

  /** RA-717f: a code-less import is refused and changes nothing; the export is stable. */
  async function legF(): Promise<Verdict> {
    const first = await exportCsv();
    if (first.status !== 200) return `export ${first.status} ${clip(first.raw)}`;
    const before = {
      count: scalar("SELECT COUNT(*) AS n FROM dc_systems"),
      maxId: scalar("SELECT MAX(id) AS n FROM dc_systems"),
      rowVersions: scalar("SELECT COALESCE(SUM(row_version), 0) AS n FROM dc_systems"),
    };
    const refusal = await importCsv(eltekCsv());
    const details = ((refusal.json?.error as Json | undefined)?.details ?? {}) as Json;
    const errors = Array.isArray(details.errors) ? (details.errors as Json[]) : [];
    const firstError = errors[0] ?? null;
    if (refusal.status !== 400) return `code-less import ${refusal.status} ${clip(refusal.raw)}`;
    if (firstError?.field !== "file" || !String(firstError?.message).includes("system_code")) {
      return `first error=${clip(firstError)}`;
    }
    const after = {
      count: scalar("SELECT COUNT(*) AS n FROM dc_systems"),
      maxId: scalar("SELECT MAX(id) AS n FROM dc_systems"),
      rowVersions: scalar("SELECT COALESCE(SUM(row_version), 0) AS n FROM dc_systems"),
    };
    if (JSON.stringify(after) !== JSON.stringify(before)) return `catalogue moved ${JSON.stringify(before)} -> ${JSON.stringify(after)}`;
    const second = await exportCsv();
    return second.status === 200 && second.raw === first.raw ? null : "the second export differs from the first";
  }

  /** RA-717a: re-importing the export plus three fixtures keeps every seeded id and adds higher ones. */
  async function legA(): Promise<Verdict> {
    const first = await exportCsv();
    if (first.status !== 200) return `export ${first.status} ${clip(first.raw)}`;
    const parsed = parseExport(first.raw);
    e1 = parsed;
    const maxBefore = Number(scalar("SELECT MAX(id) AS n FROM dc_systems") ?? 0);
    const body = [parsed.header, ...parsed.lines, fixtureLine(F1), fixtureLine(F2), fixtureLine(F3)].join("\n");
    const response = await importCsv(body);
    if (response.status !== 200) return `import ${response.status} ${errorMessage(response)} ${clip(response.raw)}`;
    const result = resultOf(response);
    if (result.applied !== true) return `applied=${String(result.applied)}`;
    if (result.inserted !== 3 || result.superseded !== 0 || result.withdrawn !== 0) {
      return `counts inserted=${String(result.inserted)} superseded=${String(result.superseded)} withdrawn=${String(result.withdrawn)}`;
    }
    if (Number(result.unchanged) !== parsed.lines.length) return `unchanged=${String(result.unchanged)} expected ${parsed.lines.length}`;
    const e2 = parseExport((await exportCsv()).raw);
    for (const [id, line] of parsed.byId) {
      if (e2.byId.get(id) !== line) return `seeded id ${id} changed or vanished`;
    }
    for (const fixture of [F1, F2, F3]) {
      const id = Number(scalar(`SELECT id FROM dc_systems WHERE system_code = ${sqlLit(fixture)}`) ?? -1);
      if (id <= maxBefore) return `${fixture} id ${id} is not above ${maxBefore}`;
    }
    return null;
  }

  /** RA-717b: a changed fixture is a new version; the old row is superseded and its product hides. */
  async function legB(): Promise<Verdict> {
    const base = capturedExport("RA-717b");
    const body = [base.header, ...base.lines, fixtureLine(F1, { total_price: 1100 }), fixtureLine(F2), fixtureLine(F3)].join("\n");
    const response = await importCsv(body);
    if (response.status !== 200) return `import ${response.status} ${clip(response.raw)}`;
    const result = resultOf(response);
    if (result.inserted !== 1 || result.superseded !== 1) {
      return `inserted=${String(result.inserted)} superseded=${String(result.superseded)}`;
    }
    const versions = runSqlite(`SELECT id, version, status, superseded_by, manufacturer_id FROM dc_systems
      WHERE system_code = ${sqlLit(F1)} ORDER BY version`);
    const v1 = versions[0];
    const v2 = versions[1];
    if (v1 === undefined || v2 === undefined) return `versions=${clip(versions)}`;
    if (v1.status !== "superseded") return `v1 status=${String(v1.status)}`;
    if (Number(v1.superseded_by) !== Number(v2.id)) return `v1 superseded_by=${String(v1.superseded_by)} v2 id=${String(v2.id)}`;
    if (v2.status !== "published" || Number(v2.version) !== 2) return `v2 status=${String(v2.status)} version=${String(v2.version)}`;
    if (Number(v2.id) <= Number(v1.id)) return `v2 id ${String(v2.id)} not above v1 id ${String(v1.id)}`;
    if (String(v2.manufacturer_id) !== String(v1.manufacturer_id)) return "the manufacturer changed between versions";
    const oldAsOperator = await request(`/api/v1/products/prd_dcs_${v1.id}`);
    if (oldAsOperator.status !== 200) return `old product as operator ${oldAsOperator.status}`;
    if ((resultOf(oldAsOperator).spec as Json | undefined)?.status !== "superseded") return "the old product's spec is not superseded";
    const oldAsThird = await productsOf(Number(v1.id));
    if (oldAsThird.status !== 404) return `old product as another org ${oldAsThird.status}`;
    const newAsThird = await productsOf(Number(v2.id));
    return newAsThird.status === 200 ? null : `new product as another org ${newAsThird.status}`;
  }

  /** RA-717c: an omitted fixture is withdrawn, then a publisher preview/confirm inserts a higher id. */
  async function legC(): Promise<Verdict> {
    const base = capturedExport("RA-717c");
    const body = [base.header, ...base.lines, fixtureLine(F2), fixtureLine(F3)].join("\n");
    const response = await importCsv(body);
    if (response.status !== 200) return `import ${response.status} ${clip(response.raw)}`;
    const result = resultOf(response);
    if (result.withdrawn !== 1 || result.inserted !== 0 || result.superseded !== 0) {
      return `inserted=${String(result.inserted)} superseded=${String(result.superseded)} withdrawn=${String(result.withdrawn)}`;
    }
    const live = runSqlite(`SELECT id, version, status FROM dc_systems WHERE system_code = ${sqlLit(F1)} ORDER BY version DESC`)[0];
    if (live === undefined || live.status !== "withdrawn") return `F1 status=${String(live?.status)}`;
    const hidden = await productsOf(Number(live.id));
    if (hidden.status !== 404) return `withdrawn product as another org ${hidden.status}`;

    const payload = JSON.stringify({ dataVintage: YEAR, row: publisherRow() });
    const preview = await request("/api/v1/publisher/standard-systems/upload?mode=preview", {
      method: "POST", contentType: "application/json", body: payload, cookie: ctx.publisher.session,
    });
    if (preview.status !== 200) return `publisher preview ${preview.status} ${clip(preview.raw)}`;
    const hash = String(resultOf(preview).previewHash ?? "");
    const confirm = await request(`/api/v1/publisher/standard-systems/upload?mode=confirm&previewHash=${hash}`, {
      method: "POST", contentType: "application/json", body: payload, cookie: ctx.publisher.session,
    });
    if (confirm.status !== 200) return `publisher confirm ${confirm.status} ${clip(confirm.raw)}`;
    const publisherId = Number(scalar(`SELECT id FROM dc_systems WHERE system_code = ${sqlLit(P1)}`) ?? -1);
    return publisherId > Number(live.id) ? null : `publisher id ${publisherId} not above withdrawn ${String(live.id)}`;
  }

  /** RA-717d: one product per row over E1's ids, every fixture version and the publisher row. */
  async function legD(): Promise<Verdict> {
    const base = capturedExport("RA-717d");
    const fixtureIds = runSqlite(`SELECT id FROM dc_systems WHERE system_code IN (${FIXTURE_CODES.map(sqlLit).join(", ")})`)
      .map((row) => Number(row.id));
    const idSet = [...new Set([...base.byId.keys()].map(Number).concat(fixtureIds))];
    const parity: Json[] = [];
    for (let start = 0; start < idSet.length; start += 500) {
      const chunk = idSet.slice(start, start + 500);
      parity.push(...runSqlite(`SELECT d.id, d.status, d.publisher_org_id, p.id AS product_id, p.visibility, p.owner_org_id
        FROM dc_systems d LEFT JOIN products p ON p.spec_table = 'dc_systems' AND p.spec_id = CAST(d.id AS TEXT)
        WHERE d.id IN (${chunk.map(sqlInt).join(", ")}) ORDER BY d.id`));
    }
    const byRow = new Map<number, Json[]>();
    for (const row of parity) byRow.set(Number(row.id), [...(byRow.get(Number(row.id)) ?? []), row]);
    for (const [id, productRows] of byRow) {
      if (productRows.length !== 1) return `row ${id} has ${productRows.length} products`;
      const row = productRows[0];
      if (row.product_id === null || row.product_id === undefined) return `row ${id} has no product`;
      if (row.visibility === "public" && row.status !== "published") return `row ${id} is public but ${String(row.status)}`;
      if (row.visibility === "org_private" && row.owner_org_id !== row.publisher_org_id) return `row ${id} owner mismatch`;
    }
    if (byRow.size !== idSet.length) return `parity covered ${byRow.size} of ${idSet.length} rows`;
    const publisherId = Number(scalar(`SELECT id FROM dc_systems WHERE system_code = ${sqlLit(P1)}`) ?? -1);
    const publisherProduct = runSqlite(`SELECT visibility, owner_org_id FROM products WHERE id = 'prd_dcs_${publisherId}'`)[0];
    return publisherProduct?.visibility === "org_private" && publisherProduct?.owner_org_id === ctx.publisher.orgId
      ? null
      : `publisher product=${clip(publisherProduct)}`;
  }

  /** RA-717e: a signed-in caller sees the published systems, an anonymous one sees none. */
  async function legE(): Promise<Verdict> {
    const signed = await request("/api/v1/products?category=standard_system&limit=200", { cookie: ctx.third.session });
    if (signed.status !== 200) return `signed-in list ${signed.status} ${clip(signed.raw)}`;
    const result = resultOf(signed);
    const items = Array.isArray(result.products) ? (result.products as Json[]) : [];
    if (Number(result.total) < 1) return `signed-in total=${String(result.total)}`;
    const e1Ids = new Set(capturedExport("RA-717e").byId.keys());
    if (!items.some((item) => e1Ids.has(String(item.spec_id)))) return "no seeded standard system in the signed-in list";
    const anonymous = await request("/api/v1/products?category=standard_system&limit=200", { cookie: null });
    if (anonymous.status !== 200) return `anonymous list ${anonymous.status} ${clip(anonymous.raw)}`;
    const anonResult = resultOf(anonymous);
    if (Number(anonResult.total) !== 0) return `anonymous total=${String(anonResult.total)}`;
    const anonItems = Array.isArray(anonResult.products) ? (anonResult.products as Json[]) : [];
    return anonItems.some((item) => item.spec_table === "dc_systems") ? "anonymous list carries a dc_systems item" : null;
  }

  /** S40: seed, read the fixture rows and their products back, clean up; records no leg. */
  function seedOnlyCheck(): FixtureCheck {
    try {
      assertMigration();
      seed();
      insertFixtureRows();
      const fixtures = count(`SELECT COUNT(*) AS n FROM dc_systems WHERE system_code IN (${[F1, F2, F3].map(sqlLit).join(", ")})`);
      const published = count(`SELECT COUNT(*) AS n FROM dc_systems WHERE system_code IN (${[F1, F2, F3].map(sqlLit).join(", ")}) AND status = 'published'`);
      const products = count(`SELECT COUNT(*) AS n FROM products WHERE spec_table = 'dc_systems' AND spec_id IN
        (SELECT CAST(id AS TEXT) FROM dc_systems WHERE system_code IN (${[F1, F2, F3].map(sqlLit).join(", ")}))`);
      const sessions = count(`SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN
        (${[ctx.operator.id, ctx.publisher.userId, ctx.third.userId].map(sqlLit).join(", ")})`);
      const grant = count(`SELECT COUNT(*) AS n FROM capability_grants WHERE org_id = ${sqlLit(ctx.publisher.orgId)} AND capability = 'C1' AND status = 'active'`);
      if (fixtures !== 3 || published !== 3 || products !== 3 || sessions !== 3 || grant !== 1) {
        return { ok: false, detail: `read back rows=${fixtures} published=${published} products=${products} sessions=${sessions} grant=${grant}` };
      }
      return { ok: true, detail: `fixture read back (rows=${fixtures} published=${published} products=${products} sessions=${sessions})` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    } finally {
      cleanup();
    }
  }

  function leftBehind(): string {
    const owned = runSqlite("SELECT system_code FROM dc_systems")
      .filter((row) => String(row.system_code ?? "").startsWith(RA_PREFIX)).length;
    return String(owned);
  }

  return {
    cleanup, seed, assertMigration, leftBehind, seedOnlyCheck,
    legs: { f: legF, a: legA, b: legB, c: legC, d: legD, e: legE },
  };
}
