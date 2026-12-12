/**
 * EBATT-664 (MT_P1A_S3R) Sprint 5: the party-scoped quote read and line confirmation, over real
 * SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts).
 *
 * Uses the shipped 0086, 0087 and 0088 migrations over stub/real parent tables, exactly as the
 * Sprint 4 create test does. The adapter's `run()` reports `meta.changes` because the confirm path
 * reads it; the Sprint 4 adapter returned `meta: {}`, which would make every confirm look like
 * `line_not_found` — a harness bug, not a code bug (§19.3 item 3b).
 *
 * Proves: seller/buyer cost masking (I15), A9 draft visibility, read-time firmness (02 I13), the
 * confirm guards and the A11 in-UPDATE draft condition, cache refresh and idempotency.
 * Does NOT prove: the route wiring or runtime behaviour (Sprint 7, spec §8.A) or production D1.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { MembershipRole } from "@/lib/orgs/types";
import {
  FIRMNESS_SQL,
  confirmQuoteLine,
  getQuoteViewForActor,
} from "@/lib/quotes/quote-view";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** The one migration file with `suffix`. */
function migration(suffix: string): string {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return read(files[0]);
}

/** The `CREATE TABLE …` block starting at `marker`, through its `);` / `) STRICT;` terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

const usersDdl = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
const manufacturersDdl = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const profilesDdl = extractDdl("0009_quote-engine.sql", "CREATE TABLE manufacturer_profiles (");
const junctionDdl = extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_request_manufacturers (");
const projectContextsDdl = extractDdl(
  "0027_project-contexts.sql",
  "CREATE TABLE IF NOT EXISTS project_contexts (",
);
const quoteRequestsDdl = extractDdl(
  "0072_quote-requests-source-type-codification.sql",
  "CREATE TABLE quote_requests_new (",
).replace("quote_requests_new", "quote_requests");
const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) =>
    typeof value === "boolean" ? Number(value) : value === undefined ? null : value,
  );

/** A D1Database-shaped adapter; `run()` reports the engine's change count at `meta.changes`. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const statement = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
      },
      all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
      first: async () => statement.all(...args)[0] ?? null,
      run: async () => {
        const info = statement.run(...args);
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
      execute: () => statement.all(...args),
    };
    return prepared;
  };

  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          statement.execute();
          return { results: [], success: true, meta: {} };
        });
        handle.exec("COMMIT");
        return results;
      } catch (err) {
        handle.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return db as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] => handle.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);

/** Stub/real parent tables, the fixture users, then the three real migrations. */
function applySchema(): void {
  handle.exec(usersDdl);
  handle.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);");
  handle.exec(manufacturersDdl);
  handle.exec(profilesDdl);
  handle.exec("CREATE TABLE quote_responses (id TEXT PRIMARY KEY);");
  handle.exec(projectContextsDdl);
  handle.exec(quoteRequestsDdl);
  handle.exec(migration("quote-buyer-identity"));
  handle.exec(junctionDdl);

  // Before 0086: its personal-org/membership backfill creates org_u_<id> for every row.
  handle.exec(`
    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');
    INSERT INTO users (id, email, email_verified, email_domain, domain_type, tenant_id, role) VALUES
      ('u_seller', 'seller@kereru.example', 1, 'kereru.example', 'business', 'kereru', 'user'),
      ('u_buyer', 'buyer@example.test', 1, 'example.test', 'business', 'ebatt', 'user'),
      ('u_viewer', 'viewer@example.test', 1, 'example.test', 'business', 'ebatt', 'user'),
      ('u_stranger', 'stranger@example.test', 1, 'example.test', 'business', 'kereru', 'user');
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');");
  handle.exec(migration("rfq-invitations"));
  handle.exec(migration("generic-quotes-markets"));
}

function makeActor(
  orgId: string | null,
  role: MembershipRole | null,
  canSeeCost = false,
): ActorContext | undefined {
  if (orgId === null) return undefined;
  return {
    org: {
      id: orgId,
      slug: orgId,
      kind: orgId.startsWith("org_u_") ? "personal" : "business",
      name: orgId,
    },
    membershipRole: role,
    projectAccess: "all",
    canSeeCost,
    capabilities: [],
    isOperatorStaff: false,
  };
}

const seller = (canSeeCost = true): ActorContext | undefined =>
  makeActor("org_kereru", "member", canSeeCost);
const buyer = (role: MembershipRole = "member"): ActorContext | undefined =>
  makeActor(personalOrgId("u_buyer"), role);
const personalOrgId = (userId: string): string => `org_u_${userId}`;

interface QuoteSeed {
  id: string;
  sellerOrgId?: string;
  buyerOrgId?: string | null;
  rfqId?: string | null;
  status?: string;
  firmness?: string;
  validUntil?: string | null;
  taxResolved?: number;
  currency?: string;
  marketId?: string;
  taxName?: string;
  taxRateBp?: number;
  subtotalMinor?: number;
  taxMinor?: number;
  totalMinor?: number;
  discloseSupplier?: number;
}

function seedQuote(seed: QuoteSeed): void {
  const sellerOrgId = seed.sellerOrgId ?? "org_kereru";
  const buyerOrgId = seed.buyerOrgId === undefined ? personalOrgId("u_buyer") : seed.buyerOrgId;
  const rfqId = seed.rfqId === undefined ? null : seed.rfqId;
  const validUntil = seed.validUntil === undefined ? "2030-01-31" : seed.validUntil;
  handle.exec(`
    INSERT INTO quotes
      (id, seller_org_id, buyer_org_id, rfq_id, version, status, firmness, valid_until, currency,
       market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor,
       disclose_supplier)
    VALUES (${lit(seed.id)}, ${lit(sellerOrgId)},
            ${buyerOrgId === null ? "NULL" : lit(buyerOrgId)},
            ${rfqId === null ? "NULL" : lit(rfqId)},
            1, ${lit(seed.status ?? "draft")}, ${lit(seed.firmness ?? "indicative")},
            ${validUntil === null ? "NULL" : lit(validUntil)},
            ${lit(seed.currency ?? "AUD")}, ${lit(seed.marketId ?? "AU")},
            ${lit(seed.taxName ?? "GST")}, ${seed.taxRateBp ?? 1000},
            ${seed.taxResolved ?? 1}, ${seed.subtotalMinor ?? 250000},
            ${seed.taxMinor ?? 25000}, ${seed.totalMinor ?? 275000},
            ${seed.discloseSupplier ?? 0});
  `);
}

/** Seed an RFQ carrying the stored buyer identity snapshot (EBATT-866). */
function seedRfq(
  id: string,
  buyerName: string | null = null,
  buyerCompany: string | null = null,
): void {
  handle.exec(`
    INSERT INTO quote_requests
      (id, user_id, title, source_type, quantity, status, buyer_name, buyer_company)
    VALUES (${lit(id)}, 'u_buyer', ${lit(`RFQ ${id}`)}, 'manual', 1, 'submitted',
            ${buyerName === null ? "NULL" : lit(buyerName)},
            ${buyerCompany === null ? "NULL" : lit(buyerCompany)});
  `);
}

interface LineSeed {
  kind?: string;
  quantity?: number;
  unitPriceMinor?: number;
  lineTotalMinor?: number;
  costMinor?: number | null;
  taxable?: number;
  supplierOrgId?: string;
  sourcedFromLineId?: string | null;
  confirmation?: string;
  confirmedAt?: string | null;
  engineCheck?: string | null;
  snapshotJson?: string;
}

function seedLine(quoteId: string, lineNo: number, seed: LineSeed = {}): void {
  const costMinor = seed.costMinor === undefined ? 80000 : seed.costMinor;
  const sourcedFromLineId =
    seed.sourcedFromLineId === undefined ? null : seed.sourcedFromLineId;
  handle.exec(`
    INSERT INTO quote_lines
      (id, quote_id, line_no, kind, description, supplier_org_id, sourced_from_line_id,
       quantity, unit_price_minor, line_total_minor, cost_minor, tax_rate_bp, taxable,
       confirmation, confirmed_at, engine_check, snapshot_json)
    VALUES (${lit(lineId(quoteId, lineNo))}, ${lit(quoteId)}, ${lineNo},
            ${lit(seed.kind ?? "product")}, ${lit(`Line ${lineNo}`)},
            ${lit(seed.supplierOrgId ?? "org_kereru")},
            ${sourcedFromLineId === null ? "NULL" : lit(sourcedFromLineId)},
            ${seed.quantity ?? 2}, ${seed.unitPriceMinor ?? 100000},
            ${seed.lineTotalMinor ?? 200000},
            ${costMinor === null ? "NULL" : String(costMinor)},
            1000, ${seed.taxable ?? 1}, ${lit(seed.confirmation ?? "indicative")},
            ${seed.confirmedAt === undefined || seed.confirmedAt === null ? "NULL" : lit(seed.confirmedAt)},
            ${seed.engineCheck === undefined || seed.engineCheck === null ? "NULL" : lit(seed.engineCheck)},
            ${lit(seed.snapshotJson ?? '{"kind":"product"}')});
  `);
}

const lineId = (quoteId: string, lineNo: number): string => `ql_${quoteId}_${lineNo}`;

function lineRow(quoteId: string, lineNo: number): Row {
  return rows(
    `SELECT * FROM quote_lines WHERE quote_id = ${lit(quoteId)} AND line_no = ${lineNo}`,
  )[0];
}

function quoteRow(quoteId: string): Row {
  return rows(`SELECT * FROM quotes WHERE id = ${lit(quoteId)}`)[0];
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  applySchema();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-664 Sprint 5 — party-scoped quote read", () => {
  it("should show cost and provenance only to a seller with canSeeCost", async () => {
    seedQuote({ id: "q_mask" });
    seedLine("q_mask", 1);
    seedLine("q_mask", 2, { sourcedFromLineId: lineId("q_mask", 1) });

    const seen = await getQuoteViewForActor(db, "q_mask", seller(true));
    expect(seen).not.toBeNull();
    expect(seen?.viewer).toBe("seller");
    expect(seen?.lines.map((line) => line.costMinor)).toEqual([80000, 80000]);
    expect(seen?.lines.map((line) => line.sourcedFromLineId)).toEqual([
      null,
      lineId("q_mask", 1),
    ]);
    expect(seen?.subtotalMinor).toBe(250000);
    expect(seen?.taxMinor).toBe(25000);
    expect(seen?.totalMinor).toBe(275000);
    expect(seen?.currency).toBe("AUD");
    expect(seen?.marketId).toBe("AU");
    expect(seen?.taxName).toBe("GST");
    expect(seen?.taxRateBp).toBe(1000);

    const blind = await getQuoteViewForActor(db, "q_mask", seller(false));
    expect(blind?.viewer).toBe("seller");
    expect(blind?.lines.map((line) => line.costMinor)).toEqual([null, null]);
    expect(blind?.lines.map((line) => line.sourcedFromLineId)).toEqual([null, null]);
  });

  it("should mask a buyer's costs and supplier until the seller discloses", async () => {
    seedQuote({ id: "q_buyer", status: "issued" });
    seedLine("q_buyer", 1);
    seedQuote({ id: "q_buyer_disclosed", status: "issued", discloseSupplier: 1 });
    seedLine("q_buyer_disclosed", 1);

    const hidden = await getQuoteViewForActor(db, "q_buyer", buyer());
    expect(hidden?.viewer).toBe("buyer");
    expect(hidden?.lines[0].costMinor).toBeNull();
    expect(hidden?.lines[0].sourcedFromLineId).toBeNull();
    expect(hidden?.lines[0].supplierOrgId).toBeNull();
    expect(hidden?.subtotalMinor).toBe(250000);
    expect(hidden?.totalMinor).toBe(275000);

    const disclosed = await getQuoteViewForActor(db, "q_buyer_disclosed", buyer());
    expect(disclosed?.lines[0].supplierOrgId).toBe("org_kereru");
  });

  it("should scope reads to the two parties and hide a draft from its buyer (A9)", async () => {
    seedQuote({ id: "q_scoped" });
    seedLine("q_scoped", 1);

    const stranger = makeActor(personalOrgId("u_stranger"), "owner");
    expect(await getQuoteViewForActor(db, "q_scoped", stranger)).toBeNull();
    expect(await getQuoteViewForActor(db, "q_scoped", undefined)).toBeNull();
    expect(await getQuoteViewForActor(db, "q_missing", seller())).toBeNull();

    // A9: a draft is seller-only, so the buyer's read is a 404 at the route.
    expect(await getQuoteViewForActor(db, "q_scoped", buyer())).toBeNull();
    expect(await getQuoteViewForActor(db, "q_scoped", seller())).not.toBeNull();
  });

  it("should recompute firmness on read without touching the stored cache", async () => {
    seedQuote({ id: "q_stale", firmness: "firm", validUntil: "2020-01-01", taxResolved: 1 });
    seedLine("q_stale", 1, { confirmation: "confirmed" });
    seedLine("q_stale", 2, { confirmation: "confirmed" });

    const view = await getQuoteViewForActor(db, "q_stale", seller());
    expect(view?.firmness).toBe("indicative");
    expect(view?.firmnessReasons).toEqual(["valid_until_passed"]);
    expect(quoteRow("q_stale").firmness).toBe("firm");
  });

  it("should read the buyer identity snapshot only for an RFQ-linked quote", async () => {
    seedRfq("rfq_identity", "Ada Lovelace", "Analytical Engines Ltd");
    seedQuote({ id: "q_identity", rfqId: "rfq_identity", status: "issued" });
    seedLine("q_identity", 1);

    const withRfq = await getQuoteViewForActor(db, "q_identity", seller());
    expect(withRfq?.buyerName).toBe("Ada Lovelace");
    expect(withRfq?.buyerCompany).toBe("Analytical Engines Ltd");

    seedQuote({ id: "q_no_rfq", rfqId: null, status: "issued" });
    seedLine("q_no_rfq", 1);
    const withoutRfq = await getQuoteViewForActor(db, "q_no_rfq", seller());
    expect(withoutRfq?.buyerName).toBeNull();
    expect(withoutRfq?.buyerCompany).toBeNull();
  });
});

describe("EBATT-664 Sprint 5 — line confirmation", () => {
  it("should confirm only the targeted line and return the refreshed view", async () => {
    seedQuote({ id: "q_confirm" });
    seedLine("q_confirm", 1);
    seedLine("q_confirm", 2);

    const result = await confirmQuoteLine(db, "q_confirm", 2, seller());
    if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
    expect(result.view.lines.map((line) => line.confirmation)).toEqual([
      "indicative",
      "confirmed",
    ]);
    expect(lineRow("q_confirm", 1).confirmation).toBe("indicative");
    expect(lineRow("q_confirm", 2).confirmation).toBe("confirmed");
  });

  it("should classify every guard before writing", async () => {
    seedQuote({ id: "q_line_missing" });
    seedLine("q_line_missing", 1);
    seedQuote({ id: "q_issued", status: "issued" });
    seedLine("q_issued", 1);
    seedQuote({ id: "q_read_only" });
    seedLine("q_read_only", 1);

    expect(await confirmQuoteLine(db, "q_nope", 1, seller())).toEqual({
      ok: false,
      error: "quote_not_found",
    });
    expect(await confirmQuoteLine(db, "q_line_missing", 9, seller())).toEqual({
      ok: false,
      error: "line_not_found",
    });
    expect(await confirmQuoteLine(db, "q_issued", 1, seller())).toEqual({
      ok: false,
      error: "not_draft",
    });
    expect(await confirmQuoteLine(db, "q_read_only", 1, makeActor("org_kereru", "viewer"))).toEqual(
      { ok: false, error: "read_only" },
    );
    expect(
      await confirmQuoteLine(db, "q_line_missing", 1, makeActor(personalOrgId("u_stranger"), "owner")),
    ).toEqual({ ok: false, error: "not_seller" });
    expect(await confirmQuoteLine(db, "q_line_missing", 1, undefined)).toEqual({
      ok: false,
      error: "not_seller",
    });

    expect(lineRow("q_line_missing", 1).confirmation).toBe("indicative");
    expect(lineRow("q_issued", 1).confirmation).toBe("indicative");
  });

  it("should refresh the cache and repeat confirmation idempotently", async () => {
    seedQuote({ id: "q_cache" });
    seedLine("q_cache", 1);
    seedLine("q_cache", 2);

    const first = await confirmQuoteLine(db, "q_cache", 1, seller());
    if (!first.ok) throw new Error(`expected ok, got ${first.error}`);
    expect(first.view.firmness).toBe("indicative");
    expect(first.view.firmnessReasons).toEqual(["line_unconfirmed"]);

    const second = await confirmQuoteLine(db, "q_cache", 2, seller());
    if (!second.ok) throw new Error(`expected ok, got ${second.error}`);
    expect(second.view.firmness).toBe("firm");
    expect(second.view.firmnessReasons).toEqual([]);
    expect(quoteRow("q_cache").firmness).toBe("firm");

    const firstConfirmedAt = lineRow("q_cache", 1).confirmed_at;
    // datetime('now') is second-resolution: backdate before asserting that the repeat moves it.
    handle.exec(`
      UPDATE quote_lines SET updated_at = datetime('now', '-1 hour')
       WHERE quote_id = 'q_cache' AND line_no = 1;
      UPDATE quotes SET updated_at = datetime('now', '-1 hour') WHERE id = 'q_cache';
    `);
    const backdatedLine = String(lineRow("q_cache", 1).updated_at);
    const backdatedQuote = String(quoteRow("q_cache").updated_at);

    const repeat = await confirmQuoteLine(db, "q_cache", 1, seller());
    if (!repeat.ok) throw new Error(`expected ok, got ${repeat.error}`);
    expect(lineRow("q_cache", 1).confirmed_at).toBe(firstConfirmedAt);
    expect(String(lineRow("q_cache", 1).updated_at) > backdatedLine).toBe(true);
    expect(String(quoteRow("q_cache").updated_at) > backdatedQuote).toBe(true);
    expect(count("SELECT COUNT(*) AS n FROM quote_lines WHERE quote_id = 'q_cache'")).toBe(2);
  });
});

describe("EBATT-887 — the firmness cache write is draft-only", () => {
  it("should leave an accepted quote's firmness and updated_at unchanged", async () => {
    seedQuote({ id: "q_guard_accepted", status: "accepted", firmness: "indicative" });
    handle.exec(
      "UPDATE quotes SET updated_at = '2020-01-01 00:00:00' WHERE id = 'q_guard_accepted';",
    );

    const result = await db.prepare(FIRMNESS_SQL).bind("firm", "q_guard_accepted").run();
    expect(Number(result.meta?.changes)).toBe(0);
    expect(quoteRow("q_guard_accepted").firmness).toBe("indicative");
    expect(String(quoteRow("q_guard_accepted").updated_at)).toBe("2020-01-01 00:00:00");
  });

  it("should still refresh a draft quote's cache and move its updated_at", async () => {
    seedQuote({ id: "q_guard_draft", firmness: "indicative" });
    handle.exec(
      "UPDATE quotes SET updated_at = '2020-01-01 00:00:00' WHERE id = 'q_guard_draft';",
    );

    const result = await db.prepare(FIRMNESS_SQL).bind("firm", "q_guard_draft").run();
    expect(Number(result.meta?.changes)).toBe(1);
    expect(quoteRow("q_guard_draft").firmness).toBe("firm");
    expect(String(quoteRow("q_guard_draft").updated_at) > "2020-01-01 00:00:00").toBe(true);
  });
});
