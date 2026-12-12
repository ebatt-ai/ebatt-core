/**
 * EBATT-656 (MT-P1A-S1B) Sprint 1: GET /api/v1/orgs/current.
 *
 * `authenticateRequest` is mocked, so no D1 is touched; the real route, envelope helpers and
 * `__cloudflare-context__` env read run. Proves test 4: unauthenticated → 401 envelope,
 * authenticated → 200 with the caller's ActorContext and the EBATT-040 metadata, and a
 * DB-less environment → 503.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ActorContext } from "@/lib/orgs/actor-context";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { GET } from "@/app/api/v1/orgs/current/route";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;

const CTX = Symbol.for("__cloudflare-context__");
const request = (): NextRequest => new NextRequest("https://ebatt.ai/api/v1/orgs/current");

const ACTOR: ActorContext = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "own",
  canSeeCost: false,
  capabilities: ["C1", "C2", "C3", "C5", "C6"],
  isOperatorStaff: false,
};

const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: {} } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
});

describe("GET /api/v1/orgs/current (EBATT-656 Sprint 1)", () => {
  it("should answer 401 in the error envelope when the request is unauthenticated", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required.", status: 401 });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.message).toBe("Authentication required.");
  });

  it("should return the caller's ActorContext with EBATT-040 metadata and a request id", async () => {
    mockAuth.mockResolvedValue({ success: true, context: { actor: ACTOR }, tenant: TENANT });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(ACTOR);
    expect(body.metadata.standard).toBe("EBATT-040");
    expect(body.metadata.requestId).toEqual(expect.any(String));
    expect(res.headers.get("x-request-id")).toBe(body.metadata.requestId);
  });

  it("should answer 503 when the Cloudflare env carries no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });
});
