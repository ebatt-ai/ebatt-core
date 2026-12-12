/**
 * EBATT-669 Sprint 4: GET /api/v1/orgs/current/members.
 *
 * `authenticateRequest`, `@/lib/orgs/members` and `@/lib/orgs/invitations` are mocked; the real
 * route, `orgAdminDenial`, `requestTenant` (not reached), the envelope helpers and the
 * `__cloudflare-context__` env read run. Proves: 503 without DB, 401, 403 for a member, a personal
 * org owner and an operator-org admin (before any read), the owner's 200 body with the actor's org
 * id passed to both reads, and the 500 on a throwing read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ActorContext } from "@/lib/orgs/actor-context";

const mockAuth = vi.fn();
const mockListMembers = vi.fn();
const mockListPendingInvitations = vi.fn();

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth-middleware")>();
  return { ...actual, authenticateRequest: (...args: unknown[]) => mockAuth(...args) };
});
vi.mock("@/lib/orgs/members", () => ({
  listMembers: (...args: unknown[]) => mockListMembers(...args),
}));
vi.mock("@/lib/orgs/invitations", () => ({
  listPendingInvitations: (...args: unknown[]) => mockListPendingInvitations(...args),
}));

import { GET } from "@/app/api/v1/orgs/current/members/route";

const CTX = Symbol.for("__cloudflare-context__");
const TENANT = { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" };

const KERERU_ORG = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };
const PERSONAL = { id: "org_u_1", slug: "u-1", kind: "personal" as const, name: "Personal workspace" };
const OPERATOR = { id: "org_ebatt", slug: "ebatt", kind: "operator" as const, name: "eBatt.ai" };

const actorFor = (
  org: typeof KERERU_ORG | typeof PERSONAL | typeof OPERATOR | null,
  membershipRole: "owner" | "admin" | "member" | "viewer" | null,
): ActorContext => ({
  org, membershipRole, projectAccess: "own", canSeeCost: false, capabilities: [], isOperatorStaff: false,
});

const MEMBERS = [{ userId: "u-1", email: "a@example.test" }];
const INVITATIONS = [{ id: "inv_1", email: "b@example.test" }];

const request = (): NextRequest =>
  new NextRequest("https://kereru.example/api/v1/orgs/current/members");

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
  mockListMembers.mockResolvedValue(MEMBERS);
  mockListPendingInvitations.mockResolvedValue(INVITATIONS);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  vi.restoreAllMocks();
});

describe("GET /api/v1/orgs/current/members (EBATT-669 Sprint 4)", () => {
  it("answers 503 when the Cloudflare env carries no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };

    const res = await GET(request());

    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("answers 401 in the error envelope when the request is unauthenticated", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required.", status: 401 });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.type).toBe("authentication_error");
    expect(mockListMembers).not.toHaveBeenCalled();
  });

  it("answers 403 for a business-org member before any read", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "member")));

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Only an owner or admin of Kereru Power can manage members.");
    expect(mockListMembers).not.toHaveBeenCalled();
    expect(mockListPendingInvitations).not.toHaveBeenCalled();
  });

  it("answers 403 for a personal-org owner", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(PERSONAL, "owner")));

    const res = await GET(request());

    expect(res.status).toBe(403);
    expect(mockListMembers).not.toHaveBeenCalled();
  });

  it("answers 403 for an operator-org admin", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(OPERATOR, "admin")));

    const res = await GET(request());

    expect(res.status).toBe(403);
    expect(mockListMembers).not.toHaveBeenCalled();
  });

  it("answers the owner's 200 body and scopes both reads by the actor's org", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "owner")));

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.metadata.standard).toBe("EBATT-669");
    expect(body.result).toEqual({ org: KERERU_ORG, members: MEMBERS, invitations: INVITATIONS });
    expect(mockListMembers).toHaveBeenCalledWith({}, "org_kereru");
    expect(mockListPendingInvitations).toHaveBeenCalledWith({}, "org_kereru");
  });

  it("answers 500 and logs orgs_members_error when a read throws", async () => {
    mockAuth.mockResolvedValue(auth(actorFor(KERERU_ORG, "admin")));
    mockListMembers.mockRejectedValue(new Error("no such table: memberships"));

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.type).toBe("internal_error");
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      '"event":"orgs_members_error"',
    );
  });
});
