/**
 * EBATT-669 Sprint 5: DELETE /api/v1/orgs/current/invitations/{id}.
 *
 * `authenticateRequest` and `@/lib/orgs/invitations` are mocked; the real route, `orgAdminDenial`,
 * the envelope helpers and the `__cloudflare-context__` env read run. Proves: 503/401; 403 for a
 * member before any write; `not_found` → 404; `forbidden` → 403 (the A2 demotion case);
 * `ok` → 200 `{ revoked: true }`; the library receives the actor's org id and user id and the
 * path id (never a body value); and the 500 on a throwing write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ActorContext } from "@/lib/orgs/actor-context";

const mockAuth = vi.fn();
const mockRevokeInvitation = vi.fn();

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth-middleware")>();
  return { ...actual, authenticateRequest: (...args: unknown[]) => mockAuth(...args) };
});
vi.mock("@/lib/orgs/invitations", () => ({
  revokeInvitation: (...args: unknown[]) => mockRevokeInvitation(...args),
}));

import { DELETE } from "@/app/api/v1/orgs/current/invitations/[id]/route";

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

const PARAMS = { params: Promise.resolve({ id: "inv_1" }) };
const request = (): NextRequest =>
  new NextRequest("https://kereru.example/api/v1/orgs/current/invitations/inv_1", { method: "DELETE" });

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
  mockRevokeInvitation.mockResolvedValue("ok");
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  vi.restoreAllMocks();
});

describe("DELETE /api/v1/orgs/current/invitations/{id} (EBATT-669 Sprint 5)", () => {
  it("answers 503 when the Cloudflare env carries no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };

    const res = await DELETE(request(), PARAMS);

    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("answers 401 when the request is unauthenticated", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required.", status: 401 });

    const res = await DELETE(request(), PARAMS);

    expect(res.status).toBe(401);
    expect(mockRevokeInvitation).not.toHaveBeenCalled();
  });

  it("answers 403 for a business-org member and for a personal-org owner before any write", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "member")));
    const member = await DELETE(request(), PARAMS);

    mockAuth.mockResolvedValue(auth(actorFor(PERSONAL, "owner")));
    const personal = await DELETE(request(), PARAMS);

    expect(member.status).toBe(403);
    expect(personal.status).toBe(403);
    expect(mockRevokeInvitation).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown or already-revoked invitation", async () => {
    mockRevokeInvitation.mockResolvedValue("not_found");

    const res = await DELETE(request(), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.message).toBe("No pending invitation with that id.");
  });

  it("answers 403 when the actor lost the role before the write (A2)", async () => {
    mockRevokeInvitation.mockResolvedValue("forbidden");

    const res = await DELETE(request(), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Your role in Kereru Power no longer allows this change.");
  });

  it("answers 200 { revoked: true } and passes the actor's ids and the path id", async () => {
    const res = await DELETE(request(), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result).toEqual({ revoked: true });
    expect(mockRevokeInvitation).toHaveBeenCalledWith({}, "org_kereru", "inv_1", "user-1");
  });

  it("answers 500 and logs orgs_invite_revoke_error when the write throws", async () => {
    mockRevokeInvitation.mockRejectedValue(new Error("no such table: org_invitations"));

    const res = await DELETE(request(), PARAMS);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.message).toBe("Unable to revoke the invitation");
    expect(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      '"event":"orgs_invite_revoke_error"',
    );
  });
});
