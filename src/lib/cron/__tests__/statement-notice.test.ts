/**
 * EBATT-884 Sprint 6 — the monthly statement notice over real SQLite.
 *
 * Only the provider call is mocked; every grouping query, claim, timestamp and recipient fallback
 * runs against `node:sqlite`. The worker branch is read as source text (the
 * `letter-reminder.test.ts` convention); the §8.A probe proves it live on a Worker.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql, type RunLog } from "../../../__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";

const mockSend = vi.fn();
vi.mock("@/lib/comms/resend", () => ({
  sendResendEmail: (...args: unknown[]) => mockSend(...args),
}));

import {
  STATEMENT_NOTICE_BATCH,
  buildStatementEmail,
  noticesEnabled,
  resolveStatementRecipient,
  runStatementNotices,
  statementVendorsForPeriod,
} from "@/lib/cron/statement-notice";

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

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const epoch = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const PERIOD = "2026-11";
const NOTICE_ID = "sn_11111111-1111-4111-8111-111111111111";
const DAY_ONE = new Date("2026-12-01T06:00:00Z");
const DAY_TWO = new Date("2026-12-02T06:00:00Z");
const DAY_THREE = new Date("2026-12-03T06:00:00Z");
const ON = { VENDOR_STATEMENTS_ENABLED: "true", VENDOR_STATEMENT_NOTICES_ENABLED: "true" };

let sqlite: SqliteDb;
let db: D1Database;
let runs: RunLog[];

function applyParentsAndMigration(): void {
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations ("));
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quotes ("));
  sqlite.exec(extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_responses ("));
  sqlite.exec(extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers ("));
  sqlite.exec("ALTER TABLE manufacturers ADD COLUMN org_id TEXT REFERENCES organisations(id);");
  sqlite.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, email_verified INTEGER DEFAULT 0,
      account_status TEXT DEFAULT 'active', created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE memberships (
      user_id TEXT NOT NULL, org_id TEXT NOT NULL, role TEXT NOT NULL, source TEXT NOT NULL,
      PRIMARY KEY (user_id, org_id)
    );
    CREATE TABLE manufacturer_users (
      id TEXT PRIMARY KEY, manufacturer_id INTEGER NOT NULL, email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'sales_rep', email_verified INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER DEFAULT (unixepoch())
    );
  `);
  sqlite.exec(migrationSql("vendor-statements"));
  sqlite.exec(migrationSql("statement-notice-optouts"));
}

function insertOrganisation(id: string, name: string): void {
  sqlite.exec(`INSERT INTO organisations (id, slug, kind, name) VALUES (${lit(id)}, ${lit(id)}, 'business', ${lit(name)})`);
}

/** An active, verified main-app member of `orgId`, so `resolveVendorEmail` finds the contact. */
function insertMember(orgId: string, email: string): void {
  sqlite.exec(`
    INSERT INTO users (id, email, email_verified, account_status)
    VALUES (${lit(`u_${orgId}`)}, ${lit(email)}, 1, 'active');
    INSERT INTO memberships (user_id, org_id, role, source)
    VALUES (${lit(`u_${orgId}`)}, ${lit(orgId)}, 'owner', 'signup');
  `);
}

function insertManufacturer(id: number, name: string, orgId: string | null): void {
  sqlite.exec(`INSERT INTO manufacturers (id, name, org_id) VALUES (${id}, ${lit(name)}, ${orgId === null ? "NULL" : lit(orgId)})`);
}

function insertManufacturerUser(id: string, manufacturerId: number, email: string, role: string): void {
  sqlite.exec(`
    INSERT INTO manufacturer_users (id, manufacturer_id, email, role, email_verified, account_status)
    VALUES (${lit(id)}, ${manufacturerId}, ${lit(email)}, ${lit(role)}, 1, 'active');
  `);
}

function insertGenericQuote(id: string, sellerOrgId: string, updatedAt: string): void {
  sqlite.exec(`
    INSERT INTO quotes
      (id, seller_org_id, currency, market_id, tax_name, tax_rate_bp, total_minor, status, updated_at)
    VALUES
      (${lit(id)}, ${lit(sellerOrgId)}, 'AUD', 'AU', 'GST', 1000, 13200, 'accepted', ${lit(updatedAt)});
  `);
}

function noticeCount(): number {
  return Number(sqlite.prepare("SELECT COUNT(*) AS n FROM statement_notices").all()[0]?.n ?? 0);
}

function noticeRow(vendorRef: string): Record<string, unknown> | undefined {
  return sqlite
    .prepare(`SELECT * FROM statement_notices WHERE vendor_ref = ${lit(vendorRef)} AND period = ${lit(PERIOD)}`)
    .all()[0] as Record<string, unknown> | undefined;
}

function warnings(): Array<Record<string, unknown>> {
  return warnSpy.mock.calls.map(([entry]: unknown[]) => JSON.parse(String(entry)) as Record<string, unknown>);
}

/** A D1 wrapper that throws when a claim is bound for `poisonRef`. */
function dbFailingClaimFor(source: D1Database, poisonRef: string): D1Database {
  return {
    prepare(sql: string) {
      const statement = source.prepare(sql);
      return {
        bind: (...args: unknown[]) => (args.includes(poisonRef) ? (() => { throw new Error("D1 exploded"); }) : statement.bind(...args)),
      };
    },
  } as unknown as D1Database;
}

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  applyParentsAndMigration();
  insertOrganisation("org_a", "Alpha Vendor");
  insertOrganisation("org_b", "Beta Vendor");
  insertMember("org_a", "alpha@example.test");
  insertMember("org_b", "beta@example.test");
  const created = createSqliteD1(sqlite);
  db = created.db;
  runs = created.runs;
  mockSend.mockReset();
  mockSend.mockResolvedValue(true);
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
});

describe("buildStatementEmail", () => {
  it("should word the count, the month and the no-fee statement, and link the statement", () => {
    const one = buildStatementEmail("2026-11", 1, NOTICE_ID);
    expect(one.subject).toBe("Your eBatt statement for November 2026");
    expect(one.text).toContain("1 of your quotes was accepted in November 2026.");
    expect(one.text).toContain("eBatt charges no fee on them.");
    expect(one.text).toContain("https://ebatt.ai/vendor/statements");
    expect(buildStatementEmail("2026-11", 2, NOTICE_ID).text).toContain("2 of your quotes were accepted in November 2026.");
    expect(buildStatementEmail("2026-11", 0, NOTICE_ID).text).toContain("0 of your quotes were accepted in November 2026.");
  });

  it("should end with the unsubscribe line carrying the notice id for counts 1 and 3", () => {
    for (const count of [1, 3]) {
      const message = buildStatementEmail("2026-11", count, NOTICE_ID);
      const line = `To stop these monthly emails: https://ebatt.ai/vendor/statements/unsubscribe?n=${NOTICE_ID}`;
      expect(message.text.endsWith(line)).toBe(true);
      expect(message.html).toContain(line);
      expect(message.html).toContain("statements<br><br>To stop these monthly emails:");
    }
  });

  it("should never state a commission, a percentage or a future charge (B8)", () => {
    for (const count of [0, 1, 2]) {
      const message = buildStatementEmail("2026-11", count, NOTICE_ID);
      const all = `${message.subject}\n${message.text}\n${message.html}`.toLowerCase();
      expect(all).not.toContain("commission");
      expect(all).not.toContain("future charge");
      expect(/\d+\s*%/.test(all)).toBe(false);
    }
  });
});

describe("noticesEnabled", () => {
  it("should require both switches to be exactly true", () => {
    expect(noticesEnabled({})).toBe(false);
    expect(noticesEnabled({ VENDOR_STATEMENTS_ENABLED: "true" })).toBe(false);
    expect(noticesEnabled({ VENDOR_STATEMENT_NOTICES_ENABLED: "true" })).toBe(false);
    expect(noticesEnabled(ON)).toBe(true);
    expect(noticesEnabled({ ...ON, VENDOR_STATEMENTS_ENABLED: "TRUE" })).toBe(false);
  });
});

describe("runStatementNotices over real SQLite", () => {
  it("should do nothing at all when either switch is off", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");

    for (const env of [
      {},
      { VENDOR_STATEMENTS_ENABLED: "true" },
      { VENDOR_STATEMENT_NOTICES_ENABLED: "true" },
    ]) {
      expect(await runStatementNotices(db, env, DAY_ONE)).toEqual({
        skipped: "switched_off", attempted: 0, sent: 0, optedOut: 0,
      });
    }
    expect(mockSend).not.toHaveBeenCalled();
    expect(noticeCount()).toBe(0);
  });

  it("should run on UTC days 1–3 only", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");

    const dayFour = await runStatementNotices(db, ON, new Date("2026-12-04T12:00:00Z"));
    expect(dayFour).toEqual({ skipped: "not_notice_day", attempted: 0, sent: 0, optedOut: 0 });
    expect(mockSend).not.toHaveBeenCalled();

    for (const day of [1, 2, 3]) {
      sqlite.exec("DELETE FROM statement_notices");
      mockSend.mockClear();
      const result = await runStatementNotices(db, ON, new Date(`2026-12-0${day}T12:00:00Z`));
      expect(result).toEqual({ attempted: 1, sent: 1, optedOut: 0 });
    }
  });

  it("should claim before resolving the recipient and before sending, then mark sent", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");
    let seenAtSend: string[] = [];
    mockSend.mockImplementation(() => {
      seenAtSend = runs.map((run) => run.sql);
      return Promise.resolve(true);
    });

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 1, optedOut: 0 });

    const claim = runs.findIndex((run) => run.sql.includes("INSERT INTO statement_notices"));
    const recipient = runs.findIndex((run) => run.sql.includes("FROM memberships"));
    expect(claim).toBeGreaterThanOrEqual(0);
    expect(recipient).toBeGreaterThan(claim);
    expect(seenAtSend.some((sql) => sql.includes("INSERT INTO statement_notices"))).toBe(true);
    expect(seenAtSend.some((sql) => sql.includes("FROM memberships"))).toBe(true);
    expect(noticeRow("org_a")?.sent_at).not.toBeNull();
  });

  it("should send once per vendor per period and not again on a second run", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 1, optedOut: 0 });
    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 0, sent: 0, optedOut: 0 });

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(noticeCount()).toBe(1);
  });

  it("should retry a failed send on the next notice day with the same notice id and idempotency key", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");
    mockSend.mockResolvedValueOnce(false).mockResolvedValue(true);

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 0, optedOut: 0 });
    expect(warnings().some((entry) => entry.event === "statement_notice_send_failed")).toBe(true);
    expect(noticeRow("org_a")?.sent_at).toBeNull();
    const firstId = noticeRow("org_a")?.id;

    expect(await runStatementNotices(db, ON, DAY_TWO)).toEqual({ attempted: 1, sent: 1, optedOut: 0 });
    expect(noticeRow("org_a")?.sent_at).not.toBeNull();
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(noticeRow("org_a")?.id).toBe(firstId);
    expect(noticeRow("org_a")?.claimed_at).toBe(DAY_TWO.toISOString());
    expect(noticeRow("org_a")?.vendor_org_id).toBe("org_a");
    const linkId = /\/vendor\/statements\/unsubscribe\?n=(sn_[0-9a-f-]+)/.exec(
      (mockSend.mock.calls[1][0] as { text: string }).text,
    )?.[1];
    expect(linkId).toBe(firstId);
  });

  it("should not send again once sent_at is set on days 2 and 3", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 1, optedOut: 0 });
    const sentAt = noticeRow("org_a")?.sent_at;
    expect(await runStatementNotices(db, ON, DAY_TWO)).toEqual({ attempted: 0, sent: 0, optedOut: 0 });
    expect(await runStatementNotices(db, ON, DAY_THREE)).toEqual({ attempted: 0, sent: 0, optedOut: 0 });

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(noticeCount()).toBe(1);
    expect(noticeRow("org_a")?.sent_at).toBe(sentAt);
  });

  it("should look a no-contact vendor up again on the next notice day", async () => {
    insertOrganisation("org_none", "No Contact Vendor");
    insertGenericQuote("q_none", "org_none", "2026-11-10 10:00:00");

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 0, optedOut: 0 });
    expect(warnings().some((entry) => entry.event === "statement_notice_no_contact")).toBe(true);
    expect(noticeRow("org_none")?.sent_at).toBeNull();
    expect(mockSend).not.toHaveBeenCalled();

    insertMember("org_none", "none@example.test");
    expect(await runStatementNotices(db, ON, DAY_TWO)).toEqual({ attempted: 1, sent: 1, optedOut: 0 });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(noticeRow("org_none")?.sent_at).not.toBeNull();
  });

  it("should log neither notice line with a vendor ref", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");
    insertOrganisation("org_none", "No Contact Vendor");
    insertGenericQuote("q_none", "org_none", "2026-11-10 10:00:00");
    mockSend.mockResolvedValue(false);

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 2, sent: 0, optedOut: 0 });

    for (const event of ["statement_notice_no_contact", "statement_notice_send_failed"]) {
      const entry = warnings().find((line) => line.event === event);
      expect(entry).toBeDefined();
      expect(entry).not.toHaveProperty("vendorRef");
      expect(entry).not.toHaveProperty("vendorOrgId");
      const serialized = JSON.stringify(entry);
      expect(serialized).not.toContain("org_a");
      expect(serialized).not.toContain("org_none");
      expect(serialized).not.toContain("@");
      expect(entry?.vendorKind).toBe("org");
      expect(entry?.period).toBe(PERIOD);
    }
  });

  it("should keep the Resend idempotency key across the retry", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");
    mockSend.mockResolvedValueOnce(false).mockResolvedValue(true);

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 0, optedOut: 0 });
    expect(await runStatementNotices(db, ON, DAY_TWO)).toEqual({ attempted: 1, sent: 1, optedOut: 0 });

    for (const call of mockSend.mock.calls) {
      expect((call[0] as { idempotencyKey: string }).idempotencyKey).toBe("statement/org/org_a/2026-11");
    }
  });

  it("should claim but not send when the vendor has no contact", async () => {
    insertOrganisation("org_none", "No Contact Vendor");
    insertGenericQuote("q_none", "org_none", "2026-11-10 10:00:00");

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 0, optedOut: 0 });
    expect(warnings().some((entry) => entry.event === "statement_notice_no_contact")).toBe(true);
    expect(mockSend).not.toHaveBeenCalled();
    expect(noticeRow("org_none")?.sent_at).toBeNull();
  });

  it("should isolate one vendor's failure and carry on with the rest (B3)", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");
    insertGenericQuote("q_b", "org_b", "2026-11-10 10:00:00");

    const result = await runStatementNotices(dbFailingClaimFor(db, "org_b"), ON, DAY_ONE);

    expect(result).toEqual({ attempted: 1, sent: 1, optedOut: 0 });
    const errors = warnings().filter((entry) => entry.event === "statement_notice_error");
    expect(errors).toHaveLength(1);
    expect(JSON.stringify(errors)).not.toContain("@");
    expect(noticeRow("org_a")?.sent_at).not.toBeNull();
  });

  it("should skip an opted-out vendor before the claim and still send to the other", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");
    insertGenericQuote("q_b", "org_b", "2026-11-10 10:00:00");
    sqlite.exec(`
      INSERT INTO statement_notice_optouts (id, vendor_kind, vendor_ref, source_notice_id, opted_out_at)
      VALUES ('sno_a', 'org', 'org_a', ${lit(NOTICE_ID)}, '2026-11-01T06:00:00.000Z');
    `);

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({
      attempted: 1, sent: 1, optedOut: 1,
    });
    expect(noticeRow("org_a")).toBeUndefined();
    expect(noticeRow("org_b")?.sent_at).not.toBeNull();
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect((mockSend.mock.calls[0][0] as { to: string }).to).toBe("beta@example.test");
  });

  it("should put the claimed notice id in the sent email's unsubscribe link", async () => {
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 1, sent: 1, optedOut: 0 });
    const message = mockSend.mock.calls[0][0] as { text: string };
    const linkId = /\/vendor\/statements\/unsubscribe\?n=(sn_[0-9a-f-]+)/.exec(message.text)?.[1];
    expect(linkId).toBeDefined();
    const claimed = sqlite
      .prepare(`SELECT id FROM statement_notices WHERE vendor_ref = 'org_a' AND period = ${lit(PERIOD)}`)
      .all()[0];
    expect(linkId).toBe(claimed?.id);
  });

  it("should stop at the batch cap and log the scanned count (B3)", async () => {
    const total = STATEMENT_NOTICE_BATCH + 1;
    const statements: string[] = [];
    for (let i = 0; i < total; i += 1) {
      const org = `org_cap_${String(i).padStart(3, "0")}`;
      statements.push(
        `INSERT INTO organisations (id, slug, kind, name) VALUES (${lit(org)}, ${lit(org)}, 'business', ${lit(org)});`,
        `INSERT INTO users (id, email, email_verified, account_status) VALUES (${lit(`u_${org}`)}, ${lit(`${org}@example.test`)}, 1, 'active');`,
        `INSERT INTO memberships (user_id, org_id, role, source) VALUES (${lit(`u_${org}`)}, ${lit(org)}, 'owner', 'signup');`,
        `INSERT INTO quotes (id, seller_org_id, currency, market_id, tax_name, tax_rate_bp, total_minor, status, updated_at) VALUES (${lit(`q_${org}`)}, ${lit(org)}, 'AUD', 'AU', 'GST', 1000, 100, 'accepted', '2026-11-15 10:00:00');`,
      );
    }
    sqlite.exec(statements.join("\n"));

    expect(await runStatementNotices(db, ON, DAY_ONE)).toEqual({ attempted: 100, sent: 100, optedOut: 0 });
    expect(mockSend).toHaveBeenCalledTimes(100);
    expect(warnings().some((entry) => entry.event === "statement_notice_cap" && entry.scanned === total)).toBe(true);
  });
});

describe("statementVendorsForPeriod and resolveStatementRecipient", () => {
  it("should group generic and legacy accepted lines into one vendor", async () => {
    insertManufacturer(98841, "Alpha Manufacturer", "org_a");
    insertGenericQuote("q_a", "org_a", "2026-11-10 10:00:00");
    sqlite.exec(`
      INSERT INTO quote_responses
        (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
         offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
         unit_price_currency, total_price_amount, quantity_offered, lead_time_days, status, reviewed_at)
      VALUES ('resp_a', 'req_a', 98841, '{}', 'Model', 'LiFePO4', 100, 48, 200, 'AUD', 200, 1, 30,
              'accepted', ${epoch("2026-11-05T00:00:00Z")});
    `);

    const vendors = await statementVendorsForPeriod(db, PERIOD);
    expect(vendors).toContainEqual({ vendorKind: "org", vendorRef: "org_a", vendorOrgId: "org_a", lines: 2 });
  });

  it("should return the active verified main-app member first", async () => {
    const email = await resolveStatementRecipient(db, {
      vendorKind: "org", vendorRef: "org_a", vendorOrgId: "org_a", lines: 1,
    });
    expect(email).toBe("alpha@example.test");
  });

  it("should fall back to an active manufacturer admin of the same organisation (B3)", async () => {
    insertOrganisation("org_fallback", "Fallback Vendor");
    insertManufacturer(7001, "Fallback Manufacturer", "org_fallback");
    insertManufacturerUser("mu_admin", 7001, "mfr-admin@example.test", "admin");

    const email = await resolveStatementRecipient(db, {
      vendorKind: "org", vendorRef: "org_fallback", vendorOrgId: "org_fallback", lines: 1,
    });
    expect(email).toBe("mfr-admin@example.test");
  });

  it("should return null for a viewer-only manufacturer user", async () => {
    insertOrganisation("org_viewer", "Viewer Vendor");
    insertManufacturer(7002, "Viewer Manufacturer", "org_viewer");
    insertManufacturerUser("mu_viewer", 7002, "mfr-viewer@example.test", "viewer");

    const email = await resolveStatementRecipient(db, {
      vendorKind: "org", vendorRef: "org_viewer", vendorOrgId: "org_viewer", lines: 1,
    });
    expect(email).toBeNull();
  });
});

describe("worker wiring", () => {
  it("should call runStatementNotices with both worker switches and chain the log handlers", () => {
    const source = readFileSync(join(process.cwd(), "src/worker-entry.ts"), "utf8");
    expect(source).toContain("runStatementNotices(");
    expect(source).toContain("VENDOR_STATEMENTS_ENABLED");
    expect(source).toContain("VENDOR_STATEMENT_NOTICES_ENABLED");
    expect(source).toContain("event.scheduledTime");
    expect(source).toContain(".then(");
    expect(source).toContain(".catch(");
  });
});
