import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";

const mockAuthenticateManufacturerRequest = vi.fn();
const mockAuthenticateRequest = vi.fn();

vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: (...args: unknown[]) => mockAuthenticateManufacturerRequest(...args),
}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}));

import {
  actorVendor,
  hasManufacturerCookie,
  manufacturerVendor,
  resolveStatementVendor,
} from "@/lib/statements/vendor-auth";

const MANUFACTURER_COOKIE = "ebatt_mfr_session=stub";

/** The resolver reads one row: manufacturers.org_id by id. */
function dbStub(orgId: string | null): D1Database {
  return {
    prepare: () => ({
      bind: () => ({
        first: async () => (orgId === null ? { org_id: null } : { org_id: orgId }),
      }),
    }),
  } as unknown as D1Database;
}

function request(cookie?: string): NextRequest {
  return new NextRequest("http://localhost/api/v1/vendor/statements", {
    headers: cookie ? { cookie } : {},
  });
}

function manufacturerSession(role: string): unknown {
  return {
    success: true,
    context: {
      manufacturerId: 7,
      manufacturerUserId: "mu-7",
      email: "vendor@example.com",
      role,
      sessionId: "mfr-session",
    },
  };
}

function mainAppSession(options: {
  userId?: string;
  orgId?: string | null;
  membershipRole?: string | null;
}): unknown {
  return {
    success: true,
    context: {
      userId: options.userId ?? "user-1",
      actor: {
        org: options.orgId === null ? null : { id: options.orgId ?? "org_y" },
        membershipRole: options.membershipRole ?? "member",
      },
    },
    tenant: { id: "default" },
  };
}

beforeEach(() => {
  mockAuthenticateManufacturerRequest.mockReset();
  mockAuthenticateRequest.mockReset();
});

describe("vendor builders", () => {
  it("keys a manufacturer with an organisation by the organisation", () => {
    expect(manufacturerVendor(7, "org_m_7")).toEqual({
      kind: "org",
      ref: "org_m_7",
      orgId: "org_m_7",
    });
  });

  it("keys a manufacturer without an organisation by its id", () => {
    expect(manufacturerVendor(7, null)).toEqual({
      kind: "manufacturer",
      ref: "7",
      orgId: null,
    });
  });

  it("keys a main-app seller by its acting organisation", () => {
    expect(actorVendor("org_x")).toEqual({ kind: "org", ref: "org_x", orgId: "org_x" });
  });
});

describe("hasManufacturerCookie", () => {
  it("is true when the portal cookie is present and false otherwise", () => {
    expect(hasManufacturerCookie(request(MANUFACTURER_COOKIE))).toBe(true);
    expect(hasManufacturerCookie(request())).toBe(false);
  });
});

describe("resolveStatementVendor", () => {
  it("resolves a manufacturer principal with its organisation identity", async () => {
    mockAuthenticateManufacturerRequest.mockResolvedValue(manufacturerSession("admin"));

    const result = await resolveStatementVendor(request(MANUFACTURER_COOKIE), {
      DB: dbStub("org_m_7"),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.principal.vendor).toEqual({ kind: "org", ref: "org_m_7", orgId: "org_m_7" });
    expect(result.principal.canDecide).toBe(true);
    expect(result.principal.actorRef).toBe("mfr:mu-7");
    expect(mockAuthenticateRequest).not.toHaveBeenCalled();
  });

  it("marks a manufacturer viewer read-only", async () => {
    mockAuthenticateManufacturerRequest.mockResolvedValue(manufacturerSession("viewer"));

    const result = await resolveStatementVendor(request(MANUFACTURER_COOKIE), {
      DB: dbStub("org_m_7"),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.principal.canDecide).toBe(false);
  });

  it("falls through a stale portal cookie to the main-app session", async () => {
    mockAuthenticateManufacturerRequest.mockResolvedValue({
      success: false,
      error: "Invalid or expired manufacturer session.",
      status: 401,
    });
    mockAuthenticateRequest.mockResolvedValue(mainAppSession({ userId: "user-9", orgId: "org_y" }));

    const result = await resolveStatementVendor(request(MANUFACTURER_COOKIE), {
      DB: dbStub(null),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.principal.vendor.ref).toBe("org_y");
    expect(result.principal.canDecide).toBe(true);
    expect(result.principal.actorRef).toBe("user-9");
    expect(mockAuthenticateRequest).toHaveBeenCalledTimes(1);
  });

  it("marks a main-app role outside QUOTE_WRITE_ROLES read-only", async () => {
    mockAuthenticateRequest.mockResolvedValue(
      mainAppSession({ orgId: "org_y", membershipRole: "viewer" }),
    );

    const result = await resolveStatementVendor(request(), { DB: dbStub(null) });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.principal.canDecide).toBe(false);
  });

  it("returns 404 when the caller has no acting organisation", async () => {
    mockAuthenticateRequest.mockResolvedValue(
      mainAppSession({ orgId: null, membershipRole: null }),
    );

    const result = await resolveStatementVendor(request(), { DB: dbStub(null) });

    expect(result).toEqual({ ok: false, status: 404, error: "Not found" });
  });

  it("returns 401 when no session authenticates", async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: false,
      error: "Authentication required.",
      status: 401,
    });

    const result = await resolveStatementVendor(request(), { DB: dbStub(null) });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(401);
  });
});
