/**
 * EBATT-669 Sprint 2: GET /api/v1/orgs.
 *
 * `authenticateRequest` and `loadActorFacts` are mocked; the real route, `requestTenant`, envelope
 * helpers and `__cloudflare-context__` env read run. Proves the list order, that exactly one row
 * carries `acting: true` on the ActorContext's org, the empty list, the session id passed to the
 * facts read on both auth paths, and the 500 on a throwing read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
const mockLoadActorFacts = vi.fn();

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth-middleware")>();
  return { ...actual, authenticateRequest: (...args: unknown[]) => mockAuth(...args) };
});
vi.mock("@/lib/orgs/queries", () => ({
  loadActorFacts: (...args: unknown[]) => mockLoadActorFacts(...args),
}));

import { GET } from "@/app/api/v1/orgs/route";

const CTX = Symbol.for("__cloudflare-context__");
const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };

const PERSONAL = { id: "org_ra669_vm_personal", slug: "ra669-vm", kind: "personal", name: "Personal workspace" };
const VENDOR = { id: "org_ra669_vendor", slug: "ra669-vendor", kind: "business", name: "RA 669 Vendor" };

const member = (org: typeof PERSONAL, role: "owner" | "member") => ({
  org, role, projectAccess: "own" as const, canSeeCost: false, capabilities: [],
});

function auth(overrides: Record<string, unknown> = {}, actorOrg: typeof PERSONAL | null = PERSONAL) {
  return {
    success: true,
    tenant: TENANT,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "u@example.test",
      tenantId: "ebatt",
      sessionId: "sess-1",
      actor: { org: actorOrg, membershipRole: null, projectAccess: null, canSeeCost: false, capabilities: [], isOperatorStaff: false },
      ...overrides,
    },
  };
}

const request = (): NextRequest => new NextRequest("https://ebatt.ai/api/v1/orgs");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: {} } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  vi.restoreAllMocks();
});

describe("GET /api/v1/orgs (EBATT-669 Sprint 2)", () => {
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
    expect(mockLoadActorFacts).not.toHaveBeenCalled();
  });

  it("lists every membership in facts order with exactly one acting row", async () => {
    mockAuth.mockResolvedValue(auth({}, VENDOR));
    mockLoadActorFacts.mockResolvedValue({
      memberships: [member(PERSONAL, "owner"), member(VENDOR, "member")],
      siteOwnerOrgId: "org_ebatt",
      actingOrgId: "org_ra669_vendor",
    });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.metadata.standard).toBe("EBATT-669");
    expect(body.result.orgs).toEqual([
      { org: PERSONAL, role: "owner", acting: false },
      { org: VENDOR, role: "member", acting: true },
    ]);
    expect(mockLoadActorFacts).toHaveBeenCalledWith({}, "user-1", "ebatt", "sess-1");
  });

  it("answers an empty list when the caller holds no membership", async () => {
    mockAuth.mockResolvedValue(auth({}, null));
    mockLoadActorFacts.mockResolvedValue({ memberships: [], siteOwnerOrgId: "org_ebatt", actingOrgId: null });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result).toEqual({ orgs: [] });
  });

  it("passes no session id on the API-key path", async () => {
    mockAuth.mockResolvedValue(auth({ authMethod: "api_key", sessionId: undefined }));
    mockLoadActorFacts.mockResolvedValue({ memberships: [], siteOwnerOrgId: null });

    const res = await GET(request());

    expect(res.status).toBe(200);
    expect(mockLoadActorFacts).toHaveBeenCalledWith({}, "user-1", "ebatt", undefined);
  });

  it("answers 500 and logs orgs_list_error when the facts read throws", async () => {
    mockAuth.mockResolvedValue(auth());
    mockLoadActorFacts.mockRejectedValue(new Error("no such column: acting_org_id"));

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.type).toBe("internal_error");
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      '"event":"orgs_list_error"',
    );
  });
});
