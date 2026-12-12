/**
 * EBATT-874 Sprint 3 — the clause-7 agreement write and the read-only letter views.
 *
 * Real SQLite (`node:sqlite`) with the committed quote-letter and lead-release migrations: the
 * guarded claim, the release insert and the unique index run on a real engine, never a mock.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import { agreeToClause7, type VendorRef } from "@/lib/quotes/letter-release";
import {
  getBuyerLetterStatus,
  getVendorLetterView,
} from "@/lib/quotes/letter-vendor-view";
import { LETTER_CLAUSE_7 } from "@/lib/quotes/letter-of-intent";
import { getLetterByQuote, insertLetter, type NewQuoteLetter } from "@/lib/quotes/letter-store";
import type { D1Database } from "@/lib/cloudflare-types";

type Row = Record<string, unknown>;

let sqlite: SqliteDb;
let db: D1Database;

const exec = (sql: string): void => sqlite.exec(sql);
const countReleases = (): number => {
  const rows = sqlite.prepare("SELECT COUNT(*) AS n FROM lead_releases").all() as Row[];
  return Number(rows[0].n);
};

const legacyVendor: VendorRef = { kind: "manufacturer", ref: "42", orgId: "org_mfr" };
const loserVendor: VendorRef = { kind: "manufacturer", ref: "43", orgId: null };
const orgVendor: VendorRef = { kind: "org", ref: "org_seller", orgId: "org_seller" };

const newLetter = (quoteId: string, overrides: Partial<NewQuoteLetter> = {}): NewQuoteLetter => ({
  quoteId,
  responseId: quoteId.startsWith("q_") ? null : "resp-42",
  templateVersion: "loi@1",
  bodyText: `body-${quoteId}`,
  bodySha256: `sha-${quoteId}`,
  signatoryName: "Ada Buyer",
  signatoryTitle: "Procurement Lead",
  authorityConfirmed: true,
  consentTextVersion: "loi-authority@1",
  authorisedAt: "2026-12-03T10:00:00Z",
  buyerName: "Ada Buyer",
  buyerCompany: "Analytical Co",
  buyerEmail: "ada@example.com",
  buyerAddress: "1 St",
  buyerPhone: "123",
  endDate: "2027-01-02",
  ...overrides,
});

const seedLetter = (quoteId: string, overrides: Partial<NewQuoteLetter> = {}) =>
  insertLetter(db, newLetter(quoteId, overrides));

beforeEach(() => {
  sqlite = openSqlite(":memory:");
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
      ('resp-42', 'qr-accepted', 42, 'accepted'),
      ('resp-43', 'qr-accepted', 43, 'submitted'),
      ('resp-42-noletter', 'qr-noletter', 42, 'accepted'),
      ('resp-42-null', 'qr-null-email', 42, 'accepted'),
      ('resp-42-lapsed', 'qr-lapsed', 42, 'accepted');
    CREATE TABLE quote_requests (id TEXT PRIMARY KEY, buyer_name TEXT, buyer_company TEXT);
    INSERT INTO quote_requests (id, buyer_name, buyer_company) VALUES
      ('qr-accepted', 'Ada Buyer', 'Analytical Co'),
      ('qr-noletter', 'Ada Buyer', 'Analytical Co'),
      ('qr-lapsed', 'Ada Buyer', 'Analytical Co'),
      ('qr-null-email', 'Ada Buyer', 'Analytical Co'),
      ('rfq-q', 'Ada Buyer', 'Analytical Co'),
      ('rfq-at', 'Ada Buyer', 'ada@example.com');
    CREATE TABLE quotes (
      id TEXT PRIMARY KEY,
      seller_org_id TEXT NOT NULL,
      status TEXT NOT NULL,
      rfq_id TEXT
    );
    INSERT INTO quotes (id, seller_org_id, status, rfq_id) VALUES
      ('q_accepted', 'org_seller', 'accepted', 'rfq-q'),
      ('q_at', 'org_seller', 'accepted', 'rfq-at');
  `);
  sqlite.exec(migrationSql("quote-letters"));
  sqlite.exec(migrationSql("lead-releases"));
  ({ db } = createSqliteD1(sqlite));
});

afterEach(() => {
  sqlite.close();
});

describe("agreeToClause7", () => {
  it("writes one release with the stored buyer details and the consent version", async () => {
    await seedLetter("qr-accepted");
    const now = new Date("2026-12-03T12:00:00Z");

    const result = await agreeToClause7(
      db,
      {
        quoteId: "qr-accepted",
        vendor: legacyVendor,
        signatoryName: " Sam Supplier ",
        signatoryTitle: "Director",
        authorityConfirmed: true,
      },
      now,
    );

    expect(result).toEqual({
      ok: true,
      agreement: { agreedAt: now.toISOString(), name: "Sam Supplier", title: "Director" },
    });
    const rows = sqlite
      .prepare("SELECT * FROM lead_releases")
      .all() as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      quote_id: "qr-accepted",
      vendor_kind: "manufacturer",
      vendor_ref: "42",
      vendor_org_id: "org_mfr",
      buyer_name: "Ada Buyer",
      buyer_company: "Analytical Co",
      buyer_email: "ada@example.com",
      buyer_address: "1 St",
      buyer_phone: "123",
      consent_text_version: "loi-clause7@1",
      agreed_by_name: "Sam Supplier",
      agreed_by_title: "Director",
      agreed_at: now.toISOString(),
    });
    expect((await getLetterByQuote(db, "qr-accepted"))?.vendorAgreedAt).toBe(
      now.toISOString(),
    );
  });

  it("uses the injected day, not the wall clock, for the SQL lapse guard", async () => {
    // The claim's end-date predicate must read the day the caller supplied, like the JS
    // pre-check does. Here the real clock is past the end date but the injected day is not.
    await seedLetter("qr-accepted", { endDate: "2026-12-01" });
    const now = new Date("2026-11-30T12:00:00Z");

    const result = await agreeToClause7(
      db,
      {
        quoteId: "qr-accepted",
        vendor: legacyVendor,
        signatoryName: "Sam Supplier",
        signatoryTitle: "Director",
        authorityConfirmed: true,
      },
      now,
    );

    expect(result).toEqual({
      ok: true,
      agreement: { agreedAt: now.toISOString(), name: "Sam Supplier", title: "Director" },
    });
    expect(countReleases()).toBe(1);
  });

  it("returns the stored agreement on a repeat and leaves the timestamp unchanged", async () => {
    await seedLetter("qr-accepted");
    const first = await agreeToClause7(
      db,
      {
        quoteId: "qr-accepted",
        vendor: legacyVendor,
        signatoryName: "Sam Supplier",
        signatoryTitle: "Director",
        authorityConfirmed: true,
      },
      new Date("2026-12-03T12:00:00Z"),
    );
    const second = await agreeToClause7(
      db,
      {
        quoteId: "qr-accepted",
        vendor: legacyVendor,
        signatoryName: "Other Name",
        signatoryTitle: "Other Title",
        authorityConfirmed: true,
      },
      new Date("2026-12-04T12:00:00Z"),
    );

    expect(second).toEqual(first);
    expect(countReleases()).toBe(1);
    expect((await getLetterByQuote(db, "qr-accepted"))?.vendorAgreedAt).toBe(
      "2026-12-03T12:00:00.000Z",
    );
  });

  it("settles two concurrent agreements on exactly one release row", async () => {
    await seedLetter("qr-accepted");
    const now = new Date("2026-12-03T12:00:00Z");
    const input = {
      quoteId: "qr-accepted",
      vendor: legacyVendor,
      signatoryName: "Sam Supplier",
      signatoryTitle: "Director",
      authorityConfirmed: true,
    };

    const [first, second] = await Promise.all([
      agreeToClause7(db, input, now),
      agreeToClause7(db, { ...input, signatoryName: "Second Signatory" }, now),
    ]);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(countReleases()).toBe(1);
    expect((await getLetterByQuote(db, "qr-accepted"))?.vendorAgreedAt).toBe(
      now.toISOString(),
    );
  });

  it("refuses a missing tick, blank name or blank title and writes nothing", async () => {
    await seedLetter("qr-accepted");
    const base = {
      quoteId: "qr-accepted",
      vendor: legacyVendor,
      signatoryName: "Sam Supplier",
      signatoryTitle: "Director",
      authorityConfirmed: true,
    };

    expect(await agreeToClause7(db, { ...base, authorityConfirmed: false })).toEqual({
      ok: false,
      error: "not_ticked",
    });
    expect(await agreeToClause7(db, { ...base, signatoryName: "   " })).toEqual({
      ok: false,
      error: "missing_signatory",
    });
    expect(await agreeToClause7(db, { ...base, signatoryTitle: "" })).toEqual({
      ok: false,
      error: "missing_signatory",
    });
    expect(countReleases()).toBe(0);
    expect((await getLetterByQuote(db, "qr-accepted"))?.vendorAgreedAt).toBeNull();
  });

  it("returns no_letter when the accepted quote has no stored letter", async () => {
    const result = await agreeToClause7(db, {
      quoteId: "qr-noletter",
      vendor: legacyVendor,
      signatoryName: "Sam Supplier",
      signatoryTitle: "Director",
      authorityConfirmed: true,
    });

    expect(result).toEqual({ ok: false, error: "no_letter" });
    expect(countReleases()).toBe(0);
  });

  it("refuses a lapsed letter and writes nothing", async () => {
    await seedLetter("qr-lapsed", { endDate: "2026-12-01" });
    const result = await agreeToClause7(
      db,
      {
        quoteId: "qr-lapsed",
        vendor: legacyVendor,
        signatoryName: "Sam Supplier",
        signatoryTitle: "Director",
        authorityConfirmed: true,
      },
      new Date("2026-12-03T12:00:00Z"),
    );

    expect(result).toEqual({ ok: false, error: "letter_lapsed" });
    expect(countReleases()).toBe(0);
    expect((await getLetterByQuote(db, "qr-lapsed"))?.vendorAgreedAt).toBeNull();
  });

  it("refuses a letter with no stored buyer email", async () => {
    await seedLetter("qr-null-email", { buyerEmail: null });
    const result = await agreeToClause7(
      db,
      {
        quoteId: "qr-null-email",
        vendor: legacyVendor,
        signatoryName: "Sam Supplier",
        signatoryTitle: "Director",
        authorityConfirmed: true,
      },
      new Date("2026-12-03T12:00:00Z"),
    );

    expect(result).toEqual({ ok: false, error: "no_letter" });
    expect(countReleases()).toBe(0);
  });
});

describe("getVendorLetterView", () => {
  const now = new Date("2026-12-03T12:00:00Z");

  it("shows clause 7 only to the legacy winner before agreement", async () => {
    await seedLetter("qr-accepted");

    expect(await getVendorLetterView(db, "qr-accepted", legacyVendor, now)).toEqual({
      agreementRequired: true,
      lapsed: false,
      clause7: LETTER_CLAUSE_7,
      letterDate: "2026-12-03",
      buyerCompany: "Analytical Co",
      letter: null,
      released: null,
      agreement: null,
    });
  });

  it("returns the stored letter and released details after agreement", async () => {
    await seedLetter("qr-accepted");
    const agreedAt = new Date("2026-12-03T12:00:00Z");
    await agreeToClause7(
      db,
      {
        quoteId: "qr-accepted",
        vendor: legacyVendor,
        signatoryName: "Sam Supplier",
        signatoryTitle: "Director",
        authorityConfirmed: true,
      },
      agreedAt,
    );

    expect(await getVendorLetterView(db, "qr-accepted", legacyVendor, now)).toEqual({
      agreementRequired: false,
      lapsed: false,
      clause7: LETTER_CLAUSE_7,
      letterDate: "2026-12-03",
      buyerCompany: "Analytical Co",
      letter: {
        templateVersion: "loi@1",
        bodyText: "body-qr-accepted",
        authorisedAt: "2026-12-03T10:00:00Z",
      },
      released: {
        name: "Ada Buyer",
        company: "Analytical Co",
        email: "ada@example.com",
        address: "1 St",
        phone: "123",
      },
      agreement: { name: "Sam Supplier", title: "Director", agreedAt: agreedAt.toISOString() },
    });
  });

  it("shows the q_ seller the same clause-only view before agreement", async () => {
    await seedLetter("q_accepted");

    expect(await getVendorLetterView(db, "q_accepted", orgVendor, now)).toMatchObject({
      agreementRequired: true,
      lapsed: false,
      letterDate: "2026-12-03",
      buyerCompany: "Analytical Co",
      letter: null,
      released: null,
      agreement: null,
    });
  });

  it("returns null for a loser or an organisation that is not the seller", async () => {
    await seedLetter("qr-accepted");
    await seedLetter("q_accepted");

    expect(await getVendorLetterView(db, "qr-accepted", loserVendor, now)).toBeNull();
    expect(
      await getVendorLetterView(
        db,
        "q_accepted",
        { kind: "org", ref: "org_buyer", orgId: "org_buyer" },
        now,
      ),
    ).toBeNull();
  });

  it("marks a lapsed unagreed letter and releases nothing", async () => {
    await seedLetter("qr-lapsed", { endDate: "2026-12-01" });

    expect(await getVendorLetterView(db, "qr-lapsed", legacyVendor, now)).toEqual({
      agreementRequired: false,
      lapsed: true,
      clause7: LETTER_CLAUSE_7,
      letterDate: "2026-12-03",
      buyerCompany: "Analytical Co",
      letter: null,
      released: null,
      agreement: null,
    });
  });

  it("hides a P01 company that is an email address", async () => {
    await seedLetter("q_at");

    expect(await getVendorLetterView(db, "q_at", orgVendor, now)).toMatchObject({
      buyerCompany: null,
      letter: null,
    });
  });
});

describe("getBuyerLetterStatus", () => {
  const now = new Date("2026-12-03T12:00:00Z");

  it("moves pending → sent → failed → failed_final from the stored columns", async () => {
    await seedLetter("qr-accepted");

    expect(await getBuyerLetterStatus(db, "qr-accepted", now)).toMatchObject({
      vendorEmail: "pending",
      vendorEmailAttempts: 0,
      vendorAgreedAt: null,
      lapsed: false,
      agreedByName: null,
      agreedByTitle: null,
    });

    exec(`UPDATE quote_letters SET vendor_email_sent_at = '2026-12-03T11:00:00Z'
      WHERE quote_id = 'qr-accepted'`);
    expect((await getBuyerLetterStatus(db, "qr-accepted", now))?.vendorEmail).toBe("sent");

    exec(`UPDATE quote_letters SET vendor_email_sent_at = NULL, vendor_email_attempts = 1,
      vendor_email_last_error = 'smtp down' WHERE quote_id = 'qr-accepted'`);
    expect((await getBuyerLetterStatus(db, "qr-accepted", now))?.vendorEmail).toBe("failed");

    exec(`UPDATE quote_letters SET vendor_email_attempts = 3 WHERE quote_id = 'qr-accepted'`);
    expect((await getBuyerLetterStatus(db, "qr-accepted", now))?.vendorEmail).toBe(
      "failed_final",
    );
  });

  it("keeps a zero-attempt row pending even if an error is stored", async () => {
    await seedLetter("qr-accepted");
    exec(`UPDATE quote_letters SET vendor_email_last_error = 'smtp down'
      WHERE quote_id = 'qr-accepted'`);

    expect((await getBuyerLetterStatus(db, "qr-accepted", now))?.vendorEmail).toBe("pending");
  });

  it("flags a lapsed unagreed letter and reports the release signatory after agreement", async () => {
    await seedLetter("qr-lapsed", { endDate: "2026-12-01" });
    expect((await getBuyerLetterStatus(db, "qr-lapsed", now))?.lapsed).toBe(true);

    await seedLetter("qr-accepted");
    await agreeToClause7(
      db,
      {
        quoteId: "qr-accepted",
        vendor: legacyVendor,
        signatoryName: "Sam Supplier",
        signatoryTitle: "Director",
        authorityConfirmed: true,
      },
      now,
    );
    expect(await getBuyerLetterStatus(db, "qr-accepted", now)).toMatchObject({
      vendorAgreedAt: now.toISOString(),
      lapsed: false,
      agreedByName: "Sam Supplier",
      agreedByTitle: "Director",
    });
  });

  it("returns null when the quote has no letter", async () => {
    expect(await getBuyerLetterStatus(db, "qr-noletter", now)).toBeNull();
  });
});
