/**
 * EBATT-662 Sprint 1: approving a vendor creates and links its organisation, over real SQLite.
 *
 * Applies migration 0086 to the stub tables and writes through a small in-test D1 adapter, because
 * `INSERT OR IGNORE` and the `EXISTS (… updated_at = ?1)` guard only show their real behaviour on a
 * real engine. Unlike the EBATT-656 adapter (`src/__tests__/orgs/signin-orgs.test.ts`), this one
 * reports `meta.changes` from `node:sqlite`'s `StatementSync.run()` and runs `batch()` inside one
 * `BEGIN IMMEDIATE` / `COMMIT` (rollback on error), modelling D1's implicit batch transaction.
 *
 * Proves: T1 the org row + `manufacturers.org_id` link plus both status flips; T2 a repeat approval
 * is a no-op; T3 an 0086-linked active vendor is untouched; T4 `INSERT OR IGNORE` + `org_id IS NULL`
 * idempotency; T5 a suspended vendor gets no org; T6 rejection creates no org; T7 exactly four
 * guarded statements in order and one `db.batch`.
 * Does NOT prove Runtime Acceptance (probe legs RA-662a–e, `scripts/verify-bf11e-vendor-org.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { approveRegistration, rejectRegistration } from "@/lib/manufacturer-auth/registration-queries";
import { approvalBatchStatements } from "@/lib/manufacturer-auth/approval-batch";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

interface RawStatement {
  all(...values: unknown[]): Row[];
  run(...values: unknown[]): { changes?: number | bigint; lastInsertRowid?: number | bigint };
}

interface ProgressStatement {
  bind(...values: unknown[]): ProgressStatement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_organisations-memberships\.sql$/.test(f));
const migrationSql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

/**
 * A D1Database-shaped adapter over the local SQLite handle. `run()` reports `meta.changes` from
 * `StatementSync.run()`; `batch()` executes its statements in array order inside one
 * `BEGIN IMMEDIATE` transaction (rollback on error) and counts its calls, so T7 can assert one.
 */
function adapter(handle: SqliteDb): { db: D1Database; batchCalls: () => number; prepared: string[] } {
  let batches = 0;
  const prepared: string[] = [];

  const prepare = (query: string): ProgressStatement => {
    prepared.push(query);
    const raw = handle.prepare(query) as unknown as RawStatement;
    let args: unknown[] = [];
    const statement: ProgressStatement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: raw.all(...args), success: true, meta: {} }),
      first: async () => raw.all(...args)[0] ?? null,
      run: async () => {
        const result = raw.run(...args);
        return { results: [], success: true, meta: { changes: Number(result.changes ?? 0) } };
      },
    };
    return statement;
  };

  const db = {
    prepare,
    batch: async (statements: ProgressStatement[]) => {
      batches += 1;
      const results: Result[] = [];
      handle.exec("BEGIN IMMEDIATE");
      try {
        for (const statement of statements) {
          const result = await statement.run();
          results.push(result);
        }
        handle.exec("COMMIT");
        return results;
      } catch (err) {
        handle.exec("ROLLBACK");
        throw err;
      }
    },
  };

  return { db: db as unknown as D1Database, batchCalls: () => batches, prepared };
}

/** The 0086-owning tables the migration itself needs; portal rows are added after it runs. */
function createStubs(handle: SqliteDb): void {
  handle.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO tenants (id, name) VALUES ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');

    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user'
    );

    CREATE TABLE manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      country TEXT
    ) STRICT;

    CREATE TABLE manufacturer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
      profile_status TEXT NOT NULL DEFAULT 'pending',
      notes TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    ) STRICT;
  `);
  handle.exec(migrationSql);
  handle.exec(`
    CREATE TABLE manufacturer_users (
      id TEXT PRIMARY KEY,
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      email TEXT NOT NULL UNIQUE,
      email_verified INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL DEFAULT 'active',
      role TEXT NOT NULL DEFAULT 'sales_rep',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    ) STRICT;
  `);
}

interface VendorSeed {
  manufacturerId: number;
  name: string;
  country: string;
  profileStatus: string;
  profileUpdatedAt?: number;
  user: { id: string; email: string; accountStatus: string };
}

/** Inserts one vendor chain after the migration, i.e. a vendor approved after 0086 ran. */
function seedVendor(handle: SqliteDb, seed: VendorSeed): void {
  handle.exec(`
    INSERT INTO manufacturers (id, name, country) VALUES
      (${seed.manufacturerId}, ${lit(seed.name)}, ${lit(seed.country)});
    INSERT INTO manufacturer_profiles (manufacturer_id, profile_status, updated_at) VALUES
      (${seed.manufacturerId}, ${lit(seed.profileStatus)}, ${seed.profileUpdatedAt ?? 1});
    INSERT INTO manufacturer_users (id, manufacturer_id, email, email_verified, account_status) VALUES
      (${lit(seed.user.id)}, ${seed.manufacturerId}, ${lit(seed.user.email)}, 1, ${lit(seed.user.accountStatus)});
  `);
}

const PENDING_VENDOR: VendorSeed = {
  manufacturerId: 990662,
  name: "RA-662 Pending Vendor",
  country: "NZ",
  profileStatus: "pending",
  user: { id: "mu-662-pending", email: "ra662-pending@e2e.invalid", accountStatus: "pending" },
};

/** `scripts/lib/local-d1-sqlite.ts` types `all()` with no parameters; the real handle takes them. */
const query = (handle: SqliteDb, text: string, ...args: unknown[]): Row[] =>
  (handle.prepare(text) as unknown as { all: (...values: unknown[]) => Row[] }).all(...args);

const profile = (handle: SqliteDb, id: number): Row | undefined =>
  query(handle, `SELECT * FROM manufacturer_profiles WHERE manufacturer_id = ?`, id)[0];
const user = (handle: SqliteDb, id: string): Row | undefined =>
  query(handle, `SELECT * FROM manufacturer_users WHERE id = ?`, id)[0];
const manufacturer = (handle: SqliteDb, id: number): Row | undefined =>
  query(handle, `SELECT * FROM manufacturers WHERE id = ?`, id)[0];
const orgs = (handle: SqliteDb, id: string): Row[] =>
  query(handle, `SELECT * FROM organisations WHERE id = ?`, id);

let handle: SqliteDb;
let db: D1Database;
let batchCalls: () => number;
let prepared: string[];

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  createStubs(handle);
  ({ db, batchCalls, prepared } = adapter(handle));
});

afterEach(() => {
  vi.restoreAllMocks();
  handle.close();
});

describe("approveRegistration creates and links the vendor organisation (EBATT-662)", () => {
  it("T1 creates the organisation and the link, and flips both statuses", async () => {
    seedVendor(handle, PENDING_VENDOR);

    const result = await approveRegistration(db, PENDING_VENDOR.manufacturerId);

    expect(result.changes).toBe(1);
    expect(profile(handle, PENDING_VENDOR.manufacturerId)).toMatchObject({ profile_status: "active" });
    expect(user(handle, PENDING_VENDOR.user.id)).toMatchObject({ account_status: "active" });
    expect(orgs(handle, "org_m_990662")).toEqual([
      expect.objectContaining({
        id: "org_m_990662",
        slug: "m-990662",
        kind: "business",
        name: "RA-662 Pending Vendor",
        country: "NZ",
      }),
    ]);
    expect(manufacturer(handle, PENDING_VENDOR.manufacturerId)).toMatchObject({
      org_id: "org_m_990662",
    });
    expect(batchCalls()).toBe(1);
  });

  it("T2 makes a second approval a no-op", async () => {
    seedVendor(handle, PENDING_VENDOR);
    await approveRegistration(db, PENDING_VENDOR.manufacturerId);

    const second = await approveRegistration(db, PENDING_VENDOR.manufacturerId);

    expect(second.changes).toBe(0);
    expect(profile(handle, PENDING_VENDOR.manufacturerId)).toMatchObject({ profile_status: "active" });
    expect(manufacturer(handle, PENDING_VENDOR.manufacturerId)).toMatchObject({
      org_id: "org_m_990662",
    });
    expect(orgs(handle, "org_m_990662")).toHaveLength(1);
  });

  it("T3 leaves an 0086-linked active vendor alone", async () => {
    seedVendor(handle, {
      manufacturerId: 990663,
      name: "RA-662 Active Vendor",
      country: "NZ",
      profileStatus: "active",
      profileUpdatedAt: 1,
      user: { id: "mu-662-active", email: "ra662-active@e2e.invalid", accountStatus: "active" },
    });
    handle.exec(`
      INSERT INTO organisations (id, slug, kind, name) VALUES ('org_m_990663', 'm-990663', 'business', 'RA-662 Active Vendor');
      UPDATE manufacturers SET org_id = 'org_m_990663' WHERE id = 990663;
    `);

    const result = await approveRegistration(db, 990663);

    expect(result.changes).toBe(0);
    expect(orgs(handle, "org_m_990663")).toHaveLength(1);
    expect(manufacturer(handle, 990663)).toMatchObject({ org_id: "org_m_990663" });
    expect(profile(handle, 990663)).toMatchObject({ profile_status: "active", updated_at: 1 });
  });

  it("T4 keeps a pre-existing organisation when the pending vendor already has one", async () => {
    seedVendor(handle, PENDING_VENDOR);
    handle.exec(`
      INSERT INTO organisations (id, slug, kind, name, country)
      VALUES ('org_m_990662', 'm-990662', 'business', 'Pre-existing Vendor', NULL);
      UPDATE manufacturers SET org_id = 'org_m_990662' WHERE id = 990662;
    `);

    const result = await approveRegistration(db, 990662);

    expect(result.changes).toBe(1);
    expect(profile(handle, 990662)).toMatchObject({ profile_status: "active" });
    expect(orgs(handle, "org_m_990662")).toEqual([
      expect.objectContaining({ name: "Pre-existing Vendor", country: null }),
    ]);
    expect(manufacturer(handle, 990662)).toMatchObject({ org_id: "org_m_990662" });
  });

  it("T5 gives a suspended vendor no organisation", async () => {
    seedVendor(handle, {
      manufacturerId: 990664,
      name: "RA-662 Suspended Vendor",
      country: "NZ",
      profileStatus: "suspended",
      user: { id: "mu-662-suspended", email: "ra662-suspended@e2e.invalid", accountStatus: "suspended" },
    });

    const result = await approveRegistration(db, 990664);

    expect(result.changes).toBe(0);
    expect(orgs(handle, "org_m_990664")).toHaveLength(0);
    expect(profile(handle, 990664)).toMatchObject({ profile_status: "suspended" });
    expect(user(handle, "mu-662-suspended")).toMatchObject({ account_status: "suspended" });
  });

  it("T6 creates no organisation on rejection", async () => {
    seedVendor(handle, { ...PENDING_VENDOR, manufacturerId: 990665 });

    const result = await rejectRegistration(db, 990665, "not a battery manufacturer");

    expect(result.changes).toBe(1);
    expect(profile(handle, 990665)).toMatchObject({ profile_status: "suspended" });
    expect(user(handle, "mu-662-pending")).toMatchObject({ account_status: "suspended" });
    expect(orgs(handle, "org_m_990665")).toHaveLength(0);
  });

  it("T7 prepares four guarded statements in order and runs one batch", async () => {
    seedVendor(handle, { ...PENDING_VENDOR, manufacturerId: 990666 });
    prepared.length = 0;

    const statements = approvalBatchStatements(db, 990666, 1_700_000_000);
    expect(statements).toHaveLength(4);

    expect(prepared[0]).toContain("UPDATE manufacturer_profiles");
    expect(prepared[0]).toContain("profile_status = 'active'");
    expect(prepared[0]).toContain("profile_status = 'pending'");
    expect(prepared[1]).toContain("UPDATE manufacturer_users");
    expect(prepared[1]).toContain("account_status = 'active'");
    expect(prepared[1]).toContain("updated_at = ?1");
    expect(prepared[2]).toContain("INSERT OR IGNORE INTO organisations");
    expect(prepared[3]).toContain("UPDATE manufacturers");
    expect(prepared[3]).toContain("org_id IS NULL");

    await approveRegistration(db, 990666);
    expect(batchCalls()).toBe(1);
  });
});
