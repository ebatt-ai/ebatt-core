/**
 * EBATT-898 Sprint 3 — the execute route's outcome mapping, auth and body handling.
 * `authenticateRequest` and `executeDeletion` are mocked; the real `requirePlatformRole`
 * and response envelope are under test. Every response is checked for the typed email.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { ExecuteOutcome } from "@/lib/account-deletion/execute";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  executeDeletion: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/account-deletion/execute", () => ({
  executeDeletion: hoisted.executeDeletion,
}));

import * as route from "@/app/api/v1/admin/account-deletions/[id]/execute/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const DELETION_ID = "ad_x";
const TYPED_EMAIL = "typed@example.test";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/account-deletions/${DELETION_ID}/execute`;
const DB = { prepare: vi.fn() };
const PARAMS = { params: Promise.resolve({ id: DELETION_ID }) };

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

const DONE: ExecuteOutcome = {
  kind: "done",
  result: {
    deletionId: DELETION_ID,
    status: "d1_done",
    counts: { delete: 4, scrub: 5, keep: 6 },
    r2Pending: 0,
    alreadyExecuted: false,
  },
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: typeof DONE extends { kind: "done"; result: infer R } ? R : never;
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

const postRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const VALID_BODY = { token: "tok_ad", emailTyped: TYPED_EMAIL };

const authenticate = (context: Record<string, unknown> = adminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context });
};

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.executeDeletion.mockReset();
  authenticate();
  hoisted.executeDeletion.mockResolvedValue(DONE);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

const expectNoTypedEmail = (body: unknown): void => {
  expect(JSON.stringify(body)).not.toContain(TYPED_EMAIL);
};

describe("POST /api/v1/admin/account-deletions/[id]/execute (EBATT-898 Sprint 3)", () => {
  it("returns 200 with the standard and result for a done outcome", async () => {
    const response = await route.POST(postRequest(VALID_BODY), PARAMS);

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(DONE.result);
    expect(body.metadata.standard).toBe("EBATT-898");
    expect(hoisted.executeDeletion).toHaveBeenCalledWith(DB, {
      deletionId: DELETION_ID, token: "tok_ad", emailTyped: TYPED_EMAIL,
      override: { openOrder: false, unspentCredits: false },
    });
  });

  const cases: Array<{ outcome: ExecuteOutcome; status: number; reason: string; codes?: string[] }> = [
    { outcome: { kind: "not_found" }, status: 404, reason: "not_found" },
    { outcome: { kind: "token_invalid" }, status: 403, reason: "token_invalid" },
    { outcome: { kind: "expired" }, status: 409, reason: "preview_expired" },
    { outcome: { kind: "email_mismatch" }, status: 422, reason: "email_mismatch" },
    { outcome: { kind: "refused", codes: ["staff"] }, status: 409, reason: "refused", codes: ["staff"] },
    {
      outcome: { kind: "override_required", codes: ["open_paid_order"] },
      status: 409, reason: "override_required", codes: ["open_paid_order"],
    },
    { outcome: { kind: "stale" }, status: 409, reason: "preview_stale" },
    {
      outcome: { kind: "rolled_back", errorName: "Error", foreignKey: true },
      status: 409, reason: "batch_rolled_back",
    },
  ];

  for (const testCase of cases) {
    it(`maps ${testCase.outcome.kind} to ${testCase.status} ${testCase.reason}`, async () => {
      hoisted.executeDeletion.mockResolvedValue(testCase.outcome);

      const response = await route.POST(postRequest(VALID_BODY), PARAMS);

      expect(response.status).toBe(testCase.status);
      const body = await errorBody(response);
      expect(body.success).toBe(false);
      expect(body.error.type).toBe("validation_error");
      expect(body.error.details?.reason).toBe(testCase.reason);
      if (testCase.codes) expect(body.error.details?.codes).toEqual(testCase.codes);
      expect(body.error.message).not.toContain(TYPED_EMAIL);
      expectNoTypedEmail(body);
    });
  }

  it("logs one structured line for a rolled-back batch and none for other outcomes", async () => {
    hoisted.executeDeletion.mockResolvedValue({
      kind: "rolled_back", errorName: "TypeError", foreignKey: true,
    });
    await route.POST(postRequest(VALID_BODY), PARAMS);

    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(consoleError.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(logged).toMatchObject({
      event: "account_deletion_batch_rolled_back",
      deletionId: DELETION_ID,
      errorName: "TypeError",
      foreignKey: true,
    });
    expect(JSON.stringify(logged)).not.toContain(TYPED_EMAIL);

    consoleError.mockClear();
    hoisted.executeDeletion.mockResolvedValue(DONE);
    await route.POST(postRequest(VALID_BODY), PARAMS);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("answers 401 when authentication fails and never calls execute", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const response = await route.POST(postRequest(VALID_BODY), PARAMS);
    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.type).toBe("authentication_error");
    expect(hoisted.executeDeletion).not.toHaveBeenCalled();
  });

  it("answers 403 for a role below admin and for a non-operator admin", async () => {
    authenticate(plainUser);
    const belowFloor = await route.POST(postRequest(VALID_BODY), PARAMS);
    expect(belowFloor.status).toBe(403);
    expect((await errorBody(belowFloor)).error.type).toBe("authorization_error");

    authenticate({ ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } });
    const nonOperator = await route.POST(postRequest(VALID_BODY), PARAMS);
    expect(nonOperator.status).toBe(403);
    expect((await errorBody(nonOperator)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.executeDeletion).not.toHaveBeenCalled();
  });

  it("answers 400 for a body without a token and for a non-email emailTyped", async () => {
    for (const body of [{ emailTyped: TYPED_EMAIL }, { token: "tok", emailTyped: "not-an-email" }, {}]) {
      const response = await route.POST(postRequest(body), PARAMS);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await errorBody(response)).error.type).toBe("validation_error");
    }
    expect(hoisted.executeDeletion).not.toHaveBeenCalled();
  });

  it("answers 503 when the CF context has no DB", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: {} };
    const response = await route.POST(postRequest(VALID_BODY), PARAMS);
    expect(response.status).toBe(503);
    expect(hoisted.executeDeletion).not.toHaveBeenCalled();
  });

  it("answers 404 for GET", async () => {
    const response = await route.GET();
    expect(response.status).toBe(404);
  });
});
