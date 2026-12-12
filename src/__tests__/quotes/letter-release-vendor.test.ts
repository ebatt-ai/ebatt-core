/**
 * EBATT-874 Sprint 1 — the both-shape vendor/email lookup in `src/lib/quotes/letter-release.ts`.
 * Real SQLite (`node:sqlite`), seeded with only the columns each query reads. The email order is
 * operator amendment 8 (legacy admin then sales_rep, never viewer; q_ owner, admin, member, all
 * verified and active).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import {
  getAgreement,
  resolveVendorEmail,
  resolveVendorForAccept,
  resolveVendorForQuote,
  type VendorRef,
} from "@/lib/quotes/letter-release";
import type { D1Database } from "@/lib/cloudflare-types";

let sqlite: SqliteDb;
let db: D1Database;

const exec = (sql: string): void => sqlite.exec(sql);

const legacyFixture = (): void => {
  exec(`
    CREATE TABLE manufacturers (id INTEGER PRIMARY KEY, org_id TEXT);
    INSERT INTO manufacturers (id, org_id) VALUES (42, 'org_mfr'), (43, NULL);
    CREATE TABLE quote_responses (
      id TEXT PRIMARY KEY,
      quote_request_id TEXT NOT NULL,
      manufacturer_id INTEGER NOT NULL,
      status TEXT NOT NULL
    );
    INSERT INTO quote_responses (id, quote_request_id, manufacturer_id, status) VALUES
      ('resp-42', 'qr-legacy', 42, 'submitted'),
      ('resp-43', 'qr-legacy', 43, 'submitted'),
      ('resp-accepted', 'qr-accepted', 42, 'accepted');
    CREATE TABLE quote_requests (id TEXT PRIMARY KEY);
    INSERT INTO quote_requests (id) VALUES ('qr-legacy'), ('qr-accepted'), ('qr-open');
    CREATE TABLE manufacturer_users (
      id TEXT PRIMARY KEY,
      manufacturer_id INTEGER NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL,
      created_at TEXT
    );
  `);
};

const orgFixture = (): void => {
  exec(`
    CREATE TABLE quotes (id TEXT PRIMARY KEY, seller_org_id TEXT NOT NULL, status TEXT NOT NULL);
    INSERT INTO quotes (id, seller_org_id, status) VALUES
      ('q_accepted', 'org_seller', 'accepted'),
      ('q_draft', 'org_seller', 'draft');
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL,
      created_at TEXT
    );
    CREATE TABLE memberships (
      user_id TEXT NOT NULL,
      org_id TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT,
      PRIMARY KEY (user_id, org_id)
    );
  `);
};

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  legacyFixture();
  orgFixture();
  sqlite.exec(migrationSql("quote-letters"));
  sqlite.exec(migrationSql("lead-releases"));
  ({ db } = createSqliteD1(sqlite));
});

afterEach(() => {
  sqlite.close();
});

describe("resolveVendorForAccept / resolveVendorForQuote", () => {
  it("maps a legacy response to its manufacturer and carries org_id or NULL", async () => {
    expect(await resolveVendorForAccept(db, "qr-legacy", "resp-42")).toEqual({
      ok: true,
      vendor: { kind: "manufacturer", ref: "42", orgId: "org_mfr" },
    });
    expect(await resolveVendorForAccept(db, "qr-legacy", "resp-43")).toEqual({
      ok: true,
      vendor: { kind: "manufacturer", ref: "43", orgId: null },
    });
  });

  it("refuses a missing or empty response id and a response from another quote", async () => {
    expect(await resolveVendorForAccept(db, "qr-legacy", null)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await resolveVendorForAccept(db, "qr-legacy", "")).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await resolveVendorForAccept(db, "qr-open", "resp-42")).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("maps a q_ quote's seller organisation to both ref and orgId", async () => {
    expect(await resolveVendorForAccept(db, "q_accepted", null)).toEqual({
      ok: true,
      vendor: { kind: "org", ref: "org_seller", orgId: "org_seller" },
    });
    expect(await resolveVendorForAccept(db, "q_missing", null)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("returns the accepted legacy winner and refuses an open quote", async () => {
    expect(await resolveVendorForQuote(db, "qr-accepted")).toEqual({
      ok: true,
      vendor: { kind: "manufacturer", ref: "42", orgId: "org_mfr" },
    });
    expect(await resolveVendorForQuote(db, "qr-open")).toEqual({
      ok: false,
      error: "not_accepted",
    });
    // No accepted response and this module never names quote_requests; both cases are refusals.
    expect(await resolveVendorForQuote(db, "qr_missing")).toEqual({
      ok: false,
      error: "not_accepted",
    });
  });

  it("returns the accepted q_ seller and refuses a draft or unknown quote", async () => {
    expect(await resolveVendorForQuote(db, "q_accepted")).toEqual({
      ok: true,
      vendor: { kind: "org", ref: "org_seller", orgId: "org_seller" },
    });
    expect(await resolveVendorForQuote(db, "q_draft")).toEqual({
      ok: false,
      error: "not_accepted",
    });
    expect(await resolveVendorForQuote(db, "q_missing")).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});

describe("resolveVendorEmail — amendment 8", () => {
  const manufacturer = (ref: string): VendorRef => ({ kind: "manufacturer", ref, orgId: null });
  const org = (ref: string): VendorRef => ({ kind: "org", ref, orgId: ref });

  it("legacy: returns the active admin and ignores suspended, pending and viewer users", async () => {
    exec(`
      INSERT INTO manufacturer_users
        (id, manufacturer_id, email, role, account_status, created_at) VALUES
        ('mu-suspended', 42, 'suspended@example.com', 'admin', 'suspended', '2026-01-01'),
        ('mu-viewer', 42, 'viewer@example.com', 'viewer', 'active', '2026-01-01'),
        ('mu-pending', 42, 'pending@example.com', 'sales_rep', 'pending', '2026-01-01'),
        ('mu-admin', 42, 'admin@example.com', 'admin', 'active', '2026-02-01');
    `);
    expect(await resolveVendorEmail(db, manufacturer("42"))).toBe("admin@example.com");
  });

  it("legacy: falls back to an active sales_rep when no admin is active", async () => {
    exec(`
      INSERT INTO manufacturer_users
        (id, manufacturer_id, email, role, account_status, created_at) VALUES
        ('mu-suspended', 42, 'suspended@example.com', 'admin', 'suspended', '2026-01-01'),
        ('mu-rep', 42, 'rep@example.com', 'sales_rep', 'active', '2026-02-01');
    `);
    expect(await resolveVendorEmail(db, manufacturer("42"))).toBe("rep@example.com");
  });

  it("legacy: returns null when no permitted active contact exists", async () => {
    exec(`INSERT INTO manufacturer_users
      (id, manufacturer_id, email, role, account_status) VALUES
      ('mu-viewer', 43, 'viewer@example.com', 'viewer', 'active')`);
    expect(await resolveVendorEmail(db, manufacturer("43"))).toBeNull();
  });

  it("q_: returns the verified active owner before an admin or member", async () => {
    exec(`
      INSERT INTO users (id, email, email_verified, account_status, created_at) VALUES
        ('u-admin', 'admin@example.com', 1, 'active', '2026-01-01'),
        ('u-owner', 'owner@example.com', 1, 'active', '2026-03-01'),
        ('u-member', 'member@example.com', 1, 'active', '2026-04-01');
      INSERT INTO memberships (user_id, org_id, role) VALUES
        ('u-admin', 'org_seller', 'admin'),
        ('u-owner', 'org_seller', 'owner'),
        ('u-member', 'org_seller', 'member');
    `);
    expect(await resolveVendorEmail(db, org("org_seller"))).toBe("owner@example.com");
  });

  it("q_: falls back to admin, then member", async () => {
    exec(`
      INSERT INTO users (id, email, email_verified, account_status, created_at) VALUES
        ('u-admin', 'admin@example.com', 1, 'active', '2026-01-01'),
        ('u-member', 'member@example.com', 1, 'active', '2026-04-01');
      INSERT INTO memberships (user_id, org_id, role) VALUES
        ('u-admin', 'org_seller', 'admin'),
        ('u-member', 'org_seller', 'member');
    `);
    expect(await resolveVendorEmail(db, org("org_seller"))).toBe("admin@example.com");
  });

  it("q_: returns null for an unverified or suspended contact, or a viewer only", async () => {
    exec(`
      INSERT INTO users (id, email, email_verified, account_status) VALUES
        ('u-unverified', 'unverified@example.com', 0, 'active'),
        ('u-suspended', 'suspended@example.com', 1, 'suspended'),
        ('u-viewer', 'viewer@example.com', 1, 'active');
      INSERT INTO memberships (user_id, org_id, role) VALUES
        ('u-unverified', 'org_seller', 'owner'),
        ('u-suspended', 'org_seller', 'admin'),
        ('u-viewer', 'org_seller', 'viewer');
    `);
    expect(await resolveVendorEmail(db, org("org_seller"))).toBeNull();
  });
});

describe("getAgreement", () => {
  it("returns null until a release row exists, then the stored name, title and time", async () => {
    const vendor: VendorRef = { kind: "manufacturer", ref: "42", orgId: "org_mfr" };
    expect(await getAgreement(db, "qr-accepted", vendor)).toBeNull();

    exec(`INSERT INTO lead_releases
      (id, quote_id, vendor_kind, vendor_ref, buyer_name, buyer_company, buyer_email,
       consent_text_version, agreed_by_name, agreed_by_title, agreed_at)
      VALUES ('release-1', 'qr-accepted', 'manufacturer', '42', 'Ada', 'Analytical',
              'ada@example.com', 'loi-clause7@1', 'Sam Supplier', 'Director',
              '2026-12-03T11:00:00Z')`);

    expect(await getAgreement(db, "qr-accepted", vendor)).toEqual({
      agreedAt: "2026-12-03T11:00:00Z",
      name: "Sam Supplier",
      title: "Director",
    });
    expect(await getAgreement(db, "qr-accepted", { ...vendor, ref: "43" })).toBeNull();
  });
});
