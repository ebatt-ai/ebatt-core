/**
 * EBATT-297 Sprint 2 — default-enclosed catalog filter (spec §5 S2 cases 1-7).
 * Query-layer cases use the REAL listCabinets/searchCabinets (via importActual)
 * against a capture-DB; route-layer cases mock the queries module and pin the
 * undefined→false default at both seams (risk R4: an inverted default would
 * silently leak rack rows into every existing catalog consumer).
 *
 * NOT a Runtime Acceptance check — vitest mocks the Workers boundary. §8.A is
 * a Sprint 5 deliverable (scripts/verify-rack-catalog-runtime.ts).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/cabinets/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/cabinets/queries")>(
    "@/lib/cabinets/queries",
  );
  return { ...actual, listCabinets: vi.fn(), searchCabinets: vi.fn() };
});

import { GET as listRoute } from "@/app/api/v1/cabinets/route";
import { GET as searchRoute } from "@/app/api/v1/cabinets/search/route";
import { GET as exportRoute } from "@/app/api/v1/cabinets/export/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { listCabinets, searchCabinets } from "@/lib/cabinets/queries";

const actualQueries = await vi.importActual<
  typeof import("@/lib/cabinets/queries")
>("@/lib/cabinets/queries");

const mockAuth = vi.mocked(authenticateRequest);
const mockListCabinets = vi.mocked(listCabinets);
const mockSearchCabinets = vi.mocked(searchCabinets);

function createCaptureDB() {
  const stmt = {
    bind: vi.fn().mockReturnThis(),
    all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
  };
  const prepare = vi.fn().mockReturnValue(stmt);
  return { db: { prepare } as never, prepare, stmt };
}

function authAs(role: UserRole): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "u-rack-filter",
      email: "admin@ebatt.ai",
      tenantId: "ebatt",
      role,
      rateLimitTier: "enterprise",
    },
    tenant: {
      id: "ebatt",
      domain: "ebatt.ai",
      corsOrigin: "https://ebatt.ai",
      cookieDomain: "ebatt.ai",
      name: "eBatt.ai",
      displayName: "eBatt.ai",
      fromEmail: "eBatt.ai <reports@ebatt.ai>",
      replyToEmail: "support@ebatt.ai",
      stripeProductPrefix: "eBatt.ai",
      sourceSite: "ebatt.ai",
    },
  });
}

describe("query layer — is_open_frame / review_status conditions", () => {
  it("case 1: listCabinets(db) defaults to enclosed-only (is_open_frame = 0)", async () => {
    const { db, prepare, stmt } = createCaptureDB();
    await actualQueries.listCabinets(db);
    expect(prepare.mock.calls[0][0]).toContain("is_open_frame = ?");
    expect(stmt.bind).toHaveBeenCalledWith(0);
  });

  it("case 2: listCabinets(db, 'substation', true) binds category then 1", async () => {
    const { db, stmt } = createCaptureDB();
    await actualQueries.listCabinets(db, "substation", true);
    expect(stmt.bind).toHaveBeenCalledWith("substation", 1);
  });

  it("case 3: listCabinets(db, undefined, 'all') issues no is_open_frame condition", async () => {
    const { db, prepare, stmt } = createCaptureDB();
    await actualQueries.listCabinets(db, undefined, "all");
    expect(prepare.mock.calls[0][0]).not.toContain("is_open_frame");
    expect(stmt.bind).toHaveBeenCalledWith();
  });

  it("case 4: searchCabinets adds review_status condition; empty params pin the R4 default", async () => {
    const withStatus = createCaptureDB();
    await actualQueries.searchCabinets(withStatus.db, {
      review_status: "unreviewed",
    });
    expect(withStatus.prepare.mock.calls[0][0]).toContain("review_status = ?");
    expect(withStatus.stmt.bind).toHaveBeenCalledWith(0, "unreviewed");

    const empty = createCaptureDB();
    await actualQueries.searchCabinets(empty.db, {});
    expect(empty.prepare.mock.calls[0][0]).toContain(
      "WHERE is_open_frame = ? ORDER BY sort_order ASC",
    );
    expect(empty.stmt.bind).toHaveBeenCalledWith(0);
  });
});

describe("route layer — param threading (mocked queries module)", () => {
  const cfKey = Symbol.for("__cloudflare-context__") as unknown as string;
  const originalCtx = (globalThis as Record<string, unknown>)[cfKey];

  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as Record<string, unknown>)[cfKey] = {
      env: { DB: { prepare: vi.fn() } },
    };
    mockListCabinets.mockResolvedValue([]);
    mockSearchCabinets.mockResolvedValue([]);
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>)[cfKey] = originalCtx;
  });

  it("case 5: GET /api/v1/cabinets?is_open_frame=bogus → 400 validation_error, not 500", async () => {
    const res = await listRoute(
      new NextRequest("http://localhost/api/v1/cabinets?is_open_frame=bogus"),
    );
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.error.type).toBe("validation_error");
    expect(data.error.message).toContain("is_open_frame");
    expect(mockListCabinets).not.toHaveBeenCalled();
  });

  it("case 6: list route maps no-param→false, all→'all', true→true (R4 route seam)", async () => {
    await listRoute(new NextRequest("http://localhost/api/v1/cabinets"));
    expect(mockListCabinets.mock.calls[0][1]).toBeUndefined();
    expect(mockListCabinets.mock.calls[0][2]).toBe(false);

    mockListCabinets.mockClear();
    await listRoute(
      new NextRequest("http://localhost/api/v1/cabinets?is_open_frame=all"),
    );
    expect(mockListCabinets.mock.calls[0][2]).toBe("all");

    mockListCabinets.mockClear();
    await listRoute(
      new NextRequest("http://localhost/api/v1/cabinets?is_open_frame=true"),
    );
    expect(mockListCabinets.mock.calls[0][2]).toBe(true);
  });

  it("case 7: export route calls listCabinets with 'all' (round-trip guarantee)", async () => {
    authAs("user");
    const res = await exportRoute(
      new NextRequest("http://localhost/api/v1/cabinets/export"),
    );
    expect(res.status).toBe(200);
    expect(mockListCabinets).toHaveBeenCalledTimes(1);
    expect(mockListCabinets.mock.calls[0][2]).toBe("all");
  });

  it("search-mapping pin: flags thread through; omitted is_open_frame stays absent", async () => {
    await searchRoute(
      new NextRequest(
        "http://localhost/api/v1/cabinets/search?is_open_frame=true&review_status=verified",
      ),
    );
    expect(mockSearchCabinets.mock.calls[0][1]).toMatchObject({
      is_open_frame: true,
      review_status: "verified",
    });

    mockSearchCabinets.mockClear();
    await searchRoute(new NextRequest("http://localhost/api/v1/cabinets/search"));
    expect(mockSearchCabinets.mock.calls[0][1]).not.toHaveProperty(
      "is_open_frame",
    );
  });
});
