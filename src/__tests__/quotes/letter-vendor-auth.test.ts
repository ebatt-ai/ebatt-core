/**
 * EBATT-874 Sprint 3 — the winner-only vendor authentication for the letter.
 *
 * The auth middlewares, the quote view and the RFQ-sent lookup are mocked; `letter-release.ts`
 * and `getLetterByQuote` run on real SQLite, so each case proves the order (authenticate → sent →
 * accepted winner → letter) and that an anonymous caller cannot tell a quote with a letter from
 * one without.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import type { QuoteView } from "@/lib/quotes/quote-types";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import { authenticateVendorForLetter } from "@/lib/quotes/letter-vendor-auth";
import { insertLetter } from "@/lib/quotes/letter-store";
import type { D1Database } from "@/lib/cloudflare-types";

const mockAuthenticateRequest = vi.fn();
const mockAuthenticateManufacturer = vi.fn();
const mockGetQuoteViewForActor = vi.fn();
const mockGetManufacturerRfqById = vi.fn();

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}));
vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: (...args: unknown[]) => mockAuthenticateManufacturer(...args),
}));
vi.mock("@/lib/quotes/quote-view", () => ({
  getQuoteViewForActor: (...args: unknown[]) => mockGetQuoteViewForActor(...args),
}));
vi.mock("@/lib/quotes/manufacturer-queries", () => ({
  getManufacturerRfqById: (...args: unknown[]) => mockGetManufacturerRfqById(...args),
}));

let sqlite: SqliteDb;
let db: D1Database;
const request = {} as NextRequest;
const env = (): { DB: D1Database } => ({ DB: db });

const authRequired = { success: false as const, error: "Authentication required", status: 401 as const };
const qId = "q_accepted";
const legacyId = "qr-accepted";

const orgActor = (membershipRole: string) => ({
  success: true as const,
  context: { actor: { org: { id: "org_seller" }, membershipRole } },
});
const manufacturerAuth = (manufacturerId: number, role: string) => ({
  success: true as const,
  context: { manufacturerId, role },
});
const sellerView = (viewer: "seller" | "buyer"): QuoteView =>
  ({
    viewer,
    status: "accepted",
    sellerOrgId: "org_seller",
  }) as unknown as QuoteView;

const seedLetter = async (quoteId: string): Promise<void> => {
  await insertLetter(db, {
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
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  sqlite = openSqlite(":memory:");
  sqlite.exec(`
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
      ('resp-43', 'qr-accepted', 43, 'submitted');
    CREATE TABLE quotes (
      id TEXT PRIMARY KEY,
      seller_org_id TEXT NOT NULL,
      status TEXT NOT NULL
    );
    INSERT INTO quotes (id, seller_org_id, status) VALUES
      ('q_accepted', 'org_seller', 'accepted');
  `);
  sqlite.exec(migrationSql("quote-letters"));
  sqlite.exec(migrationSql("lead-releases"));
  ({ db } = createSqliteD1(sqlite));
  mockAuthenticateRequest.mockResolvedValue(authRequired);
  mockAuthenticateManufacturer.mockResolvedValue(authRequired);
});

afterEach(() => {
  sqlite.close();
});

describe("authenticateVendorForLetter — q_ seller", () => {
  it("returns 401 for an anonymous caller before reading the letter", async () => {
    // The letter exists, but auth runs first, so the answer must still be 401.
    await seedLetter(qId);

    expect(await authenticateVendorForLetter(request, env(), qId)).toEqual({
      ok: false,
      status: 401,
      error: "Authentication required",
    });
  });

  it("returns 404 for the buyer, a non-member and an unaccepted quote", async () => {
    await seedLetter(qId);
    mockAuthenticateRequest.mockResolvedValue(orgActor("member"));

    mockGetQuoteViewForActor.mockResolvedValue(sellerView("buyer"));
    expect(await authenticateVendorForLetter(request, env(), qId)).toMatchObject({
      ok: false,
      status: 404,
      error: "Not found",
    });

    mockGetQuoteViewForActor.mockResolvedValue(null);
    expect(await authenticateVendorForLetter(request, env(), qId)).toMatchObject({
      ok: false,
      status: 404,
    });

    mockGetQuoteViewForActor.mockResolvedValue({ ...sellerView("seller"), status: "issued" });
    expect(await authenticateVendorForLetter(request, env(), qId)).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it("returns the seller principal and canAgree for an owner/admin/member only", async () => {
    await seedLetter(qId);
    mockGetQuoteViewForActor.mockResolvedValue(sellerView("seller"));

    mockAuthenticateRequest.mockResolvedValue(orgActor("admin"));
    expect(await authenticateVendorForLetter(request, env(), qId)).toEqual({
      ok: true,
      principal: {
        vendor: { kind: "org", ref: "org_seller", orgId: "org_seller" },
        canAgree: true,
      },
    });

    mockAuthenticateRequest.mockResolvedValue(orgActor("viewer"));
    expect(await authenticateVendorForLetter(request, env(), qId)).toMatchObject({
      ok: true,
      principal: { canAgree: false },
    });
  });

  it("returns 404 for the authenticated seller when the quote has no letter", async () => {
    mockAuthenticateRequest.mockResolvedValue(orgActor("owner"));
    mockGetQuoteViewForActor.mockResolvedValue(sellerView("seller"));

    expect(await authenticateVendorForLetter(request, env(), qId)).toMatchObject({
      ok: false,
      status: 404,
      error: "Not found",
    });
  });
});

describe("authenticateVendorForLetter — legacy manufacturer", () => {
  it("returns 401 for an anonymous caller with or without a letter", async () => {
    expect(await authenticateVendorForLetter(request, env(), legacyId)).toEqual({
      ok: false,
      status: 401,
      error: "Authentication required",
    });

    await seedLetter(legacyId);
    expect(await authenticateVendorForLetter(request, env(), legacyId)).toEqual({
      ok: false,
      status: 401,
      error: "Authentication required",
    });
  });

  it("returns 404 for a manufacturer the RFQ was not sent to", async () => {
    await seedLetter(legacyId);
    mockAuthenticateManufacturer.mockResolvedValue(manufacturerAuth(43, "admin"));
    mockGetManufacturerRfqById.mockResolvedValue(null);

    expect(await authenticateVendorForLetter(request, env(), legacyId)).toMatchObject({
      ok: false,
      status: 404,
      error: "Not found",
    });
  });

  it("returns 404 for a losing bidder who was sent the RFQ", async () => {
    await seedLetter(legacyId);
    mockAuthenticateManufacturer.mockResolvedValue(manufacturerAuth(43, "admin"));
    mockGetManufacturerRfqById.mockResolvedValue({ id: legacyId });

    expect(await authenticateVendorForLetter(request, env(), legacyId)).toMatchObject({
      ok: false,
      status: 404,
      error: "Not found",
    });
  });

  it("returns the accepted winner and canAgree false only for a viewer", async () => {
    await seedLetter(legacyId);
    mockGetManufacturerRfqById.mockResolvedValue({ id: legacyId });

    mockAuthenticateManufacturer.mockResolvedValue(manufacturerAuth(42, "admin"));
    expect(await authenticateVendorForLetter(request, env(), legacyId)).toEqual({
      ok: true,
      principal: {
        vendor: { kind: "manufacturer", ref: "42", orgId: "org_mfr" },
        canAgree: true,
      },
    });

    mockAuthenticateManufacturer.mockResolvedValue(manufacturerAuth(42, "viewer"));
    expect(await authenticateVendorForLetter(request, env(), legacyId)).toMatchObject({
      ok: true,
      principal: { canAgree: false },
    });
  });

  it("returns 404 for the winner when the quote has no letter", async () => {
    mockAuthenticateManufacturer.mockResolvedValue(manufacturerAuth(42, "admin"));
    mockGetManufacturerRfqById.mockResolvedValue({ id: legacyId });

    expect(await authenticateVendorForLetter(request, env(), legacyId)).toMatchObject({
      ok: false,
      status: 404,
      error: "Not found",
    });
  });
});
