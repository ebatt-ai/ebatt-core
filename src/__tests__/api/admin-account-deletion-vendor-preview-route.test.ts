/**
 * EBATT-904 Sprint 1 — the preview route's subject-kind switch, auth and error mapping.
 * `authenticateRequest` and `createPreview` are mocked; the real `requirePlatformRole`
 * and response envelope are under test. No response may contain the email.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { PreviewOutcome } from "@/lib/account-deletion/preview";
import type { DeletionPreview } from "@/lib/account-deletion/types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  createPreview: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/account-deletion/preview", () => ({
  createPreview: hoisted.createPreview,
}));

import * as route from "@/app/api/v1/admin/account-deletions/preview/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const EMAIL = "vendor@example.test";
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/account-deletions/preview";
const DB = { prepare: vi.fn() };

const operatorActor = {
  org: null, membershipRole: null, projectAccess: null,
  canSeeCost: false, capabilities: [], isOperatorStaff: true,
};

const adminOperator = {
  authMethod: "session" as const,
  userId: "u-op-1",
  email: "op@example.com",
  tenantId: "ebatt",
  role: "admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: operatorActor,
};

const plainUser = {
  ...adminOperator,
  role: "user" as const,
  actor: { ...operatorActor, isOperatorStaff: false },
};

const PREVIEW: DeletionPreview = {
  deletionId: "ad_vendor",
  token: "tok_vendor",
  expiresAt: "2026-12-05T18:00:00Z",
  account: { role: "admin", createdAt: "2026-01-01T00:00:00Z", status: "active" },
  refusals: [],
  counts: { delete: 8, scrub: 4, keep: 3 },
  tables: [{ table: "manufacturer_users", outcome: "scrub", rows: 1 }],
  r2: {
    files: 0,
    bytes: 0,
    sharedKept: 0,
    refused: 0,
    complete: true,
    buckets: [],
  },
  checklist: [{ key: "erpnext", label: "ERPNext", action: "Check by email." }],
};

const OK: PreviewOutcome = { kind: "ok", preview: PREVIEW };

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: DeletionPreview;
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> =>
  (await response.json()) as SuccessBody;

const postRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const authenticate = (context: Record<string, unknown> = adminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context });
};

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.createPreview.mockReset();
  authenticate();
  hoisted.createPreview.mockResolvedValue(OK);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("POST /api/v1/admin/account-deletions/preview (EBATT-904 Sprint 1)", () => {
  it("defaults subjectKind to user and passes the email through", async () => {
    const response = await route.POST(postRequest({ email: EMAIL }));

    expect(response.status).toBe(200);
    expect(hoisted.createPreview).toHaveBeenCalledWith(DB, {
      email: EMAIL, operatorUserId: "u-op-1", subjectKind: "user",
    });
  });

  it("passes manufacturer_user through unchanged", async () => {
    const response = await route.POST(postRequest({ email: EMAIL, subjectKind: "manufacturer_user" }));

    expect(response.status).toBe(200);
    expect(hoisted.createPreview).toHaveBeenCalledWith(DB, {
      email: EMAIL, operatorUserId: "u-op-1", subjectKind: "manufacturer_user",
    });
  });

  it("rejects an unknown subjectKind or an invalid email with 400 and never calls the service", async () => {
    const bodies = [
      { email: EMAIL, subjectKind: "admin" },
      { email: "not-an-email", subjectKind: "manufacturer_user" },
      { subjectKind: "manufacturer_user" },
      {},
    ];
    for (const body of bodies) {
      const response = await route.POST(postRequest(body));
      expect(response.status, JSON.stringify(body)).toBe(400);
      const parsed = await errorBody(response);
      expect(parsed.error.type).toBe("validation_error");
      expect(parsed.error.message).toContain("subjectKind");
    }
    expect(hoisted.createPreview).not.toHaveBeenCalled();
  });

  it("maps not_found to 404 and ambiguous to 409", async () => {
    hoisted.createPreview.mockResolvedValue({ kind: "not_found" });
    const notFound = await route.POST(postRequest({ email: EMAIL, subjectKind: "manufacturer_user" }));
    expect(notFound.status).toBe(404);
    expect((await errorBody(notFound)).error.message).toBe("Account not found");

    hoisted.createPreview.mockResolvedValue({ kind: "ambiguous" });
    const ambiguous = await route.POST(postRequest({ email: EMAIL, subjectKind: "manufacturer_user" }));
    expect(ambiguous.status).toBe(409);
    expect((await errorBody(ambiguous)).error.message).toBe("More than one account matches");
  });

  it("returns 200 with EBATT-889 metadata and no email in the body", async () => {
    const response = await route.POST(postRequest({ email: EMAIL, subjectKind: "manufacturer_user" }));

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(PREVIEW);
    expect(body.metadata.standard).toBe("EBATT-889");
    expect(JSON.stringify(body)).not.toContain(EMAIL);
  });

  it("answers 401 when authentication fails and never calls the service", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const response = await route.POST(postRequest({ email: EMAIL }));
    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.type).toBe("authentication_error");
    expect(hoisted.createPreview).not.toHaveBeenCalled();
  });

  it("answers 403 for a plain user and for a non-operator admin", async () => {
    authenticate(plainUser);
    const belowFloor = await route.POST(postRequest({ email: EMAIL }));
    expect(belowFloor.status).toBe(403);
    expect((await errorBody(belowFloor)).error.type).toBe("authorization_error");

    authenticate({ ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } });
    const nonOperator = await route.POST(postRequest({ email: EMAIL }));
    expect(nonOperator.status).toBe(403);
    expect((await errorBody(nonOperator)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.createPreview).not.toHaveBeenCalled();
  });

  it("answers 503 when the CF context has no DB", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: {} };
    const response = await route.POST(postRequest({ email: EMAIL }));
    expect(response.status).toBe(503);
    expect(hoisted.createPreview).not.toHaveBeenCalled();
  });

  it("answers 404 for GET", async () => {
    const response = await route.GET();
    expect(response.status).toBe(404);
  });
});
