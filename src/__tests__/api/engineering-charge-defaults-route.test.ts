/**
 * EBATT-901 Sprint 4: GET/PUT /api/v1/engineering-charges/defaults (SPEC §4.8, plan C.3/C.4,
 * cases 1–10). `authenticateRequest`, `resolveVendorSite`, `readChargeDefaults` and
 * `saveChargeDefaults` are mocked; the real envelope, `CHARGE_ERRORS`, the types' constants,
 * `PRICE_CURRENCIES` and the Zod bodies run, so the route wiring is what is under test. Cases 5 and
 * 9 pin that ownership is resolved before the writer-role check (a foreign admin is 404, not 403).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveVendorSite: vi.fn(),
  readChargeDefaults: vi.fn(),
  saveChargeDefaults: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth-middleware")>()),
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/engineering-charge/defaults", () => ({
  resolveVendorSite: mocks.resolveVendorSite,
  readChargeDefaults: mocks.readChargeDefaults,
  saveChargeDefaults: mocks.saveChargeDefaults,
}));

import { GET, PUT } from "@/app/api/v1/engineering-charges/defaults/route";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const TENANT_ID = "ra-ec-on";
const VENDOR_ORG = "org_ra_ec902";
const VENDOR_USER = "ra902-user-vendor-admin";

const SITE = { id: "ra-site", displayName: "RA Site" };
const SAVED = {
  siteId: "ra-site",
  amountMinor: 432100,
  currency: "AUD",
  vendorTerms: "RA terms",
  updatedAt: "2026-12-05T00:00:00.000Z",
};

function authSuccess(role: string | null = "admin"): Record<string, unknown> {
  return {
    success: true,
    tenant: { id: TENANT_ID },
    context: {
      authMethod: "session",
      userId: VENDOR_USER,
      email: "vendor@e2e.invalid",
      tenantId: TENANT_ID,
      role: "user",
      actor: {
        org: { id: VENDOR_ORG },
        membershipRole: role,
        projectAccess: "all",
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff: false,
      },
    },
  };
}

function getRequest(query = ""): NextRequest {
  return new NextRequest(
    `https://${TENANT_ID}.test/api/v1/engineering-charges/defaults${query}`,
    { method: "GET" },
  );
}

function putRequest(body: unknown, raw = false): NextRequest {
  return new NextRequest(`https://${TENANT_ID}.test/api/v1/engineering-charges/defaults`, {
    method: "PUT",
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
  mocks.resolveVendorSite.mockResolvedValue(SITE);
  mocks.readChargeDefaults.mockResolvedValue(SAVED);
  mocks.saveChargeDefaults.mockResolvedValue({ ok: true, defaults: SAVED });
});

afterEach(() => {
  delete (globalThis as unknown as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("GET /api/v1/engineering-charges/defaults", () => {
  it("should answer 401 authentication_error when unauthenticated and call no defaults function (case 1)", async () => {
    mocks.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });

    const response = await GET(getRequest("?siteId=ra-site"));

    expect(response.status).toBe(401);
    expect((await json(response)).error?.type).toBe("authentication_error");
    expect(mocks.resolveVendorSite).not.toHaveBeenCalled();
    expect(mocks.readChargeDefaults).not.toHaveBeenCalled();
  });

  it("should resolve the requested site and return it with the defaults as an owner (case 2)", async () => {
    const response = await GET(getRequest("?siteId=ra-site"));

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ site: SITE, defaults: SAVED });
    expect(mocks.resolveVendorSite).toHaveBeenCalledWith({}, VENDOR_ORG, "ra-site");
    expect(mocks.readChargeDefaults).toHaveBeenCalledWith({}, SITE.id, VENDOR_ORG);
  });

  it("should pass undefined when siteId is absent and answer 200 (case 3)", async () => {
    const response = await GET(getRequest());

    expect(response.status).toBe(200);
    expect(mocks.resolveVendorSite).toHaveBeenCalledWith({}, VENDOR_ORG, undefined);
    expect(mocks.readChargeDefaults).toHaveBeenCalledWith({}, SITE.id, VENDOR_ORG);
  });

  it("should answer 400 Invalid request body for a blank siteId and call no defaults function (case 4)", async () => {
    const response = await GET(getRequest("?siteId="));

    expect(response.status).toBe(400);
    expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    expect(mocks.resolveVendorSite).not.toHaveBeenCalled();
    expect(mocks.readChargeDefaults).not.toHaveBeenCalled();
  });

  it("should answer 404 for a site the org does not own even as admin, and 403 for a member or viewer (case 5)", async () => {
    mocks.resolveVendorSite.mockResolvedValueOnce(null);
    const foreign = await GET(getRequest("?siteId=ra-site"));
    expect(foreign.status).toBe(404);
    expect((await json(foreign)).error?.message).toBe(CHARGE_ERRORS.notFound);

    for (const role of ["member", "viewer"]) {
      mocks.authenticateRequest.mockResolvedValueOnce(authSuccess(role));
      const refused = await GET(getRequest("?siteId=ra-site"));
      const body = await json(refused);
      expect(refused.status).toBe(403);
      expect(body.error?.type).toBe("authorization_error");
      expect(body.error?.message).toBe(CHARGE_ERRORS.role);
    }
    expect(mocks.readChargeDefaults).not.toHaveBeenCalled();
  });
});

describe("PUT /api/v1/engineering-charges/defaults", () => {
  it("should write the trimmed default and return it as an owner (case 6)", async () => {
    const response = await PUT(putRequest({
      siteId: "ra-site", amountMinor: 432100, currency: "AUD", terms: "  RA terms  ",
    }));

    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.result).toEqual({ defaults: SAVED });
    expect(mocks.saveChargeDefaults).toHaveBeenCalledWith({}, {
      siteId: SITE.id,
      vendorOrgId: VENDOR_ORG,
      amountMinor: 432100,
      currency: "AUD",
      vendorTerms: "RA terms",
      updatedBy: VENDOR_USER,
    });
  });

  it("should clear the default when amount and currency are omitted (case 7)", async () => {
    const response = await PUT(putRequest({ siteId: "ra-site" }));

    expect(response.status).toBe(200);
    expect(mocks.saveChargeDefaults).toHaveBeenCalledWith({}, {
      siteId: SITE.id,
      vendorOrgId: VENDOR_ORG,
      amountMinor: null,
      currency: null,
      vendorTerms: null,
      updatedBy: VENDOR_USER,
    });
  });

  it("should answer 400 for a half-set pair, out-of-range amount, bad currency or unknown key and save nothing (case 8)", async () => {
    const bodies: unknown[] = [
      { siteId: "ra-site", amountMinor: 432100 },
      { siteId: "ra-site", currency: "AUD" },
      { siteId: "ra-site", amountMinor: 0, currency: "AUD" },
      { siteId: "ra-site", amountMinor: -1, currency: "AUD" },
      { siteId: "ra-site", amountMinor: 100000001, currency: "AUD" },
      { siteId: "ra-site", amountMinor: 432100, currency: "XYZ" },
      { siteId: "ra-site", amountMinor: 432100, currency: "AUD", extra: true },
    ];
    for (const body of bodies) {
      const response = await PUT(putRequest(body));
      expect(response.status).toBe(400);
      expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.body);
    }
    const malformed = await PUT(putRequest("{not json", true));
    expect(malformed.status).toBe(400);
    expect((await json(malformed)).error?.message).toBe(CHARGE_ERRORS.body);
    expect(mocks.saveChargeDefaults).not.toHaveBeenCalled();
  });

  it("should answer 404 for an unowned site and 403 for a member without saving (case 9)", async () => {
    mocks.resolveVendorSite.mockResolvedValueOnce(null);
    const foreign = await PUT(putRequest({ siteId: "ra-site", amountMinor: 432100, currency: "AUD" }));
    expect(foreign.status).toBe(404);
    expect((await json(foreign)).error?.message).toBe(CHARGE_ERRORS.notFound);

    mocks.authenticateRequest.mockResolvedValueOnce(authSuccess("member"));
    const refused = await PUT(putRequest({ siteId: "ra-site", amountMinor: 432100, currency: "AUD" }));
    expect(refused.status).toBe(403);
    expect((await json(refused)).error?.message).toBe(CHARGE_ERRORS.role);
    expect(mocks.saveChargeDefaults).not.toHaveBeenCalled();
  });

  it("should answer 404 when the library refuses the write (case 10)", async () => {
    mocks.saveChargeDefaults.mockResolvedValue({ ok: false, reason: "not_found" });

    const response = await PUT(putRequest({ siteId: "ra-site", amountMinor: 432100, currency: "AUD" }));

    expect(response.status).toBe(404);
    expect((await json(response)).error?.message).toBe(CHARGE_ERRORS.notFound);
  });
});
