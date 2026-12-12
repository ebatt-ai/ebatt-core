/**
 * Route tests for GET|POST /api/v1/design-reviews (EBATT-882 Sprint 2, plan §12.3).
 * Mock boundary: authenticateRequest, getDesignReviewOffer and the two query
 * functions only; the response envelope runs for real and `toDesignReviewOrderView`
 * keeps its actual implementation (importActual spread). Green mocks are not edge
 * evidence: Sprint 4's §8.A probe exercises the route against a real preview.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole, OrgSummary, ProjectAccess } from "@/lib/orgs/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/design-review/offer", async () => {
  const actual = await vi.importActual<typeof import("@/lib/design-review/offer")>(
    "@/lib/design-review/offer",
  );
  return { ...actual, getDesignReviewOffer: vi.fn() };
});
vi.mock("@/lib/design-review/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/design-review/queries")>(
    "@/lib/design-review/queries",
  );
  return {
    ...actual,
    insertDesignReviewOrder: vi.fn(),
    listDesignReviewOrdersForUser: vi.fn(),
  };
});

import { GET, POST } from "@/app/api/v1/design-reviews/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { getDesignReviewOffer, type DesignReviewOffer } from "@/lib/design-review/offer";
import {
  insertDesignReviewOrder,
  listDesignReviewOrdersForUser,
} from "@/lib/design-review/queries";
import type { DesignReviewOrderRow } from "@/lib/design-review/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockOffer = vi.mocked(getDesignReviewOffer);
const mockInsert = vi.mocked(insertDesignReviewOrder);
const mockList = vi.mocked(listDesignReviewOrdersForUser);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

const TENANT = {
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
};

const PERSONAL_ORG: OrgSummary = {
  id: "org_personal",
  slug: "personal",
  kind: "personal",
  name: "Personal",
};

const ON_SALE: DesignReviewOffer = {
  onSale: true,
  reason: null,
  priceMinor: 12345,
  currency: "USD",
  termsVersion: "terms@1",
};

const SWITCHED_OFF: DesignReviewOffer = {
  onSale: false,
  reason: "switched_off",
  priceMinor: null,
  currency: "USD",
  termsVersion: "draft-0",
};

function setupCfContext(env: Record<string, unknown> = { DB: mockDb }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

function authAs(userId = "u-owner", role: UserRole = "user"): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: `${userId}@example.com`,
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      actor: {
        org: PERSONAL_ORG,
        membershipRole: "owner" as MembershipRole,
        projectAccess: "all" as ProjectAccess,
        canSeeCost: false,
        capabilities: [] as Capability[],
        isOperatorStaff: false,
      },
    },
    tenant: TENANT,
  });
}

function authFail(): void {
  mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
}

const URL = "http://localhost/api/v1/design-reviews";

function post(body: unknown): NextRequest {
  return new NextRequest(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function get(): NextRequest {
  return new NextRequest(URL, { method: "GET" });
}

async function json(response: Response): Promise<any> {
  return response.json();
}

const ORDER_ROW: DesignReviewOrderRow = {
  id: "dro_seed",
  user_id: "u-owner",
  org_id: "org_personal",
  project_context_id: null,
  scope: "single_system",
  price_minor: null,
  currency: "USD",
  status: "requested",
  terms_version: "terms@1",
  terms_accepted_at: "2026-12-04T00:00:00.000Z",
  notes: null,
  created_at: "2026-12-04T00:00:00.000Z",
  updated_at: "2026-12-04T00:00:00.000Z",
};

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  setupCfContext();
  mockOffer.mockReturnValue(ON_SALE);
});

afterEach(() => {
  warnSpy.mockRestore();
  clearCfContext();
});

describe("GET|POST /api/v1/design-reviews", () => {
  it("1: returns 404 before auth when the offer is off, and never inserts", async () => {
    mockOffer.mockReturnValue(SWITCHED_OFF);

    const response = await POST(post({ scope: "single_system", termsAccepted: true }));

    expect(response.status).toBe(404);
    const body = await json(response);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Not found");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("2: returns 401 when the caller is not signed in", async () => {
    authFail();

    const response = await POST(post({ scope: "single_system", termsAccepted: true }));

    expect(response.status).toBe(401);
    expect((await json(response)).error.type).toBe("authentication_error");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("3: rejects termsAccepted: false with 400 and no insert", async () => {
    authAs();

    const response = await POST(post({ scope: "single_system", termsAccepted: false }));

    expect(response.status).toBe(400);
    expect((await json(response)).error.type).toBe("validation_error");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("4: creates one order from the offer and returns 201 { orderId }", async () => {
    authAs("u-owner");
    mockInsert.mockResolvedValue("dro_test");

    const response = await POST(
      post({ scope: "single_system", termsAccepted: true, notes: "x" }),
    );

    expect(response.status).toBe(201);
    const body = await json(response);
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ orderId: "dro_test" });
    expect(body.metadata.standard).toBe("EBATT-882");
    expect(mockInsert).toHaveBeenCalledTimes(1);

    const [dbArg, orderArg] = mockInsert.mock.calls[0];
    expect(dbArg).toBe(mockDb);
    expect(orderArg).toMatchObject({
      userId: "u-owner",
      orgId: "org_personal",
      scope: "single_system",
      priceMinor: 12345,
      currency: "USD",
      termsVersion: "terms@1",
      notes: "x",
    });
    expect(Number.isNaN(Date.parse(orderArg.termsAcceptedAt))).toBe(false);
  });

  it("5: rejects an unknown scope with 400", async () => {
    authAs();

    const response = await POST(post({ scope: "paid", termsAccepted: true }));

    expect(response.status).toBe(400);
    expect((await json(response)).error.type).toBe("validation_error");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("6: GET returns 401 when the caller is not signed in", async () => {
    authFail();

    const response = await GET(get());

    expect(response.status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("7: GET lists exactly the caller's orders in camelCase with no user_id or email", async () => {
    authAs("u-owner");
    mockList.mockResolvedValue([ORDER_ROW]);

    const response = await GET(get());

    expect(response.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith(mockDb, "u-owner");
    const body = await json(response);
    expect(body.result).toEqual({
      orders: [
        {
          id: "dro_seed",
          scope: "single_system",
          priceMinor: null,
          currency: "USD",
          status: "requested",
          termsVersion: "terms@1",
          termsAcceptedAt: "2026-12-04T00:00:00.000Z",
          notes: null,
          createdAt: "2026-12-04T00:00:00.000Z",
          updatedAt: "2026-12-04T00:00:00.000Z",
        },
      ],
    });
    expect(body.result.orders[0]).not.toHaveProperty("user_id");
    expect(body.result.orders[0]).not.toHaveProperty("user_email");
    expect(body.result.orders[0]).not.toHaveProperty("userId");
  });

  it("8: GET still returns orders when the offer is off — it never consults the offer", async () => {
    authAs("u-owner");
    mockOffer.mockReturnValue(SWITCHED_OFF);
    mockList.mockResolvedValue([ORDER_ROW]);

    const response = await GET(get());

    expect(response.status).toBe(200);
    expect((await json(response)).result.orders).toHaveLength(1);
    expect(mockOffer).not.toHaveBeenCalled();
  });

  it("9: POST returns 503 when the DB binding is missing", async () => {
    authAs();
    setupCfContext({});

    const response = await POST(post({ scope: "single_system", termsAccepted: true }));

    expect(response.status).toBe(503);
    expect((await json(response)).error.type).toBe("internal_error");
    expect(mockInsert).not.toHaveBeenCalled();
  });
});
