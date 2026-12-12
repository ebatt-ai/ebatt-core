/**
 * EBATT-669 Sprint 5: PATCH/DELETE /api/v1/orgs/current/members/{userId}.
 *
 * `authenticateRequest` and `@/lib/orgs/members` are mocked; the real route, `orgAdminDenial`,
 * `memberChangeDenial`, `VENDOR_JOIN_DENIAL`, the envelope helpers and the
 * `__cloudflare-context__` env read run. Proves: 503/401; 403 for a member and a personal-org
 * owner before any read; 403 when an admin changes an owner or grants owner, and the write is not
 * called; 400 for an empty, extra-key or bad-enum body; 404 for an unknown member and for a
 * member removed concurrently before the re-read; the `last_owner`/`forbidden`/`vendor_join`
 * mappings; 200 with the re-read member on PATCH and `{ removed: true }` on DELETE; the actor's
 * org id and user id (never a body value) reaching the library; and the 500 on a throwing write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { VENDOR_JOIN_DENIAL } from "@/lib/orgs/admin-guard";

const mockAuth = vi.fn();
const mockGetMember = vi.fn();
const mockChangeMember = vi.fn();
const mockRemoveMember = vi.fn();

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth-middleware")>();
  return { ...actual, authenticateRequest: (...args: unknown[]) => mockAuth(...args) };
});
vi.mock("@/lib/orgs/members", () => ({
  getMember: (...args: unknown[]) => mockGetMember(...args),
  changeMember: (...args: unknown[]) => mockChangeMember(...args),
  removeMember: (...args: unknown[]) => mockRemoveMember(...args),
}));

import { DELETE, PATCH } from "@/app/api/v1/orgs/current/members/[userId]/route";

const CTX = Symbol.for("__cloudflare-context__");
const TENANT = { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" };
const KERERU_ORG = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };
const PERSONAL = { id: "org_u_1", slug: "u-1", kind: "personal" as const, name: "Personal workspace" };

const actorFor = (
  org: typeof KERERU_ORG | typeof PERSONAL | null,
  membershipRole: "owner" | "admin" | "member" | "viewer" | null,
): ActorContext => ({
  org, membershipRole, projectAccess: "own", canSeeCost: false, capabilities: [], isOperatorStaff: false,
});

const TARGET = {
  userId: "u-target", email: "target@example.test", firstName: "Tara", lastName: null,
  role: "member" as const, projectAccess: "own" as const, source: "operator" as const,
  joinedAt: "2026-01-02 00:00:00",
};
const OWNER_TARGET = { ...TARGET, userId: "u-owner", role: "owner" as const, projectAccess: "all" as const };
const VENDOR_TARGET = { ...TARGET, userId: "u-vendor", source: "vendor_join" as const };
const UPDATED = { ...TARGET, projectAccess: "team" as const };

const PARAMS = { params: Promise.resolve({ userId: "u-target" }) };

const request = (method: string, body?: unknown): NextRequest =>
  new NextRequest("https://kereru.example/api/v1/orgs/current/members/u-target", {
    method,
    ...(body === undefined ? {} : {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
  });

function auth(actor: ActorContext | undefined) {
  return {
    success: true,
    tenant: TENANT,
    context: {
      authMethod: "session", userId: "user-1", email: "u@example.test",
      tenantId: "kereru", sessionId: "sess-1", actor,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: {} } };
  mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "owner")));
  mockGetMember.mockResolvedValue(TARGET);
  mockChangeMember.mockResolvedValue("ok");
  mockRemoveMember.mockResolvedValue("ok");
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  vi.restoreAllMocks();
});

describe("PATCH /api/v1/orgs/current/members/{userId} (EBATT-669 Sprint 5)", () => {
  it("answers 503 when the Cloudflare env carries no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };

    const res = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);

    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("answers 401 when the request is unauthenticated", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required.", status: 401 });

    const res = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);

    expect(res.status).toBe(401);
    expect(mockGetMember).not.toHaveBeenCalled();
  });

  it("answers 403 for a business-org member and for a personal-org owner before any read", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "member")));
    const member = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);

    mockAuth.mockResolvedValue(auth(actorFor(PERSONAL, "owner")));
    const personal = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);

    expect(member.status).toBe(403);
    expect(personal.status).toBe(403);
    expect(mockGetMember).not.toHaveBeenCalled();
  });

  it("answers 403 and writes nothing when an admin changes an owner", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "admin")));
    mockGetMember.mockResolvedValue(OWNER_TARGET);

    const res = await PATCH(request("PATCH", { role: "member" }), { params: Promise.resolve({ userId: "u-owner" }) });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Only an owner can change or remove an owner.");
    expect(mockChangeMember).not.toHaveBeenCalled();
  });

  it("answers 403 and writes nothing when an admin grants the owner role", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "admin")));

    const res = await PATCH(request("PATCH", { role: "owner" }), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Only an owner can grant the owner role.");
    expect(mockChangeMember).not.toHaveBeenCalled();
  });

  it("answers 400 for an empty body, an extra key and a bad enum value", async () => {
    const empty = await PATCH(request("PATCH", {}), PARAMS);
    const extra = await PATCH(request("PATCH", { projectAccess: "team", orgId: "org_other" }), PARAMS);
    const badEnum = await PATCH(request("PATCH", { role: "wizard" }), PARAMS);

    expect(empty.status).toBe(400);
    expect(extra.status).toBe(400);
    expect(badEnum.status).toBe(400);
    expect((await empty.json()).error.message).toBe("Body must be { role?, projectAccess? } with at least one key.");
    expect(mockChangeMember).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown member", async () => {
    mockGetMember.mockResolvedValue(null);

    const res = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.message).toBe("No such member in Kereru Power.");
    expect(mockChangeMember).not.toHaveBeenCalled();
  });

  it("answers 409 when the write would leave the org without an owner", async () => {
    mockChangeMember.mockResolvedValue("last_owner");

    const res = await PATCH(request("PATCH", { role: "admin" }), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.message).toBe("Kereru Power must keep at least one owner.");
  });

  it("answers 403 when the actor lost the role between authentication and the write (A2)", async () => {
    mockChangeMember.mockResolvedValue("forbidden");

    const res = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Your role in Kereru Power no longer allows this change.");
  });

  it("answers 200 with the re-read member and passes the actor's ids, never a body value", async () => {
    mockGetMember.mockResolvedValueOnce(TARGET).mockResolvedValueOnce(UPDATED);

    const res = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result).toEqual({ member: UPDATED });
    expect(mockChangeMember).toHaveBeenCalledWith({}, "org_kereru", "u-target", "user-1", { projectAccess: "team" });
  });

  it("answers 404 when the member is removed concurrently before the re-read", async () => {
    mockGetMember.mockResolvedValueOnce(TARGET).mockResolvedValueOnce(null);

    const res = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);

    expect(res.status).toBe(404);
  });

  it("answers 500 and logs orgs_member_change_error when the write throws", async () => {
    mockChangeMember.mockRejectedValue(new Error("no such table: memberships"));

    const res = await PATCH(request("PATCH", { projectAccess: "team" }), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.type).toBe("internal_error");
    expect(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      '"event":"orgs_member_change_error"',
    );
  });
});

describe("DELETE /api/v1/orgs/current/members/{userId} (EBATT-669 Sprint 5)", () => {
  it("answers 409 with the vendor-join message and writes nothing for a vendor_join member", async () => {
    mockGetMember.mockResolvedValue(VENDOR_TARGET);

    const res = await DELETE(request("DELETE"), { params: Promise.resolve({ userId: "u-vendor" }) });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(VENDOR_JOIN_DENIAL.message);
    expect(mockRemoveMember).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown member", async () => {
    mockGetMember.mockResolvedValue(null);

    const res = await DELETE(request("DELETE"), PARAMS);

    expect(res.status).toBe(404);
    expect(mockRemoveMember).not.toHaveBeenCalled();
  });

  it("answers 409 for last_owner and for a vendor_join write result", async () => {
    mockRemoveMember.mockResolvedValue("last_owner");
    const lastOwner = await DELETE(request("DELETE"), PARAMS);

    mockRemoveMember.mockResolvedValue("vendor_join");
    const vendor = await DELETE(request("DELETE"), PARAMS);
    const vendorBody = await vendor.json();

    expect(lastOwner.status).toBe(409);
    expect((await lastOwner.json()).error.message).toBe("Kereru Power must keep at least one owner.");
    expect(vendor.status).toBe(409);
    expect(vendorBody.error.type).toBe("validation_error");
    expect(vendorBody.error.message).toBe(VENDOR_JOIN_DENIAL.message);
  });

  it("answers 403 when the guarded delete changes nothing (A2)", async () => {
    mockRemoveMember.mockResolvedValue("forbidden");

    const res = await DELETE(request("DELETE"), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Your role in Kereru Power no longer allows this change.");
  });

  it("answers 200 { removed: true } and passes the actor's ids", async () => {
    const res = await DELETE(request("DELETE"), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result).toEqual({ removed: true });
    expect(mockRemoveMember).toHaveBeenCalledWith({}, "org_kereru", "u-target", "user-1");
  });

  it("answers 500 and logs orgs_member_remove_error when the write throws", async () => {
    mockRemoveMember.mockRejectedValue(new Error("no such table: memberships"));

    const res = await DELETE(request("DELETE"), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.message).toBe("Unable to remove the member");
    expect(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      '"event":"orgs_member_remove_error"',
    );
  });
});
