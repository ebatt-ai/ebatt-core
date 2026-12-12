/**
 * EBATT-669 Sprint 2: PUT /api/v1/orgs/current.
 *
 * `authenticateRequest`, `setActingOrg` and `loadActorContext` are mocked; the real route,
 * `requestTenant`, envelope helpers and `__cloudflare-context__` env read run. Proves the
 * documented error order (503 → 401 → 400 API key/no session → 400 body → 403 → 200), that
 * the 200 body is the re-read ActorContext, and that a failed re-read logs one
 * `orgs_switch_error` line and answers 500.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ActorContext } from "@/lib/orgs/actor-context";

const mockAuth = vi.fn();
const mockSetActingOrg = vi.fn();
const mockLoadActorContext = vi.fn();

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth-middleware")>();
  return { ...actual, authenticateRequest: (...args: unknown[]) => mockAuth(...args) };
});
vi.mock("@/lib/orgs/queries", () => ({
  setActingOrg: (...args: unknown[]) => mockSetActingOrg(...args),
}));
vi.mock("@/lib/orgs/actor-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/orgs/actor-context")>();
  return { ...actual, loadActorContext: (...args: unknown[]) => mockLoadActorContext(...args) };
});

import { PUT } from "@/app/api/v1/orgs/current/route";

const CTX = Symbol.for("__cloudflare-context__");
const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };
const SESSION_ONLY =
  "The acting organisation is chosen per browser session; API keys act as their default organisation.";
const BODY_MESSAGE = "Body must be { orgId: string | null }.";
const NOT_A_MEMBER = "You are not a member of that organisation.";

const ACTOR: ActorContext = {
  org: { id: "org_ra669_vendor", slug: "ra669-vendor", kind: "business", name: "RA 669 Vendor" },
  membershipRole: "member",
  projectAccess: "own",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const request = (body?: string): NextRequest =>
  new NextRequest("https://ebatt.ai/api/v1/orgs/current", {
    method: "PUT",
    ...(body === undefined ? {} : { body, headers: { "content-type": "application/json" } }),
  });

function sessionAuth(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    tenant: TENANT,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "u@example.test",
      tenantId: "ebatt",
      sessionId: "sess-1",
      ...overrides,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: {} } };
  mockSetActingOrg.mockResolvedValue(true);
  mockLoadActorContext.mockResolvedValue(ACTOR);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  vi.restoreAllMocks();
});

describe("PUT /api/v1/orgs/current (EBATT-669 Sprint 2)", () => {
  it("answers 503 when the Cloudflare env carries no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };

    const res = await PUT(request(JSON.stringify({ orgId: null })));

    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("answers 401 in the error envelope when the request is unauthenticated", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required.", status: 401 });

    const res = await PUT(request(JSON.stringify({ orgId: null })));
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
    expect(mockSetActingOrg).not.toHaveBeenCalled();
  });

  it("answers 400 for an API key and never writes", async () => {
    mockAuth.mockResolvedValue(sessionAuth({ authMethod: "api_key", sessionId: undefined }));

    const res = await PUT(request(JSON.stringify({ orgId: "org_ra669_vendor" })));
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe(SESSION_ONLY);
    expect(mockSetActingOrg).not.toHaveBeenCalled();
  });

  it("answers 400 for a session context without a session id", async () => {
    mockAuth.mockResolvedValue(sessionAuth({ sessionId: undefined }));

    const res = await PUT(request(JSON.stringify({ orgId: "org_ra669_vendor" })));
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe(SESSION_ONLY);
    expect(mockSetActingOrg).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty object", "{}"],
    ["a numeric orgId", JSON.stringify({ orgId: 5 })],
    ["an extra key", JSON.stringify({ orgId: "x", extra: 1 })],
    ["a non-JSON body", "not json"],
  ])("answers 400 for %s", async (_label, payload) => {
    mockAuth.mockResolvedValue(sessionAuth());

    const res = await PUT(request(payload));
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe(BODY_MESSAGE);
    expect(mockSetActingOrg).not.toHaveBeenCalled();
  });

  it("answers 403 with the const message when setActingOrg refuses the org", async () => {
    mockAuth.mockResolvedValue(sessionAuth());
    mockSetActingOrg.mockResolvedValue(false);

    const res = await PUT(request(JSON.stringify({ orgId: "org_kereru" })));
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(NOT_A_MEMBER);
    expect(mockLoadActorContext).not.toHaveBeenCalled();
  });

  it("stores the org, re-reads the actor and answers 200 with the re-read ActorContext", async () => {
    mockAuth.mockResolvedValue(sessionAuth());

    const res = await PUT(request(JSON.stringify({ orgId: "org_ra669_vendor" })));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(ACTOR);
    expect(body.metadata.standard).toBe("EBATT-669");
    expect(mockSetActingOrg).toHaveBeenCalledWith({}, "sess-1", "user-1", "org_ra669_vendor");
    expect(mockLoadActorContext).toHaveBeenCalledWith({}, "user-1", "ebatt", "sess-1");
  });

  it("clears the stored choice when orgId is null", async () => {
    mockAuth.mockResolvedValue(sessionAuth());

    const res = await PUT(request(JSON.stringify({ orgId: null })));

    expect(res.status).toBe(200);
    expect(mockSetActingOrg).toHaveBeenCalledWith({}, "sess-1", "user-1", null);
  });

  it("answers 500 and logs orgs_switch_error when the re-read throws", async () => {
    mockAuth.mockResolvedValue(sessionAuth());
    mockLoadActorContext.mockRejectedValue(new Error("no such column: acting_org_id"));

    const res = await PUT(request(JSON.stringify({ orgId: "org_ra669_vendor" })));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.type).toBe("internal_error");
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      '"event":"orgs_switch_error"',
    );
  });
});
