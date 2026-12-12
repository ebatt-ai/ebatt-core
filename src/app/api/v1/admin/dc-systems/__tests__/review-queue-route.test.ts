/**
 * Route tests for GET|POST /api/v1/admin/dc-systems/review-queue (EBATT-671
 * Sprint 5, plan T1–T7). Mock boundary (the upload-route.test.ts precedent):
 * authenticateRequest and the two review-queue reads only; requirePlatformRole
 * and the response envelope run for real. Green mocks are not edge evidence:
 * the Tester runs the probe against a real preview.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/dc-systems/review-queue", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dc-systems/review-queue")>(
    "@/lib/dc-systems/review-queue",
  );
  return {
    ...actual,
    listPendingPublications: vi.fn(),
    reviewPendingPublication: vi.fn(),
  };
});

import { GET, POST } from "@/app/api/v1/admin/dc-systems/review-queue/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  listPendingPublications,
  reviewPendingPublication,
  type PendingPublication,
} from "@/lib/dc-systems/review-queue";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockList = vi.mocked(listPendingPublications);
const mockReview = vi.mocked(reviewPendingPublication);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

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

const OPERATOR_ORG = { id: OPERATOR_ORG_ID, slug: "ebatt", kind: "operator" as const, name: "eBatt.ai" };
const KERERU = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };

interface AuthOptions {
  userId: string;
  role?: UserRole;
  org?: typeof OPERATOR_ORG | typeof KERERU;
  membershipRole?: MembershipRole;
  capabilities?: Capability[];
  isOperatorStaff?: boolean;
}

function authAs(options: AuthOptions): void {
  const org = options.org ?? KERERU;
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: options.userId,
      email: "operator@ebatt.example",
      tenantId: "ebatt",
      role: options.role ?? "super_admin",
      rateLimitTier: "pro",
      actor: {
        org,
        membershipRole: options.membershipRole ?? "owner",
        projectAccess: "all",
        canSeeCost: true,
        capabilities: options.capabilities ?? [],
        isOperatorStaff: options.isOperatorStaff ?? true,
      },
    },
    tenant: TENANT,
  });
}

function authFail(status: 401 | 403 | 429 = 401): void {
  mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status });
}

const URL = "http://localhost/api/v1/admin/dc-systems/review-queue";
const HEX = "a".repeat(64);

function post(body: string): NextRequest {
  return new NextRequest(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

function get(): NextRequest {
  return new NextRequest(URL, { method: "GET" });
}

const approveBody = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    orgId: "org_kereru",
    action: "approve",
    ids: [1, 2, 3],
    queueHash: HEX,
    ...overrides,
  });

async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
});

afterEach(() => {
  clearCfContext();
});

describe("GET|POST /api/v1/admin/dc-systems/review-queue", () => {
  it("T1: refuses no session, a user, and an admin outside the operator org — no library call", async () => {
    authFail(401);
    expect((await GET(get())).status).toBe(401);
    expect((await POST(post(approveBody()))).status).toBe(401);

    authAs({ userId: "u-t1-user", role: "user", isOperatorStaff: false });
    let response = await GET(get());
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );
    response = await POST(post(approveBody()));
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );

    authAs({ userId: "u-t1-pba", role: "admin", isOperatorStaff: false });
    response = await GET(get());
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );
    response = await POST(post(approveBody()));
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );

    expect(mockList).not.toHaveBeenCalled();
    expect(mockReview).not.toHaveBeenCalled();
  });

  it("T2: refuses invalid JSON and every invalid body shape with 400 — no library call", async () => {
    authAs({ userId: "u-t2", org: OPERATOR_ORG });

    const cases = [
      "{not json",
      approveBody({ action: "publish" }),
      approveBody({ ids: [] }),
      approveBody({ ids: [1, 1] }),
      approveBody({ ids: [0] }),
      approveBody({ orgId: undefined }),
      approveBody({ orgId: OPERATOR_ORG_ID }),
      approveBody({ queueHash: "a".repeat(63) }),
    ];

    for (const body of cases) {
      const response = await POST(post(body));
      expect(response.status, body).toBe(400);
      expect((await json(response)).success).toBe(false);
    }
    expect(mockReview).not.toHaveBeenCalled();
  });

  it("T3: a stale outcome is 409 and says nothing changed", async () => {
    authAs({ userId: "u-t3", org: OPERATOR_ORG });
    mockReview.mockResolvedValue({ kind: "stale" });

    const response = await POST(post(approveBody()));

    expect(response.status).toBe(409);
    const body = await json(response);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toContain("nothing changed");
  });

  it("T4: a forbidden outcome is 403 operator-only", async () => {
    authAs({ userId: "u-t4", org: OPERATOR_ORG });
    mockReview.mockResolvedValue({ kind: "forbidden" });

    const response = await POST(post(approveBody()));

    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );
  });

  it("T5: a partial batch is 409 naming both counts and never says nothing changed", async () => {
    authAs({ userId: "u-t5", org: OPERATOR_ORG });
    mockReview.mockResolvedValue({
      kind: "reviewed",
      orgId: "org_kereru",
      action: "approve",
      requested: 3,
      rows: 2,
    });

    const response = await POST(post(approveBody()));

    expect(response.status).toBe(409);
    const body = await json(response);
    expect(body.error.message).toContain("2");
    expect(body.error.message).toContain("3");
    expect(body.error.message).not.toContain("nothing changed");
    expect(body.error.details).toEqual({ rows: 2, requested: 3 });
  });

  it("T6: a complete approve is 200 with orgId/action/rows and the caller's userId reaches the library", async () => {
    authAs({ userId: "u-t6", org: OPERATOR_ORG });
    mockReview.mockResolvedValue({
      kind: "reviewed",
      orgId: "org_kereru",
      action: "approve",
      requested: 3,
      rows: 3,
    });

    const response = await POST(post(approveBody()));

    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.result).toEqual({ orgId: "org_kereru", action: "approve", rows: 3 });
    expect(body.metadata.standard).toBe("EBATT-671");
    expect(mockReview).toHaveBeenCalledWith(mockDb, {
      userId: "u-t6",
      orgId: "org_kereru",
      action: "approve",
      ids: [1, 2, 3],
      queueHash: HEX,
    });
  });

  it("T7: GET returns the publications and maps a thrown error to the 500 envelope", async () => {
    authAs({ userId: "u-t7", org: OPERATOR_ORG });
    const publication: PendingPublication = {
      orgId: "org_kereru",
      orgName: "Kereru Power",
      rowCount: 1,
      ids: [1],
      queueHash: HEX,
      rows: [],
    };
    mockList.mockResolvedValue([publication]);

    let response = await GET(get());
    expect(response.status).toBe(200);
    let body = await json(response);
    expect(body.result.publications).toEqual([publication]);
    expect(body.metadata.standard).toBe("EBATT-671");

    mockList.mockRejectedValue(new Error("D1 down"));
    response = await GET(get());
    expect(response.status).toBe(500);
    body = await json(response);
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe("An unexpected error occurred");
  });
});
