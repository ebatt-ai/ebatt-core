/**
 * EBATT-884 Sprint 3 — statement verdicts.
 *
 * Real SQLite: the ownership lookup (a quote's own month, then the shipped read path), the
 * snapshot write, the repeat upsert, and B5's vendor-guarded write that changes zero rows and
 * returns null for another vendor. The parent tables' own DDL is applied (0088 quotes, 0009
 * quote_responses, 0003/0086 manufacturers, 0117 quote_letters) plus migration 0121, copying the
 * scaffolding of `lines.test.ts` rather than importing another test file.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../../../__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { findOwnLine, upsertVerdict } from "@/lib/statements/verdicts";
import type { StatementLine, StatementVendor } from "@/lib/statements/types";

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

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

const epoch = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

const ORG_VENDOR: StatementVendor = { kind: "org", ref: "org_seller", orgId: "org_seller" };
const OTHER_VENDOR: StatementVendor = { kind: "org", ref: "org_other", orgId: "org_other" };

interface VerdictRow {
  id: string;
  quote_kind: string;
  quote_ref: string;
  vendor_kind: string;
  vendor_ref: string;
  period: string;
  verdict: string;
  reason: string | null;
  order_value_minor: number | null;
  currency: string;
  fee_minor: number;
  decided_by: string;
  decided_at: string;
}

interface HistoryRow extends VerdictRow {
  verdict_id: string;
}

let sqlite: SqliteDb;
let db: D1Database;

function applyParentsAndMigration(): void {
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quotes ("));
  sqlite.exec(extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_responses ("));
  sqlite.exec(extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers ("));
  sqlite.exec("ALTER TABLE manufacturers ADD COLUMN org_id TEXT REFERENCES organisations(id);");
  sqlite.exec(extractDdl("0117_quote-letters.sql", "CREATE TABLE quote_letters ("));
  sqlite.exec(migrationSql("vendor-statements"));
  sqlite.exec(migrationSql("statement-verdict-history"));
  // A3: `findOwnLine` now runs `statementEntriesEnabled`, which reads this stub and 0126.
  sqlite.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT, product_name TEXT,
    owner_org_id TEXT, site_settings TEXT);`);
  sqlite.exec(migrationSql("engineering-charges"));
}

/** A branded tenant the gate reads; `settings` NULL means the defaults (gate off). */
function insertTenant(id: string, ownerOrgId: string, settings: string | null): void {
  sqlite.exec(`
    INSERT INTO tenants (id, display_name, product_name, owner_org_id, site_settings)
    VALUES (${lit(id)}, 'RA EC 907', 'RA EC 907', ${lit(ownerOrgId)},
      ${settings === null ? "NULL" : lit(settings)});
  `);
}

/** The delivery marker NR_S4 writes; the statement adds the credit back to the order value. */
function insertDeliveredCharge(
  id: string, quoteId: string, vendorOrgId: string, creditedMinor: number,
): void {
  sqlite.exec(`
    INSERT INTO engineering_charges
      (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
       received_amount_minor, received_currency, received_at, delivered_quote_id,
       credited_amount_minor, credited_currency)
    VALUES
      (${lit(id)}, 'req_charge', 't_seller', ${lit(vendorOrgId)}, 'org_buyer', 'u_buyer',
       'delivered', ${creditedMinor}, 'AUD', '2026-11-05T00:00:00.000Z', ${lit(quoteId)},
       ${creditedMinor}, 'AUD');
  `);
}

function insertGenericQuote(
  id: string,
  sellerOrgId: string,
  status: string,
  updatedAt: string,
  totalMinor: number,
): void {
  sqlite.exec(`
    INSERT INTO quotes
      (id, seller_org_id, currency, market_id, tax_name, tax_rate_bp, total_minor, status, updated_at)
    VALUES
      (${lit(id)}, ${lit(sellerOrgId)}, 'AUD', 'AU', 'GST', 1000, ${totalMinor},
       ${lit(status)}, ${lit(updatedAt)});
  `);
}

function insertLegacyResponse(input: {
  id: string;
  quoteRequestId: string;
  manufacturerId: number;
  total: number | null;
  unit: number;
  quantity: number;
  currency: string;
  status: string;
  reviewedAt: number | null;
}): void {
  sqlite.exec(`
    INSERT INTO quote_responses
      (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
       offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
       unit_price_currency, total_price_amount, quantity_offered, lead_time_days, status,
       reviewed_at)
    VALUES
      (${lit(input.id)}, ${lit(input.quoteRequestId)}, ${input.manufacturerId}, '{}', 'Model',
       'LiFePO4', 100, 48, ${input.unit}, ${lit(input.currency)},
       ${input.total === null ? "NULL" : input.total}, ${input.quantity}, 30, ${lit(input.status)},
       ${input.reviewedAt === null ? "NULL" : input.reviewedAt});
  `);
}

function seed(): void {
  sqlite.exec(`
    INSERT INTO manufacturers (id, name, org_id) VALUES
      (1, 'Manufacturer One', 'org_seller'),
      (2, 'Manufacturer Two', NULL);
  `);

  insertGenericQuote("q_accept", "org_seller", "accepted", "2026-11-10 08:00:00", 250000);
  insertGenericQuote("q_other_org", "org_other", "accepted", "2026-11-11 08:00:00", 400000);

  insertLegacyResponse({
    id: "qr_a",
    quoteRequestId: "req_1",
    manufacturerId: 1,
    total: 1234.5,
    unit: 100,
    quantity: 2,
    currency: "AUD",
    status: "accepted",
    reviewedAt: epoch("2026-11-05T00:00:00Z"),
  });
  insertLegacyResponse({
    id: "qr_null_reviewed",
    quoteRequestId: "req_3",
    manufacturerId: 1,
    total: 50,
    unit: 50,
    quantity: 1,
    currency: "AUD",
    status: "accepted",
    reviewedAt: null,
  });
  insertLegacyResponse({
    id: "qr_other_vendor",
    quoteRequestId: "req_5",
    manufacturerId: 2,
    total: 70,
    unit: 70,
    quantity: 1,
    currency: "AUD",
    status: "accepted",
    reviewedAt: epoch("2026-11-07T00:00:00Z"),
  });
}

function rows(): VerdictRow[] {
  return sqlite.prepare("SELECT * FROM statement_line_verdicts ORDER BY id").all() as unknown as VerdictRow[];
}

function historyRows(): HistoryRow[] {
  return sqlite.prepare("SELECT * FROM statement_line_verdict_history ORDER BY rowid")
    .all() as unknown as HistoryRow[];
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  // node:sqlite enables foreign keys by default; this suite proves the read/write SQL, whose parent
  // tables are created from their own DDL without their own FK parents (see the helper header).
  sqlite.exec("PRAGMA foreign_keys = OFF");
  applyParentsAndMigration();
  seed();
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

async function acceptedGeneric(): Promise<StatementLine> {
  const line = await findOwnLine(db, ORG_VENDOR, "generic", "q_accept");
  if (line === null) throw new Error("q_accept is not visible to its own vendor");
  return line;
}

describe("findOwnLine", () => {
  it("finds the vendor's own accepted generic line and its period", async () => {
    const line = await findOwnLine(db, ORG_VENDOR, "generic", "q_accept");
    expect(line).not.toBeNull();
    expect(line?.quoteKind).toBe("generic");
    expect(line?.vendor).toEqual({ kind: "org", ref: "org_seller", orgId: "org_seller" });
    expect(line?.period).toBe("2026-11");
  });

  it("returns null for another organisation's quote", async () => {
    expect(await findOwnLine(db, ORG_VENDOR, "generic", "q_other_org")).toBeNull();
  });

  it("finds an accepted legacy line, rejects another manufacturer's and a NULL reviewed_at", async () => {
    const line = await findOwnLine(db, ORG_VENDOR, "legacy", "req_1");
    expect(line?.quoteKind).toBe("legacy");
    expect(line?.period).toBe("2026-11");
    expect(await findOwnLine(db, ORG_VENDOR, "legacy", "req_5")).toBeNull();
    expect(await findOwnLine(db, ORG_VENDOR, "legacy", "req_3")).toBeNull();
  });
});

describe("findOwnLine A3 — the snapshot is the value the vendor saw", () => {
  it("(a) gate on: a quote named by a delivered charge stores total_minor + credited_amount_minor", async () => {
    insertTenant("t_seller", "org_seller", '{"engineeringCharge":true}');
    insertDeliveredCharge("ec_accept", "q_accept", "org_seller", 50000);

    const line = await acceptedGeneric();
    expect(line.orderValueMinor).toBe(300000);
    await upsertVerdict(db, line, "confirmed", null, "u_1", new Date("2026-12-03T10:00:00Z"));
    expect(rows()[0]?.order_value_minor).toBe(300000);
  });

  it("(b) gate off: the same quote stores total_minor", async () => {
    insertTenant("t_seller", "org_seller", '{"engineeringCharge":false}');
    insertDeliveredCharge("ec_accept", "q_accept", "org_seller", 50000);

    const line = await acceptedGeneric();
    expect(line.orderValueMinor).toBe(250000);
    await upsertVerdict(db, line, "confirmed", null, "u_1", new Date("2026-12-03T10:00:00Z"));
    expect(rows()[0]?.order_value_minor).toBe(250000);
  });

  it("(c) a quote with no delivered charge stores total_minor either way", async () => {
    insertTenant("t_seller", "org_seller", '{"engineeringCharge":true}');
    const line = await acceptedGeneric();
    expect(line.orderValueMinor).toBe(250000);
    await upsertVerdict(db, line, "challenged", "Wrong", "u_1", new Date("2026-12-03T10:00:00Z"));
    expect(rows()[0]?.order_value_minor).toBe(250000);

    sqlite.exec("UPDATE tenants SET site_settings = NULL WHERE id = 't_seller'");
    expect((await acceptedGeneric()).orderValueMinor).toBe(250000);
  });
});

describe("upsertVerdict", () => {
  it("inserts one row with the verdict, trimmed reason, snapshot and a zero fee", async () => {
    const line = await acceptedGeneric();
    const view = await upsertVerdict(
      db, line, "challenged", "  Wrong value  ", "mfr:42", new Date("2026-12-03T10:00:00Z"),
    );

    expect(view).toEqual({
      verdict: "challenged",
      reason: "Wrong value",
      decidedAt: "2026-12-03T10:00:00.000Z",
    });
    const stored = rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      quote_kind: "generic",
      quote_ref: "q_accept",
      vendor_kind: "org",
      vendor_ref: "org_seller",
      period: "2026-11",
      verdict: "challenged",
      reason: "Wrong value",
      order_value_minor: 250000,
      currency: "AUD",
      fee_minor: 0,
      decided_by: "mfr:42",
      decided_at: "2026-12-03T10:00:00.000Z",
    });
  });

  it("replaces the answer on a repeat and re-snapshots the value and currency", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(db, line, "confirmed", null, "u_1", new Date("2026-12-03T10:00:00Z"));
    const resnapshotted: StatementLine = { ...line, orderValueMinor: 999, currency: "NZD" };
    const view = await upsertVerdict(
      db, resnapshotted, "challenged", "Changed", "u_2", new Date("2026-12-04T10:00:00Z"),
    );

    expect(view?.verdict).toBe("challenged");
    const stored = rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      verdict: "challenged",
      reason: "Changed",
      order_value_minor: 999,
      currency: "NZD",
      decided_by: "u_2",
      decided_at: "2026-12-04T10:00:00.000Z",
    });
  });

  it("B5: another vendor's write changes zero rows, returns null and leaves the row intact", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(
      db, line, "challenged", "Original", "mfr:1", new Date("2026-12-03T10:00:00Z"),
    );

    const foreignLine: StatementLine = {
      ...line,
      vendor: OTHER_VENDOR,
      orderValueMinor: 1,
      currency: "GBP",
    };
    const view = await upsertVerdict(
      db, foreignLine, "confirmed", null, "mfr:2", new Date("2026-12-09T10:00:00Z"),
    );

    expect(view).toBeNull();
    const stored = rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      vendor_kind: "org",
      vendor_ref: "org_seller",
      verdict: "challenged",
      reason: "Original",
      order_value_minor: 250000,
      currency: "AUD",
      decided_by: "mfr:1",
      decided_at: "2026-12-03T10:00:00.000Z",
    });
  });

  it("caps a challenge reason at 1,000 characters and stores NULL for a confirmation", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(
      db, line, "challenged", "x".repeat(1005), "u_1", new Date("2026-12-03T10:00:00Z"),
    );
    expect(rows()[0]?.reason).toHaveLength(1000);

    const legacy = await findOwnLine(db, ORG_VENDOR, "legacy", "req_1");
    if (legacy === null) throw new Error("req_1 is not visible to its own vendor");
    await upsertVerdict(
      db, legacy, "confirmed", "ignored", "u_1", new Date("2026-12-03T11:00:00Z"),
    );
    expect(rows().find((row) => row.quote_ref === "req_1")?.reason).toBeNull();
  });

  it("writes the constant zero fee on every row", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(db, line, "confirmed", null, "u_1", new Date("2026-12-03T10:00:00Z"));
    const legacy = await findOwnLine(db, ORG_VENDOR, "legacy", "req_1");
    if (legacy === null) throw new Error("req_1 is not visible to its own vendor");
    await upsertVerdict(db, legacy, "challenged", "Wrong", "u_1", new Date("2026-12-03T11:00:00Z"));

    for (const row of rows()) expect(row.fee_minor).toBe(0);
  });

  it("never touches statement_notices on a refused write (spec case 12)", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(db, line, "challenged", "Original", "mfr:1");
    await upsertVerdict(
      db, { ...line, vendor: OTHER_VENDOR }, "confirmed", null, "mfr:2",
    );

    const counted = sqlite.prepare("SELECT COUNT(*) AS n FROM statement_notices").all() as { n: number }[];
    expect(counted[0]?.n).toBe(0);
  });
});

describe("upsertVerdict — verdict history (EBATT-888)", () => {
  it("stores one history row for a first confirmation, copying the current row", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(db, line, "confirmed", null, "mfr:42", new Date("2026-12-03T10:00:00Z"));

    const current = rows();
    expect(current).toHaveLength(1);
    const history = historyRows();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      verdict_id: current[0].id,
      quote_kind: "generic",
      quote_ref: "q_accept",
      vendor_kind: "org",
      vendor_ref: "org_seller",
      period: "2026-11",
      verdict: "confirmed",
      reason: null,
      order_value_minor: 250000,
      currency: "AUD",
      fee_minor: 0,
      decided_by: "mfr:42",
      decided_at: "2026-12-03T10:00:00.000Z",
    });
  });

  it("appends confirmed then challenged on a repeat, keeping one current row", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(db, line, "confirmed", null, "u_1", new Date("2026-12-03T10:00:00Z"));
    await upsertVerdict(
      db, line, "challenged", "Wrong quantity", "u_1", new Date("2026-12-04T10:00:00Z"),
    );

    const current = rows();
    expect(current).toHaveLength(1);
    expect(current[0].verdict).toBe("challenged");
    expect(historyRows().map((row) => row.verdict)).toEqual(["confirmed", "challenged"]);
  });

  it("points both history rows at the current row's id, which a repeat keeps", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(db, line, "confirmed", null, "u_1", new Date("2026-12-03T10:00:00Z"));
    const firstId = rows()[0].id;
    await upsertVerdict(db, line, "challenged", "Changed", "u_1", new Date("2026-12-04T10:00:00Z"));

    expect(rows()[0].id).toBe(firstId);
    for (const row of historyRows()) expect(row.verdict_id).toBe(firstId);
  });

  it("stores the trimmed/capped reason in history and NULL for a confirmation", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(
      db, line, "challenged", `  ${"x".repeat(1005)}  `, "u_1", new Date("2026-12-03T10:00:00Z"),
    );
    await upsertVerdict(db, line, "confirmed", "ignored", "u_1", new Date("2026-12-04T10:00:00Z"));

    const history = historyRows();
    expect(history[0].reason).toHaveLength(1000);
    expect(history[1].reason).toBeNull();
  });

  it("appends no history row when B5 refuses another vendor's write", async () => {
    const line = await acceptedGeneric();
    await upsertVerdict(db, line, "challenged", "Original", "mfr:1", new Date("2026-12-03T10:00:00Z"));
    const before = historyRows().length;

    const view = await upsertVerdict(
      db, { ...line, vendor: OTHER_VENDOR }, "confirmed", null, "mfr:2",
      new Date("2026-12-09T10:00:00Z"),
    );

    expect(view).toBeNull();
    expect(historyRows()).toHaveLength(before);
    expect(rows()[0]).toMatchObject({ vendor_ref: "org_seller", verdict: "challenged" });
  });

  it("rolls the current row back when the history insert fails in the batch", async () => {
    const line = await acceptedGeneric();
    const failing = createSqliteD1(sqlite, (sql) => {
      if (sql.includes("INSERT INTO statement_line_verdict_history")) throw new Error("history boom");
    }).db;

    await expect(
      upsertVerdict(failing, line, "confirmed", null, "u_1", new Date("2026-12-03T10:00:00Z")),
    ).rejects.toThrow("history boom");
    expect(rows()).toHaveLength(0);
    expect(historyRows()).toHaveLength(0);
  });
});
