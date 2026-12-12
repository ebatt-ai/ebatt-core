/**
 * EBATT-894 Sprint 5: the engineering-charge routes (SPEC §4.5 and sprint-5 cases 1–9).
 *
 * `authenticateRequest`, `getQuoteRequestById`, the D1 store and `loadChargeAvailability` are
 * mocked; everything else (the envelope, `projectScope`, `CHARGE_ERRORS`, zod,
 * `QUOTE_WRITE_ROLES`) runs real, so the route wiring is what is under test. The auth mock spreads
 * the real module so the routes' real `requestTenant` guard still runs (case T20/T21).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  getQuoteRequestById: vi.fn(),
  loadChargeAvailability: vi.fn(),
  insertChargeRequest: vi.fn(),
  readBuyerCharge: vi.fn(),
  readVendorCharge: vi.fn(),
  readChargeById: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth-middleware")>()),
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/quotes/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quotes/queries")>()),
  getQuoteRequestById: mocks.getQuoteRequestById,
}));
vi.mock("@/lib/engineering-charge/availability", () => ({
  loadChargeAvailability: mocks.loadChargeAvailability,
}));
vi.mock("@/lib/engineering-charge/store", () => ({
  insertChargeRequest: mocks.insertChargeRequest,
  readBuyerCharge: mocks.readBuyerCharge,
  readVendorCharge: mocks.readVendorCharge,
  readChargeById: mocks.readChargeById,
}));

import { GET, POST } from "@/app/api/v1/engineering-charges/route";
import { GET as GET_BY_ID } from "@/app/api/v1/engineering-charges/[id]/route";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const TENANT_ID = "ra-ec-on";
const BUYER_ORG = "org_u_buyer";
const VENDOR_ORG = "org_ra_ec894";
const BUYER_USER = "ra894-buyer";
const RFQ_ID = "ra894-rfq-1";
const CHARGE_ID = "ec_ra894_1";

const RFQ = { id: RFQ_ID, orgId: BUYER_ORG, siteId: TENANT_ID, status: "submitted" };
const AVAILABLE = { available: true, vendorOrgId: VENDOR_ORG };
const UNAVAILABLE = { available: false, reason: "no_c5" };
const BUYER_READ = { viewer: "buyer", charge: null, history: [] };
const CHARGE = { id: CHARGE_ID, rfqId: RFQ_ID, status: "requested" };
const VENDOR_READ = { viewer: "vendor", charge: CHARGE, history: [] };

function authSuccess(role: string | null = "owner", orgId = BUYER_ORG): Record<string, unknown> {
  return {
    success: true,
    tenant: { id: TENANT_ID, displayName: "RA EC 903" },
    context: {
      authMethod: "session",
      userId: BUYER_USER,
      email: "buyer@e2e.invalid",
      tenantId: TENANT_ID,
      role: "user",
      actor: {
        org: { id: orgId },
        membershipRole: role,
        projectAccess: "all",
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff: false,
      },
    },
  };
}

function request(path = "", qs = ""): NextRequest {
  return new NextRequest(`https://${TENANT_ID}.test/api/v1/engineering-charges${path}${qs}`);
}

function postRequest(body: unknown, raw = false): NextRequest {
  return new NextRequest(`https://${TENANT_ID}.test/api/v1/engineering-charges`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ? String(body) : JSON.stringify(body),
  });
}

interface Body {
  success: boolean;
  result?: Record<string, unknown>;
  error?: { type: string; message: string; details?: Record<string, unknown> };
}

async function json(response: Response): Promise<Body> {
  return (await response.json()) as Body;
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT] = { env: { DB: {} } };
  mocks.authenticateRequest.mockResolvedValue(authSuccess());
  mocks.loadChargeAvailability.mockResolvedValue(AVAILABLE);
  mocks.readBuyerCharge.mockResolvedValue(BUYER_READ);
  mocks.insertChargeRequest.mockResolvedValue({ ok: true, charge: CHARGE });
});

afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("GET /api/v1/engineering-charges", () => {
  it("should answer 400 Invalid request body when rfqId is missing", async () => {
    const response = await GET(request());

    expect(response.status).toBe(400);
    expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    expect(mocks.getQuoteRequestById).not.toHaveBeenCalled();
  });

  it("should answer 401 when the request is unauthenticated", async () => {
    mocks.authenticateRequest.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });

    const response = await GET(request("", `?rfqId=${RFQ_ID}`));

    const body = await json(response);
    expect(response.status).toBe(401);
    expect(body.error?.type).toBe("authentication_error");
    expect(body.error?.message).toBe("Authentication required");
  });

  it("should return the buyer view with availability true and no charge", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(RFQ);

    const response = await GET(request("", `?rfqId=${RFQ_ID}`));

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ ...BUYER_READ, available: true, vendorDisplayName: "RA EC 903" });
    expect(mocks.readBuyerCharge).toHaveBeenCalledWith({}, RFQ_ID, BUYER_ORG);
  });

  it("should return availability false but keep the existing charge (switch-off hides creation, not history)", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(RFQ);
    mocks.loadChargeAvailability.mockResolvedValue(UNAVAILABLE);
    mocks.readBuyerCharge.mockResolvedValue({ viewer: "buyer", charge: CHARGE, history: [] });

    const response = await GET(request("", `?rfqId=${RFQ_ID}`));

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.result?.available).toBe(false);
    expect(body.result?.charge).toEqual(CHARGE);
    expect(mocks.readBuyerCharge).toHaveBeenCalledTimes(1);
  });

  it("should answer 404 when the RFQ is not visible and the caller is not a vendor party", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(null);
    mocks.readVendorCharge.mockResolvedValue(null);

    const response = await GET(request("", `?rfqId=${RFQ_ID}`));

    const body = await json(response);
    expect(response.status).toBe(404);
    expect(body.success).toBe(false);
    expect(body.error?.message).toBe(CHARGE_ERRORS.notFound);
    expect(mocks.readBuyerCharge).not.toHaveBeenCalled();
  });

  it("should return the vendor view with available null when readVendorCharge finds the caller", async () => {
    mocks.authenticateRequest.mockResolvedValue(authSuccess("admin", VENDOR_ORG));
    mocks.getQuoteRequestById.mockResolvedValue(null);
    mocks.readVendorCharge.mockResolvedValue(VENDOR_READ);

    const response = await GET(request("", `?rfqId=${RFQ_ID}`));

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.result).toEqual({ ...VENDOR_READ, available: null });
    expect(mocks.readVendorCharge).toHaveBeenCalledWith({}, RFQ_ID, VENDOR_ORG);
  });
});

describe("POST /api/v1/engineering-charges", () => {
  it("should create a request at 201 with the trimmed note and the derived columns", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(RFQ);

    const response = await POST(postRequest({ rfqId: RFQ_ID, note: "  RA-NR1-NOTE  " }));

    const body = await json(response);
    expect(response.status).toBe(201);
    expect(body.result).toEqual({ charge: CHARGE });
    expect(mocks.insertChargeRequest).toHaveBeenCalledTimes(1);
    expect(mocks.insertChargeRequest).toHaveBeenCalledWith({}, {
      rfqId: RFQ_ID,
      siteId: TENANT_ID,
      vendorOrgId: VENDOR_ORG,
      buyerOrgId: BUYER_ORG,
      buyerUserId: BUYER_USER,
      note: "RA-NR1-NOTE",
    });
  });

  it("should send null for an empty or whitespace-only note", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(RFQ);

    await POST(postRequest({ rfqId: RFQ_ID, note: "   " }));

    expect(mocks.insertChargeRequest).toHaveBeenCalledWith({}, expect.objectContaining({ note: null }));
  });

  it("should answer 404 and insert nothing when availability is false", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(RFQ);
    mocks.loadChargeAvailability.mockResolvedValue(UNAVAILABLE);

    const response = await POST(postRequest({ rfqId: RFQ_ID }));

    expect(response.status).toBe(404);
    expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.notFound);
    expect(mocks.insertChargeRequest).not.toHaveBeenCalled();
  });

  it("should answer 404 and insert nothing when the RFQ is invisible", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(null);

    const response = await POST(postRequest({ rfqId: RFQ_ID }));

    expect(response.status).toBe(404);
    expect(mocks.insertChargeRequest).not.toHaveBeenCalled();
  });

  it("should answer 403 for a viewer role and insert nothing", async () => {
    mocks.authenticateRequest.mockResolvedValue(authSuccess("viewer"));
    mocks.getQuoteRequestById.mockResolvedValue(RFQ);

    const response = await POST(postRequest({ rfqId: RFQ_ID }));

    const body = await json(response);
    expect(response.status).toBe(403);
    expect(body.error?.type).toBe("authorization_error");
    expect(body.error?.message).toBe(CHARGE_ERRORS.role);
    expect(mocks.insertChargeRequest).not.toHaveBeenCalled();
  });

  it("should answer 400 for an unknown key, an over-long note or a non-JSON body", async () => {
    const unknownKey = await POST(postRequest({ rfqId: RFQ_ID, extra: true }));
    const longNote = await POST(postRequest({ rfqId: RFQ_ID, note: "x".repeat(1001) }));
    const malformed = await POST(postRequest("{not json", true));

    for (const response of [unknownKey, longNote, malformed]) {
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    expect(mocks.insertChargeRequest).not.toHaveBeenCalled();
  });

  it("should answer 409 open_charge_exists when the store refuses a second open request", async () => {
    mocks.getQuoteRequestById.mockResolvedValue(RFQ);
    mocks.insertChargeRequest.mockResolvedValue({ ok: false, error: "open_charge_exists" });

    const response = await POST(postRequest({ rfqId: RFQ_ID }));

    const body = await json(response);
    expect(response.status).toBe(409);
    expect(body.error?.message).toBe(CHARGE_ERRORS.state);
    expect(body.error?.details?.code).toBe("open_charge_exists");
  });
});

describe("GET /api/v1/engineering-charges/{id}", () => {
  function byId(id: string): Promise<Response> {
    return GET_BY_ID(request(`/${id}`), { params: Promise.resolve({ id }) });
  }

  it("should return a vendor read for either party without an RFQ visibility check", async () => {
    mocks.readChargeById.mockResolvedValue({ row: { rfq_id: RFQ_ID }, read: VENDOR_READ });

    const response = await byId(CHARGE_ID);

    expect(response.status).toBe(200);
    expect((await json(response)).result).toEqual(VENDOR_READ);
    expect(mocks.getQuoteRequestById).not.toHaveBeenCalled();
  });

  it("should answer 404 for a buyer read whose RFQ is not visible", async () => {
    mocks.readChargeById.mockResolvedValue({ row: { rfq_id: RFQ_ID }, read: BUYER_READ });
    mocks.getQuoteRequestById.mockResolvedValue(null);

    const response = await byId(CHARGE_ID);

    expect(response.status).toBe(404);
    expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.notFound);
  });

  it("should answer 404 when readChargeById finds nothing", async () => {
    mocks.readChargeById.mockResolvedValue(null);

    const response = await byId(CHARGE_ID);

    expect(response.status).toBe(404);
    expect(mocks.getQuoteRequestById).not.toHaveBeenCalled();
  });

  it("should answer 404 for an id longer than 128 characters without calling the store", async () => {
    const response = await byId("x".repeat(129));

    expect(response.status).toBe(404);
    expect(mocks.readChargeById).not.toHaveBeenCalled();
  });
});
