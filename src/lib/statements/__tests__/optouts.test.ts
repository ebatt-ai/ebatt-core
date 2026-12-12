/**
 * EBATT-885 Sprint 1 — the opt-out library over real SQLite.
 *
 * `statement_notices` comes from migration 0121 and `statement_notice_optouts` from 0122;
 * the D1-shaped adapter records every execution, so the malformed-id case can prove that
 * no query ran at all.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import {
  createSqliteD1,
  migrationSql,
  type RunLog,
} from "../../../__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  isNoticeId,
  isOptedOut,
  recordOptOutByNotice,
} from "@/lib/statements/optouts";

type Row = Record<string, unknown>;

const NOTICE_A_NOV = "sn_11111111-1111-4111-8111-111111111111";
const NOTICE_A_DEC = "sn_22222222-2222-4222-8222-222222222222";
const NOTICE_B_NOV = "sn_33333333-3333-4333-8333-333333333333";
const UNKNOWN = "sn_00000000-0000-4000-8000-000000000000";

let sqlite: SqliteDb;
let db: D1Database;
let runs: RunLog[];

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

function seedNotice(id: string, vendorRef: string, period: string): void {
  sqlite.exec(`
    INSERT INTO statement_notices (id, vendor_kind, vendor_ref, period, claimed_at)
    VALUES (${lit(id)}, 'org', ${lit(vendorRef)}, ${lit(period)}, '2026-12-01T00:00:00Z');
  `);
}

const optOutCount = (): number =>
  Number(rows("SELECT COUNT(*) AS n FROM statement_notice_optouts")[0]?.n ?? 0);

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("vendor-statements"));
  sqlite.exec(migrationSql("statement-notice-optouts"));
  const adapted = createSqliteD1(sqlite);
  db = adapted.db;
  runs = adapted.runs;
  seedNotice(NOTICE_A_NOV, "org_a", "2026-11");
  seedNotice(NOTICE_A_DEC, "org_a", "2026-12");
  seedNotice(NOTICE_B_NOV, "org_b", "2026-11");
});

afterEach(() => {
  sqlite.close();
});

describe("isNoticeId", () => {
  it("accepts sn_ followed by a UUID in either hex case", () => {
    expect(isNoticeId(NOTICE_A_NOV)).toBe(true);
    expect(isNoticeId("sn_AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE")).toBe(true);
  });

  it("rejects an empty string, a bare UUID, trailing text and non-strings", () => {
    expect(isNoticeId("")).toBe(false);
    expect(isNoticeId("11111111-1111-4111-8111-111111111111")).toBe(false);
    expect(isNoticeId(`${NOTICE_A_NOV}x`)).toBe(false);
    expect(isNoticeId("sn_11111111-1111-4111-8111-11111111111")).toBe(false);
    expect(isNoticeId(null)).toBe(false);
    expect(isNoticeId(42)).toBe(false);
    expect(isNoticeId({})).toBe(false);
  });
});

describe("recordOptOutByNotice", () => {
  it("records the vendor behind a known notice id and pins the injected time", async () => {
    const result = await recordOptOutByNotice(
      db,
      NOTICE_A_NOV,
      new Date("2026-12-05T00:00:00Z"),
    );

    expect(result).toBe("recorded");
    expect(optOutCount()).toBe(1);
    const row = rows("SELECT * FROM statement_notice_optouts")[0];
    expect(row?.vendor_kind).toBe("org");
    expect(row?.vendor_ref).toBe("org_a");
    expect(row?.source_notice_id).toBe(NOTICE_A_NOV);
    expect(row?.opted_out_at).toBe("2026-12-05T00:00:00.000Z");
  });

  it("returns already on a repeat and leaves the original row untouched", async () => {
    await recordOptOutByNotice(db, NOTICE_A_NOV, new Date("2026-12-05T00:00:00Z"));
    const again = await recordOptOutByNotice(
      db,
      NOTICE_A_NOV,
      new Date("2026-12-06T00:00:00Z"),
    );

    expect(again).toBe("already");
    expect(optOutCount()).toBe(1);
    expect(rows("SELECT opted_out_at FROM statement_notice_optouts")[0]?.opted_out_at).toBe(
      "2026-12-05T00:00:00.000Z",
    );
  });

  it("returns already for a second notice id of the same vendor", async () => {
    await recordOptOutByNotice(db, NOTICE_A_NOV, new Date("2026-12-05T00:00:00Z"));
    const second = await recordOptOutByNotice(
      db,
      NOTICE_A_DEC,
      new Date("2026-12-06T00:00:00Z"),
    );

    expect(second).toBe("already");
    expect(optOutCount()).toBe(1);
    expect(rows("SELECT source_notice_id FROM statement_notice_optouts")[0]?.source_notice_id).toBe(
      NOTICE_A_NOV,
    );
  });

  it("returns invalid and writes no row for an unknown well-formed id", async () => {
    const result = await recordOptOutByNotice(db, UNKNOWN, new Date("2026-12-05T00:00:00Z"));

    expect(result).toBe("invalid");
    expect(optOutCount()).toBe(0);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.sql).toMatch(/statement_notices/);
  });

  it("returns invalid for a malformed id before running any SQL", async () => {
    runs.length = 0;

    const result = await recordOptOutByNotice(db, "not-an-id", new Date("2026-12-05T00:00:00Z"));

    expect(result).toBe("invalid");
    expect(optOutCount()).toBe(0);
    expect(runs).toHaveLength(0);
  });
});

describe("isOptedOut", () => {
  it("is false before the record, true after, and false for a different vendor", async () => {
    expect(await isOptedOut(db, "org", "org_a")).toBe(false);

    await recordOptOutByNotice(db, NOTICE_A_NOV, new Date("2026-12-05T00:00:00Z"));

    expect(await isOptedOut(db, "org", "org_a")).toBe(true);
    expect(await isOptedOut(db, "org", "org_b")).toBe(false);
  });

  it("holds one row per vendor identity, so two vendors can both opt out", async () => {
    await recordOptOutByNotice(db, NOTICE_A_NOV, new Date("2026-12-05T00:00:00Z"));
    await recordOptOutByNotice(db, NOTICE_B_NOV, new Date("2026-12-05T00:00:00Z"));

    expect(optOutCount()).toBe(2);
    expect(await isOptedOut(db, "org", "org_a")).toBe(true);
    expect(await isOptedOut(db, "org", "org_b")).toBe(true);
  });
});
