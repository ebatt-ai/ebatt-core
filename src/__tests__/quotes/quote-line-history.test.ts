/**
 * EBATT-666 Sprint 3: `QuoteView.lineHistory`, derived on every read from the RFQ's stored
 * `equipment_rack` source and the stored quote lines (spec §2.5, §4.6; amendment A1).
 *
 * Real SQLite (`node:sqlite` through `scripts/lib/local-d1-sqlite.ts`) with the shipped 0086,
 * 0087 and 0088 migrations, copying `quote-view.test.ts`'s harness (not exported, same rule as
 * Sprint 2). A1: a confirmed entry carries only quote-line facts — its own model and null
 * envelope fields — so the full-object `toEqual` assertions fail if the source leaks in.
 *
 * Proves: envelope/confirmed entry contents, the cross-product of source and quote lines,
 * buyer/seller parity on an issued quote, the additive-empty cases (manual RFQ, no RFQ, missing
 * RFQ row, malformed source) and that each side of the history reads its own stored row.
 * Does NOT prove: route wiring or runtime behaviour (RA-666a–h), production D1.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { MembershipRole } from "@/lib/orgs/types";
import { getQuoteViewForActor } from "@/lib/quotes/quote-view";
import type { QuoteLineHistory } from "@/lib/quotes/quote-types";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

function migration(suffix: string): string {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return read(files[0]);
}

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

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) =>
    typeof value === "boolean" ? Number(value) : value === undefined ? null : value,
  );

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

  handle.exec(`
    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');
    INSERT INTO users (id, email, email_verified, email_domain, domain_type, tenant_id, role) VALUES
      ('u_seller', 'seller@kereru.example', 1, 'kereru.example', 'business', 'kereru', 'user'),
      ('u_buyer', 'buyer@example.test', 1, 'example.test', 'business', 'ebatt', 'user');
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');");
  handle.exec(migration("rfq-invitations"));
  handle.exec(migration("generic-quotes-markets"));
}

function makeActor(orgId: string, role: MembershipRole, canSeeCost = false): ActorContext {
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

const seller = (canSeeCost = true): ActorContext =>
  makeActor("org_kereru", "member", canSeeCost);
const buyer = (): ActorContext => makeActor("org_u_u_buyer", "member");

interface QuoteSeed {
  id: string;
  rfqId?: string | null;
  status?: string;
  firmness?: string;
  currency?: string;
}

/** Inserts a quotes row; `rfqId` defaults to the id of a matching RFQ when one was seeded. */
function seedQuote(seed: QuoteSeed): void {
  const rfqId = seed.rfqId === undefined ? null : seed.rfqId;
  handle.exec(`
    INSERT INTO quotes
      (id, seller_org_id, buyer_org_id, rfq_id, version, status, firmness, valid_until, currency,
       market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor,
       disclose_supplier)
    VALUES (${lit(seed.id)}, 'org_kereru', 'org_u_u_buyer',
            ${rfqId === null ? "NULL" : lit(rfqId)},
            1, ${lit(seed.status ?? "draft")}, ${lit(seed.firmness ?? "indicative")},
            '2030-01-31', ${lit(seed.currency ?? "AUD")}, 'AU', 'GST', 1000, 1,
            250000, 25000, 275000, 0);
  `);
}

/** A quotes row whose rfq_id names no stored RFQ (the FK is bypassed for this one fixture). */
function seedQuoteWithDanglingRfq(id: string, rfqId: string): void {
  handle.exec("PRAGMA foreign_keys = OFF");
  try {
    seedQuote({ id, rfqId });
  } finally {
    handle.exec("PRAGMA foreign_keys = ON");
  }
}

function seedRfq(id: string, sourceType: string, sourceDataJson: string | null): void {
  handle.exec(`
    INSERT INTO quote_requests (id, user_id, title, source_type, source_data_json)
    VALUES (${lit(id)}, 'u_buyer', ${lit(`RFQ ${id}`)}, ${lit(sourceType)},
            ${sourceDataJson === null ? "NULL" : lit(sourceDataJson)});
  `);
}

interface LineSeed {
  confirmation?: string;
  confirmedAt?: string | null;
  model?: string | null;
  unitPriceMinor?: number;
}

function seedLine(quoteId: string, lineNo: number, seed: LineSeed = {}): void {
  const confirmation = seed.confirmation ?? "indicative";
  const confirmedAt = seed.confirmedAt === undefined
    ? confirmation === "confirmed" ? "2026-01-02 03:04:05" : null
    : seed.confirmedAt;
  handle.exec(`
    INSERT INTO quote_lines
      (id, quote_id, line_no, kind, description, model, supplier_org_id, quantity,
       unit_price_minor, line_total_minor, cost_minor, tax_rate_bp, taxable, confirmation,
       confirmed_at, snapshot_json)
    VALUES (${lit(`ql_${quoteId}_${lineNo}`)}, ${lit(quoteId)}, ${lineNo},
            ${lit(lineNo === 1 ? "product" : "service")}, ${lit(`Line ${lineNo}`)},
            ${seed.model === undefined ? "NULL" : seed.model === null ? "NULL" : lit(seed.model)},
            'org_kereru', ${lineNo === 1 ? 2 : 1}, ${seed.unitPriceMinor ?? (lineNo === 1 ? 100000 : 50000)},
            ${(seed.unitPriceMinor ?? (lineNo === 1 ? 100000 : 50000)) * (lineNo === 1 ? 2 : 1)},
            NULL, 1000, 1, ${lit(confirmation)},
            ${confirmedAt === null ? "NULL" : lit(confirmedAt)},
            '{"kind":"product"}');
  `);
}

const SOURCE_ONE = JSON.stringify({
  version: 1,
  projectId: null,
  sceneRackId: "el_rack",
  profileId: "pf_rack",
  lines: [
    {
      lineNo: 1, componentId: "cmp_r", componentType: "rectifier_module",
      modelNumber: "RA666-R", label: "Rectifier", quantity: 1,
      envelope: { ruHeight: 1, widthMm: 483, depthMm: 300, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
      reviewStatus: "unreviewed", provenance: "catalog",
    },
    {
      lineNo: 2, componentId: "cmp_s", componentType: "subrack",
      modelNumber: "RA666-S", label: "Subrack", quantity: 1,
      envelope: { ruHeight: 2, widthMm: 483, depthMm: null, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
      reviewStatus: "unreviewed", provenance: "catalog",
    },
  ],
});

const ENVELOPE_ONE = {
  state: "envelope", label: "Indicative (envelope)", at: null,
  modelNumber: "RA666-R", ruHeight: 1, widthMm: 483, depthMm: 300, weightKg: null,
  unitPriceMinor: null, currency: null,
};
const ENVELOPE_TWO = {
  state: "envelope", label: "Indicative (envelope)", at: null,
  modelNumber: "RA666-S", ruHeight: 2, widthMm: 483, depthMm: null, weightKg: null,
  unitPriceMinor: null, currency: null,
};

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  applySchema();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-666 Sprint 3 — line history on the quote read", () => {
  it("should pair the stored envelope with the confirmed line (test 1, A1)", async () => {
    seedRfq("rfq_equipment", "equipment_rack", SOURCE_ONE);
    seedQuote({ id: "q_history", rfqId: "rfq_equipment" });
    seedLine("q_history", 1, { confirmation: "confirmed", model: "RA666-R", unitPriceMinor: 100000 });
    seedLine("q_history", 2, { model: "RA666-S", unitPriceMinor: 50000 });

    const view = await getQuoteViewForActor(db, "q_history", seller());
    expect(view).not.toBeNull();
    expect(view?.lineHistory).toEqual([
      {
        lineNo: 1,
        entries: [
          ENVELOPE_ONE,
          {
            state: "confirmed", label: "Vendor confirmed", at: "2026-01-02 03:04:05",
            modelNumber: "RA666-R", ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
            unitPriceMinor: 100000, currency: "AUD",
          },
        ],
      },
      { lineNo: 2, entries: [ENVELOPE_TWO] },
    ]);
  });

  it("should read nothing from the source on a confirmed entry (A1)", async () => {
    seedRfq("rfq_a1", "equipment_rack", SOURCE_ONE);
    seedQuote({ id: "q_a1", rfqId: "rfq_a1" });
    // The quote line names a different model than the source line with the same lineNo.
    seedLine("q_a1", 1, { confirmation: "confirmed", model: "X-9", unitPriceMinor: 123400 });

    const history = (await getQuoteViewForActor(db, "q_a1", seller()))?.lineHistory ?? [];
    expect(history).toEqual([
      {
        lineNo: 1,
        entries: [
          ENVELOPE_ONE,
          {
            state: "confirmed", label: "Vendor confirmed", at: "2026-01-02 03:04:05",
            modelNumber: "X-9", ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
            unitPriceMinor: 123400, currency: "AUD",
          },
        ],
      },
      { lineNo: 2, entries: [ENVELOPE_TWO] },
    ]);
  });

  it("should keep the confirmed model null when the quote line has no model (A1)", async () => {
    seedRfq("rfq_a1_null", "equipment_rack", SOURCE_ONE);
    seedQuote({ id: "q_a1_null", rfqId: "rfq_a1_null" });
    seedLine("q_a1_null", 1, { confirmation: "confirmed", model: null });

    const history = (await getQuoteViewForActor(db, "q_a1_null", seller()))?.lineHistory ?? [];
    expect(history[0]?.entries[1]?.modelNumber).toBeNull();
  });

  it("should leave lineHistory empty when the source cannot be read (test 2)", async () => {
    seedRfq("rfq_manual", "manual", null);
    seedQuote({ id: "q_manual", rfqId: "rfq_manual" });
    seedLine("q_manual", 1, { confirmation: "confirmed", model: "RA666-R" });

    const manual = await getQuoteViewForActor(db, "q_manual", seller());
    expect(manual?.lineHistory).toEqual([]);
    expect(manual?.subtotalMinor).toBe(250000);
    expect(manual?.lines).toHaveLength(1);

    seedQuote({ id: "q_no_rfq" });
    seedLine("q_no_rfq", 1);
    const noRfq = await getQuoteViewForActor(db, "q_no_rfq", seller());
    expect(noRfq?.lineHistory).toEqual([]);
    expect(noRfq?.lines).toHaveLength(1);

    seedQuoteWithDanglingRfq("q_missing_rfq", "rfq_absent");
    seedLine("q_missing_rfq", 1);
    expect((await getQuoteViewForActor(db, "q_missing_rfq", seller()))?.lineHistory).toEqual([]);

    seedRfq("rfq_bad_json", "equipment_rack", "not json");
    seedQuote({ id: "q_bad_json", rfqId: "rfq_bad_json" });
    seedLine("q_bad_json", 1);
    expect((await getQuoteViewForActor(db, "q_bad_json", seller()))?.lineHistory).toEqual([]);

    seedRfq("rfq_bad_shape", "equipment_rack", JSON.stringify({ version: 2 }));
    seedQuote({ id: "q_bad_shape", rfqId: "rfq_bad_shape" });
    seedLine("q_bad_shape", 1);
    expect((await getQuoteViewForActor(db, "q_bad_shape", seller()))?.lineHistory).toEqual([]);
  });

  it("should include each side of the line history on its own (test 3)", async () => {
    // Quote line 3 has no source line; source line 2 has no quote line.
    seedRfq("rfq_one_side", "equipment_rack", SOURCE_ONE);
    seedQuote({ id: "q_one_side", rfqId: "rfq_one_side" });
    seedLine("q_one_side", 1, { confirmation: "confirmed", model: "RA666-R" });
    seedLine("q_one_side", 3, { confirmation: "confirmed", model: "EXTRA-3", unitPriceMinor: 7000 });

    const history = (await getQuoteViewForActor(db, "q_one_side", seller()))?.lineHistory ?? [];
    expect(history.map((line) => line.lineNo)).toEqual([1, 2, 3]);
    expect(history[1]).toEqual({ lineNo: 2, entries: [ENVELOPE_TWO] });
    expect(history[2]).toEqual({
      lineNo: 3,
      entries: [
        {
          state: "confirmed", label: "Vendor confirmed", at: "2026-01-02 03:04:05",
          modelNumber: "EXTRA-3", ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
          unitPriceMinor: 7000, currency: "AUD",
        },
      ],
    });
  });

  it("should serve the same lineHistory to the buyer of an issued quote (test 4)", async () => {
    seedRfq("rfq_issued", "equipment_rack", SOURCE_ONE);
    seedQuote({ id: "q_issued", rfqId: "rfq_issued", status: "issued", firmness: "firm" });
    seedLine("q_issued", 1, { confirmation: "confirmed", model: "RA666-R" });
    seedLine("q_issued", 2, { confirmation: "confirmed", model: "RA666-S" });

    const sellerView = await getQuoteViewForActor(db, "q_issued", seller());
    const buyerView = await getQuoteViewForActor(db, "q_issued", buyer());
    expect(buyerView).not.toBeNull();
    expect(buyerView?.viewer).toBe("buyer");
    expect(buyerView?.lineHistory).toEqual(sellerView?.lineHistory);
    expect(buyerView?.lines.map((line) => line.costMinor)).toEqual([null, null]);
  });

  it("should follow each stored side when it changes (test 5)", async () => {
    seedRfq("rfq_edit", "equipment_rack", SOURCE_ONE);
    seedQuote({ id: "q_edit", rfqId: "rfq_edit" });
    seedLine("q_edit", 1, { confirmation: "confirmed", model: "RA666-R", unitPriceMinor: 100000 });

    const before = (await getQuoteViewForActor(db, "q_edit", seller()))?.lineHistory ?? [];
    expect(before[0]?.entries[1]?.unitPriceMinor).toBe(100000);

    handle.exec(`UPDATE quote_lines SET unit_price_minor = 111100 WHERE quote_id = 'q_edit' AND line_no = 1`);
    const priceChanged = (await getQuoteViewForActor(db, "q_edit", seller()))?.lineHistory ?? [];
    expect(priceChanged[0]?.entries[1]?.unitPriceMinor).toBe(111100);
    expect(priceChanged[0]?.entries[0]).toEqual(ENVELOPE_ONE);

    const reshaped = JSON.parse(SOURCE_ONE) as {
      lines: { modelNumber: string; envelope: { ruHeight: number } }[];
    };
    reshaped.lines[0].modelNumber = "RA666-R2";
    reshaped.lines[0].envelope.ruHeight = 4;
    handle.exec(
      `UPDATE quote_requests SET source_data_json = ${lit(JSON.stringify(reshaped))} WHERE id = 'rfq_edit'`,
    );
    const sourceChanged = (await getQuoteViewForActor(db, "q_edit", seller()))?.lineHistory ?? [];
    expect(sourceChanged[0]?.entries[0]).toMatchObject({ modelNumber: "RA666-R2", ruHeight: 4 });
    expect(sourceChanged[0]?.entries[1]?.unitPriceMinor).toBe(111100);
    expect(sourceChanged[0]?.entries[1]?.modelNumber).toBe("RA666-R");
  });

  it("should keep the existing view fields intact with the additive field", async () => {
    seedRfq("rfq_additive", "equipment_rack", SOURCE_ONE);
    seedQuote({ id: "q_additive", rfqId: "rfq_additive" });
    seedLine("q_additive", 1, { confirmation: "confirmed", model: "RA666-R" });
    seedLine("q_additive", 2, { model: "RA666-S" });

    const view = await getQuoteViewForActor(db, "q_additive", seller());
    expect(view?.viewer).toBe("seller");
    expect(view?.firmness).toBe("indicative");
    expect(view?.firmnessReasons).toEqual(["line_unconfirmed"]);
    expect(view?.status).toBe("draft");
    expect((view?.lineHistory as QuoteLineHistory[]).length).toBe(2);
  });
});
