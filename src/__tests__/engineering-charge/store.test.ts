/**
 * EBATT-894 Sprint 4: the engineering-charge D1 store, end to end over real SQLite.
 *
 * `insertChargeRequest` and the three reads run for real against an in-memory database built from
 * migration 0126 over stub parents plus the `rfq_invitations` DDL extracted from migration 0087.
 * The header JSDoc's `quote_requests` sentence is never scanned: test 8 reads extracted string
 * literals, not the raw source (trap T14). Does NOT prove production D1 state or Runtime
 * Acceptance (the probe ships in sprint 5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { extractStringLiterals } from "../../../scripts/lib/sql-string-literals";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  insertChargeRequest,
  readBuyerCharge,
  readChargeById,
  readVendorCharge,
  type ChargeRequestInput,
} from "@/lib/engineering-charge/store";

const mocks = vi.hoisted(() => ({ scheduleChargeNotice: vi.fn() }));

vi.mock("@/lib/engineering-charge/notify", () => ({ scheduleChargeNotice: mocks.scheduleChargeNotice }));

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

interface ProgressStatement {
  bind(...values: unknown[]): ProgressStatement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/** A D1Database-shaped adapter (prepare → bind → all/first/run/batch) over the SQLite handle. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): ProgressStatement => {
    const stmt = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const statement: ProgressStatement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: stmt.all(...args), success: true, meta: {} }),
      first: async () => stmt.all(...args)[0] ?? null,
      run: async () => {
        stmt.all(...args);
        return { results: [], success: true, meta: {} };
      },
      execute: () => stmt.all(...args),
    };
    return statement;
  };
  const db = {
    prepare,
    // Executes in order and stops at the first throw, as D1's batch does (trap T17).
    batch: async (statements: ProgressStatement[]): Promise<Result[]> =>
      statements.map((statement) => {
        statement.execute();
        return { results: [], success: true, meta: {} };
      }),
  };
  return db as unknown as D1Database;
}

const migrationsDir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(migrationsDir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(migrationsDir, files[0]), "utf-8");
};

/** Only the rfq_invitations CREATE TABLE and index: 0087's ALTER/UPDATE need real parent columns. */
const invitationSql = (() => {
  const raw = migration("rfq-invitations");
  const table = raw.match(/CREATE TABLE rfq_invitations[\s\S]*?\) STRICT;/);
  const index = raw.match(/CREATE INDEX idx_rfq_invitations_org[^\n]*;/);
  if (!table || !index) throw new Error("rfq_invitations DDL not found in migration 0087");
  return `${table[0]}\n${index[0]}`;
})();

const chargeSql = migration("engineering-charges");
const STUB_PARENTS = [
  "CREATE TABLE quote_requests (id TEXT PRIMARY KEY, buyer_name TEXT, buyer_company TEXT)",
  "CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT)",
  "CREATE TABLE organisations (id TEXT PRIMARY KEY)",
  "CREATE TABLE users (id TEXT PRIMARY KEY)",
  "CREATE TABLE quotes (id TEXT PRIMARY KEY)",
];

const NOW = new Date("2026-12-05T06:00:00.000Z");
const INPUT: ChargeRequestInput = {
  rfqId: "rfq_1",
  siteId: "site_1",
  vendorOrgId: "org_v",
  buyerOrgId: "org_b",
  buyerUserId: "user_b",
  note: "Please charge the design",
};

let db: SqliteDb;
let d1: D1Database;

const rows = (query: string): Row[] => db.prepare(query).all();
const count = (table: string): number => Number(rows(`SELECT count(*) AS n FROM ${table}`)[0]?.n);

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of STUB_PARENTS) db.exec(statement);
  db.exec(invitationSql);
  db.exec(chargeSql);
  db.exec(`
    INSERT INTO quote_requests (id, buyer_name, buyer_company) VALUES ('rfq_1', 'Jo Buyer', 'Acme Ltd');
    INSERT INTO tenants (id, display_name) VALUES ('site_1', 'Volt Site');
    INSERT INTO organisations (id) VALUES ('org_b'), ('org_v'), ('org_other'), ('org_invited');
    INSERT INTO users (id) VALUES ('user_b');
  `);
  d1 = adapter(db);
  mocks.scheduleChargeNotice.mockReset();
});

afterEach(() => {
  db.close();
});

describe("EBATT-894 — engineering-charge store", () => {
  it("1: insertChargeRequest writes one charge and one request event, and returns the buyer view", async () => {
    const result = await insertChargeRequest(d1, INPUT, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.charge.vendorDisplayName).toBe("Volt Site");

    const charge = rows("SELECT * FROM engineering_charges")[0];
    expect(charge.id).toMatch(/^ec_[0-9a-f-]{36}$/);
    expect(charge.rfq_id).toBe("rfq_1");
    expect(charge.site_id).toBe("site_1");
    expect(charge.vendor_org_id).toBe("org_v");
    expect(charge.buyer_org_id).toBe("org_b");
    expect(charge.buyer_user_id).toBe("user_b");
    expect(charge.status).toBe("requested");
    expect(charge.buyer_note).toBe("Please charge the design");
    expect(count("engineering_charges")).toBe(1);

    const event = rows("SELECT * FROM engineering_charge_events")[0];
    expect(event.charge_id).toBe(charge.id);
    expect(event.event).toBe("request");
    expect(event.actor_side).toBe("buyer");
    expect(event.actor_user_id).toBe("user_b");
    expect(event.at).toBe(NOW.toISOString());
    expect(event.notice_status).toBeNull();
    expect(count("engineering_charge_events")).toBe(1);
  });

  it("2: a second open request returns open_charge_exists and writes neither row", async () => {
    const first = await insertChargeRequest(d1, INPUT, NOW);
    expect(first.ok).toBe(true);

    const second = await insertChargeRequest(d1, INPUT, NOW);
    expect(second).toEqual({ ok: false, error: "open_charge_exists" });
    expect(count("engineering_charges")).toBe(1);
    expect(count("engineering_charge_events")).toBe(1);
  });

  it("3: a declined charge does not block a new request, and readBuyerCharge returns the newer row", async () => {
    const first = await insertChargeRequest(d1, INPUT, NOW);
    expect(first.ok).toBe(true);
    db.exec("UPDATE engineering_charges SET status = 'declined'");

    const second = await insertChargeRequest(d1, INPUT, NOW);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(count("engineering_charges")).toBe(2);

    const read = await readBuyerCharge(d1, "rfq_1", "org_b");
    expect(read.viewer).toBe("buyer");
    expect(read.charge?.id).toBe(second.charge.id);
    expect(read.charge?.status).toBe("requested");
  });

  it("4: a non-UNIQUE batch error propagates", async () => {
    const failing = {
      prepare: () => ({ bind: () => ({}) }),
      batch: async (): Promise<Result[]> => {
        throw new Error("D1_ERROR: no such table");
      },
    } as unknown as D1Database;
    await expect(insertChargeRequest(failing, INPUT, NOW)).rejects.toThrow("D1_ERROR: no such table");
  });

  it("5: only a party or an invited site owner reads the charge", async () => {
    await insertChargeRequest(d1, INPUT, NOW);

    const otherBuyer = await readBuyerCharge(d1, "rfq_1", "org_other");
    expect(otherBuyer).toEqual({ viewer: "buyer", charge: null, history: [] });
    expect(await readVendorCharge(d1, "rfq_1", "org_other")).toBeNull();

    db.exec(
      "INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, reason) VALUES ('inv_1', 'rfq_1', 'org_invited', 'site_owner')",
    );
    expect(await readVendorCharge(d1, "rfq_1", "org_invited")).toEqual({
      viewer: "vendor",
      charge: null,
      history: [],
    });
  });

  it("6: the buyer read hides vendor-only fields and user ids; the vendor read adds the buyer identity", async () => {
    const inserted = await insertChargeRequest(d1, INPUT, NOW);
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    const asBuyer = await readChargeById(d1, inserted.charge.id, "org_b");
    expect(asBuyer?.read.viewer).toBe("buyer");
    const buyerJson = JSON.stringify(asBuyer?.read);
    expect(buyerJson).not.toContain("waiverNote");
    expect(buyerJson).not.toContain("buyerNote");
    expect(buyerJson).not.toContain("user_b");

    const asVendor = await readChargeById(d1, inserted.charge.id, "org_v");
    expect(asVendor?.read.viewer).toBe("vendor");
    if (asVendor?.read.viewer !== "vendor") return;
    expect(asVendor.read.charge?.buyer).toEqual({ buyerName: "Jo Buyer", buyerCompany: "Acme Ltd" });
    const requestEntry = asVendor.read.history.find((entry) => entry.event === "request");
    expect(requestEntry?.actorUserId).toBeNull();
    expect(JSON.stringify(asVendor.read)).not.toContain("user_b");

    expect(await readChargeById(d1, inserted.charge.id, "org_other")).toBeNull();
  });

  it("7: every charge-table literal is org-scoped unless it is an INSERT or the shared SELECT prefix", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/engineering-charge/store.ts"), "utf-8");
    const { literals, unterminatedTemplateLine } = extractStringLiterals(source);
    expect(unterminatedTemplateLine).toBeNull();

    const chargeLiterals = literals.filter(({ text }) =>
      /engineering_charges|engineering_charge_events/.test(text),
    );
    expect(chargeLiterals.length).toBeGreaterThan(0);
    for (const { text, line } of chargeLiterals) {
      const isInsert = /^\s*INSERT INTO engineering_charge/.test(text);
      const isSharedPrefix = text.startsWith("SELECT ec.*");
      if (isInsert || isSharedPrefix) continue;
      expect(text, `line ${line} names no org predicate`).toMatch(/buyer_org_id|vendor_org_id/);
    }

    const composed = literals.filter(({ text }) => text.includes("${CHARGE_SELECT}"));
    expect(composed.length).toBeGreaterThan(0);
    for (const { text, line } of composed) {
      expect(text, `line ${line} composes CHARGE_SELECT without an org predicate`).toMatch(
        /buyer_org_id|vendor_org_id/,
      );
    }
  });

  it("8: no extracted string literal names quote_requests", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/engineering-charge/store.ts"), "utf-8");
    const { literals } = extractStringLiterals(source);
    for (const { text, line } of literals) {
      expect(text, `line ${line} names quote_requests`).not.toContain("quote_requests");
    }
  });

  it("11: insertChargeRequest schedules one request notice with the inserted event id", async () => {
    const result = await insertChargeRequest(d1, INPUT, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const event = rows(`SELECT id FROM engineering_charge_events WHERE charge_id = '${result.charge.id}'`)[0];
    expect(event).toBeDefined();
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(result.charge.id, event?.id, "request");

    mocks.scheduleChargeNotice.mockClear();
    const second = await insertChargeRequest(d1, INPUT, NOW);
    expect(second).toEqual({ ok: false, error: "open_charge_exists" });
    expect(mocks.scheduleChargeNotice).not.toHaveBeenCalled();
  });
});