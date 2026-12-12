/**
 * publisher-route-auth unit tests (EBATT-677 Sprint 1, plan Phase 1.4 / spec
 * test case 5). The only mock is authenticateRequest; the capability guard, the
 * envelope helpers and the A3 order run for real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { CATALOGUE_WRITE_ROLES } from "@/lib/dc-systems/publisher-upsert";
import {
  PUBLISHER_READ_ROLES,
  resolvePublisherCaller,
  resolvePublisherEnv,
  type PublisherRouteEnv,
} from "@/lib/dc-systems/publisher-route-auth";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const ENV = { DB: mockDb } as unknown as PublisherRouteEnv;
const REQUEST_ID = "req-test";

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: mockDb } };
}
function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const TENANT = {
  id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
  stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
};

const KERERU = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };
const CUSTODIAN = { id: OPERATOR_ORG_ID, slug: "ebatt", kind: "operator" as const, name: "eBatt.ai" };

interface AuthOptions {
  userId: string;
  org?: typeof KERERU | typeof CUSTODIAN | null;
  role?: MembershipRole | null;
  capabilities?: Capability[];
}

function authAs(options: AuthOptions): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: options.userId,
      email: "publisher@kereru.example",
      tenantId: "ebatt",
      role: "user" as UserRole,
      rateLimitTier: "pro",
      actor: {
        org: options.org === undefined ? KERERU : options.org,
        membershipRole: options.role === undefined ? "admin" : options.role,
        projectAccess: "all",
        canSeeCost: false,
        capabilities: options.capabilities ?? ["C1"],
        isOperatorStaff: false,
      },
    },
    tenant: TENANT,
  });
}

function request(): NextRequest {
  return new NextRequest("http://localhost/api/v1/publisher/standard-systems", {
    method: "GET",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  clearCfContext();
});

describe("resolvePublisherEnv", () => {
  it("is a 503 refusal without a cloudflare context and the env with one", () => {
    const missing = resolvePublisherEnv(REQUEST_ID);
    expect("refusal" in missing).toBe(true);
    if ("refusal" in missing) expect(missing.refusal.status).toBe(503);

    setupCfContext();
    const present = resolvePublisherEnv(REQUEST_ID);
    expect("refusal" in present).toBe(false);
    if (!("refusal" in present)) expect(present.DB).toBe(mockDb);
  });
});

describe("resolvePublisherCaller", () => {
  it("refuses 401 before the guard is reachable", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const result = await resolvePublisherCaller(request(), ENV, REQUEST_ID, PUBLISHER_READ_ROLES);
    expect("refusal" in result).toBe(true);
    if ("refusal" in result) {
      expect(result.refusal.status).toBe(401);
      expect((await result.refusal.json()).error.message).toBe("Authentication required");
    }
  });

  it("refuses the org_ebatt custodian with the import route even when it holds C1", async () => {
    authAs({ userId: "u-custodian", org: CUSTODIAN, role: "owner", capabilities: ["C1"] });
    const result = await resolvePublisherCaller(request(), ENV, REQUEST_ID, PUBLISHER_READ_ROLES);
    expect("refusal" in result).toBe(true);
    if ("refusal" in result) {
      expect(result.refusal.status).toBe(403);
      expect((await result.refusal.json()).error.message).toContain(
        "POST /api/v1/dc-systems/import",
      );
    }
  });

  it("refuses an actor without C1", async () => {
    authAs({ userId: "u-noc1", capabilities: [] });
    const result = await resolvePublisherCaller(request(), ENV, REQUEST_ID, PUBLISHER_READ_ROLES);
    expect("refusal" in result).toBe(true);
    if ("refusal" in result) {
      expect(result.refusal.status).toBe(403);
      expect((await result.refusal.json()).error.message).toContain("does not hold capability C1");
    }
  });

  it("authorises a viewer for read roles and returns the acting org", async () => {
    authAs({ userId: "u-viewer", role: "viewer" });
    const result = await resolvePublisherCaller(request(), ENV, REQUEST_ID, PUBLISHER_READ_ROLES);
    expect("refusal" in result).toBe(false);
    if (!("refusal" in result)) {
      expect(result).toEqual({ userId: "u-viewer", orgId: "org_kereru" });
    }
  });

  it("refuses a viewer for write roles", async () => {
    authAs({ userId: "u-viewer-write", role: "viewer" });
    const result = await resolvePublisherCaller(request(), ENV, REQUEST_ID, CATALOGUE_WRITE_ROLES);
    expect("refusal" in result).toBe(true);
    if ("refusal" in result) {
      expect(result.refusal.status).toBe(403);
      expect((await result.refusal.json()).error.message).toBe(
        "This action requires the owner or admin role in Kereru Power.",
      );
    }
  });
});
