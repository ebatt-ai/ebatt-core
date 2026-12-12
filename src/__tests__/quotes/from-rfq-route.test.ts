/**
 * EBATT-664 Sprint 6: GET/POST /api/v1/quotes/from-rfq.
 *
 * Mocked-auth route convention copied from src/__tests__/quotes/legacy-dispatch-route.test.ts:
 * the route module is dynamically imported after the mocks and a stub `__cloudflare-context__`
 * env is installed. Both library functions are mocked, so a case proves the route's guards,
 * status mapping and argument plumbing — not live D1 access, authorisation or persistence.
 * RA-664a–j on a routes-stripped preview are the live proof (Sprint 7).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import { CREDIT_LINE_LIMIT_MESSAGE } from "@/lib/engineering-charge/credit";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockPreview = vi.fn();
const mockCreate = vi.fn();
vi.mock("@/lib/quotes/quote-create", () => ({
  loadQuotePreview: (...args: unknown[]) => mockPreview(...args),
  createQuoteFromRfq: (...args: unknown[]) => mockCreate(...args),
}));

const mocks = vi.hoisted(() => ({ withEngineeringCredit: vi.fn() }));
vi.mock("@/lib/engineering-charge/credit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/engineering-charge/credit")>()),
  withEngineeringCredit: (...args: unknown[]) => mocks.withEngineeringCredit(...args),
}));

const mockDb = { prepare: vi.fn() };

const ACTOR = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
  isOperatorStaff: false,
};

const RFQ_ID = "22222222-2222-2222-2222-222222222222";
const URL_BASE = "https://kereru.example/api/v1/quotes/from-rfq";

const PREVIEW = {
  rfq: {
    id: RFQ_ID,
    title: "Battery supply",
    status: "submitted",
    deliveryCountry: "Australia",
    deliveryRegion: "QLD",
    quantity: 2,
    requirementsText: null,
    requiredByDate: null,
    projectId: null,
  },
  sellerOrgId: "org_kereru",
  buyerOrgId: "org_u_buyer",
  suggestedMarketId: "AU",
  markets: [
    { marketId: "AU", currency: "AUD", taxName: "GST", taxRateBp: 1000 },
    { marketId: "NZ", currency: "NZD", taxName: "GST", taxRateBp: 1500 },
  ],
  existingQuoteId: null,
};

const LINES = [
  {
    kind: "product",
    description: "Battery",
    quantity: 2,
    unitPriceMinor: 100000,
    costMinor: 80000,
  },
  { kind: "service", description: "Install", quantity: 1, unitPriceMinor: 50000 },
];

const CREATE_BODY = {
  rfqId: RFQ_ID,
  marketId: "AU",
  validUntil: "2030-01-31",
  lines: LINES,
};

const CREATED = { quoteId: "q_11111111-1111-1111-1111-111111111111", lineCount: 2 };

function authSuccess() {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "u_seller",
      email: "seller@kereru.example",
      tenantId: "kereru",
      role: "user",
      rateLimitTier: "free",
      actor: ACTOR,
    },
    tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
  };
}

function authFailure(status: 401 | 403 | 429 = 401) {
  return { success: false, error: "Authentication required", status };
}

async function callGet(rfqId?: string): Promise<Response> {
  const { GET } = await import("@/app/api/v1/quotes/from-rfq/route");
  const url = rfqId === undefined ? URL_BASE : `${URL_BASE}?rfqId=${encodeURIComponent(rfqId)}`;
  return GET(new NextRequest(url, { method: "GET" }));
}

async function callPost(body: unknown): Promise<Response> {
  const { POST } = await import("@/app/api/v1/quotes/from-rfq/route");
  const req = new NextRequest(URL_BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return POST(req);
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
  mocks.withEngineeringCredit.mockReset();
  mocks.withEngineeringCredit.mockResolvedValue({ ok: true, input: CREATE_BODY, credit: null });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("GET /api/v1/quotes/from-rfq — preview", () => {
  it("should return 200 with the preview and the EBATT-664 standard", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockPreview.mockResolvedValue(PREVIEW);

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result).toEqual(PREVIEW);
    expect(body.metadata.standard).toBe("EBATT-664");
    expect(mockPreview).toHaveBeenCalledWith(mockDb, RFQ_ID, ACTOR);
  });

  it("should answer 400 for a missing or whitespace-only rfqId before any read", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    for (const rfqId of [undefined, "", "   "]) {
      const res = await callGet(rfqId);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.type).toBe("validation_error");
    }
    expect(mockPreview).not.toHaveBeenCalled();
  });

  it("should answer 404 for seller_not_authorised (plan §20.2 item 3)", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockPreview.mockResolvedValue({ kind: "seller_not_authorised" });

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("RFQ not found");
  });

  it("should answer 404 for rfq_not_found", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockPreview.mockResolvedValue({ kind: "rfq_not_found" });

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(404);
    expect((await res.json()).error.type).toBe("validation_error");
  });

  it("should answer 409 for buyer_org_missing", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockPreview.mockResolvedValue({ kind: "buyer_org_missing" });

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(409);
    expect((await res.json()).error.type).toBe("validation_error");
  });

  it("should answer 403 for actor_without_org (A8)", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockPreview.mockResolvedValue({ kind: "actor_without_org" });

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
  });

  it("should answer 401 when authentication fails", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
    expect(mockPreview).not.toHaveBeenCalled();
  });

  it("should answer 503 without a DB binding and never call auth", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callGet(RFQ_ID);
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/quotes/from-rfq — create", () => {
  it("should return 201 with the parsed input passed to the library", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockCreate.mockResolvedValue(CREATED);

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(201);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result).toEqual(CREATED);
    expect(body.metadata.standard).toBe("EBATT-664");
    expect(mockCreate).toHaveBeenCalledWith(mockDb, CREATE_BODY, ACTOR, "u_seller");
    expect((mockCreate.mock.calls[0][1] as typeof CREATE_BODY).lines[0].costMinor).toBe(80000);
  });

  it("should answer 400 with the Zod issues for an empty line list", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    const res = await callPost({ ...CREATE_BODY, lines: [] });
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details.issues.length).toBeGreaterThan(0);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should answer 400 for invalid JSON", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    const res = await callPost("{not json");
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Invalid JSON body");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should answer 403 for actor_read_only", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockCreate.mockResolvedValue({ kind: "actor_read_only" });

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(403);
    expect((await res.json()).error.type).toBe("authorization_error");
  });

  it("should answer 404 for seller_not_authorised before the library decides (A4)", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockCreate.mockResolvedValue({ kind: "seller_not_authorised" });

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("RFQ not found");
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("should answer 409 for self_quote", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockCreate.mockResolvedValue({ kind: "self_quote" });

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(409);
    expect((await res.json()).error.type).toBe("validation_error");
  });

  it("should answer 400 for market_not_found and market_mismatch", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    for (const kind of ["market_not_found", "market_mismatch"] as const) {
      mockCreate.mockResolvedValue({ kind, marketId: "AU", rfqCountry: "AU" });
      const res = await callPost(CREATE_BODY);
      expect(res.status).toBe(400);
      expect((await res.json()).error.type).toBe("validation_error");
    }
  });

  it("should reject importerOfRecord != marketId with the shipped A6 refine", async () => {
    mockAuth.mockResolvedValue(authSuccess());

    const res = await callPost({ ...CREATE_BODY, importerOfRecord: "NZ" });
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error.details.issues[0].path).toBe("importerOfRecord");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should answer 401 when authentication fails", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(401);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should answer 503 without a DB binding", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
  });

  it("should pass the parsed body and the actor's org to the credit helper, then create from its input", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockCreate.mockResolvedValue(CREATED);

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(201);

    expect(mocks.withEngineeringCredit).toHaveBeenCalledTimes(1);
    expect(mocks.withEngineeringCredit).toHaveBeenCalledWith(mockDb, CREATE_BODY, "org_kereru");
    expect(mockCreate).toHaveBeenCalledWith(mockDb, CREATE_BODY, ACTOR, "u_seller");
  });

  it("should answer 409 X-7 for a credit currency mismatch and not create the quote", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mocks.withEngineeringCredit.mockResolvedValue({
      ok: false,
      reason: "credit_currency_mismatch",
      expectedCurrency: "AUD",
    });

    const res = await callPost({ ...CREATE_BODY, marketId: "NZ" });
    expect(res.status).toBe(409);

    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(CHARGE_ERRORS.creditCurrency("AUD"));
    expect(body.error.details.code).toBe("credit_currency_mismatch");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should answer 400 with the line-limit message and not create the quote", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mocks.withEngineeringCredit.mockResolvedValue({ ok: false, reason: "credit_line_limit" });

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(CREDIT_LINE_LIMIT_MESSAGE);
    expect(body.error.details.code).toBe("credit_line_limit");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should answer 400 X-5 for a duplicate credit line and not create the quote", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mocks.withEngineeringCredit.mockResolvedValue({ ok: false, reason: "credit_duplicate" });

    const res = await callPost(CREATE_BODY);
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(CHARGE_ERRORS.body);
    expect(body.error.details.code).toBe("credit_duplicate");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should answer 503 and 401 before any credit read", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];
    const unavailable = await callPost(CREATE_BODY);
    expect(unavailable.status).toBe(503);

    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] = { env: { DB: mockDb } };
    mockAuth.mockResolvedValue(authFailure(401));
    const unauthorised = await callPost(CREATE_BODY);
    expect(unauthorised.status).toBe(401);

    expect(mocks.withEngineeringCredit).not.toHaveBeenCalled();
  });
});
