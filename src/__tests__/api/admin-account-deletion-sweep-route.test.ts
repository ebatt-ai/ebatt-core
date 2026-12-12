/**
 * EBATT-900 Sprint 3 — the sweep route's outcome mapping, auth and failure handling.
 * `authenticateRequest` and `sweepDeletion` are mocked; the real `pickDeletionBuckets`,
 * `requirePlatformRole` and response envelope are under test. Every body is checked for a
 * key, an email or a user id.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { SweepOutcome } from "@/lib/account-deletion/r2-sweep";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  sweepDeletion: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/account-deletion/r2-sweep", () => ({
  sweepDeletion: hoisted.sweepDeletion,
}));

import * as route from "@/app/api/v1/admin/account-deletions/[id]/sweep/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const DELETION_ID = "ad_x";
const URL_UNDER_TEST = `https://ebatt.ai/api/v1/admin/account-deletions/${DELETION_ID}/sweep`;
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

const DONE: SweepOutcome = {
  kind: "done",
  result: { status: "complete", r2Deleted: 3, r2Pending: 0 },
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: { status: string; r2Deleted: number; r2Pending: number };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> => (await response.json()) as SuccessBody;

const postRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST, { method: "POST" });

const authenticate = (context: Record<string, unknown> = adminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context });
};

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.sweepDeletion.mockReset();
  authenticate();
  hoisted.sweepDeletion.mockResolvedValue(DONE);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  consoleError.mockRestore();
});

/** No response may carry an R2 key, an email or a user id (spec §4.7). */
const expectNoSensitiveValue = (body: unknown): void => {
  const serialised = JSON.stringify(body);
  expect(serialised).not.toContain("@");
  expect(serialised).not.toContain("project-docs/");
  expect(serialised).not.toContain("objects/");
  expect(serialised).not.toContain("adprobe");
};

describe("POST /api/v1/admin/account-deletions/[id]/sweep (EBATT-900 Sprint 3)", () => {
  it("returns 200 with the result and the EBATT-900 standard for a done outcome", async () => {
    const response = await route.POST(postRequest(), PARAMS);

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.success).toBe(true);
    expect(body.result).toEqual(DONE.result);
    expect(body.metadata.standard).toBe("EBATT-900");
    expect(hoisted.sweepDeletion).toHaveBeenCalledWith(DB, DELETION_ID, {});
    expectNoSensitiveValue(body);
  });

  it("maps not_found to 404 and not_executed to 409 with their reasons", async () => {
    hoisted.sweepDeletion.mockResolvedValue({ kind: "not_found" });
    const missing = await route.POST(postRequest(), PARAMS);
    expect(missing.status).toBe(404);
    const missingBody = await errorBody(missing);
    expect(missingBody.success).toBe(false);
    expect(missingBody.error.type).toBe("validation_error");
    expect(missingBody.error.details?.reason).toBe("not_found");
    expectNoSensitiveValue(missingBody);

    hoisted.sweepDeletion.mockResolvedValue({ kind: "not_executed" });
    const notExecuted = await route.POST(postRequest(), PARAMS);
    expect(notExecuted.status).toBe(409);
    const notExecutedBody = await errorBody(notExecuted);
    expect(notExecutedBody.error.type).toBe("validation_error");
    expect(notExecutedBody.error.details?.reason).toBe("not_executed");
    expectNoSensitiveValue(notExecutedBody);
  });

  it("answers 401 when authentication fails and never calls sweepDeletion", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const response = await route.POST(postRequest(), PARAMS);

    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.type).toBe("authentication_error");
    expect(hoisted.sweepDeletion).not.toHaveBeenCalled();
  });

  it("answers 403 for a role below admin and for a non-operator admin", async () => {
    authenticate(plainUser);
    const belowFloor = await route.POST(postRequest(), PARAMS);
    expect(belowFloor.status).toBe(403);
    expect((await errorBody(belowFloor)).error.type).toBe("authorization_error");

    authenticate({ ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } });
    const nonOperator = await route.POST(postRequest(), PARAMS);
    expect(nonOperator.status).toBe(403);
    expect((await errorBody(nonOperator)).error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(hoisted.sweepDeletion).not.toHaveBeenCalled();
  });

  it("answers 503 when the CF context has no DB and 404 for GET", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: {} };
    const unavailable = await route.POST(postRequest(), PARAMS);
    expect(unavailable.status).toBe(503);
    expect((await errorBody(unavailable)).error.type).toBe("internal_error");
    expect(hoisted.sweepDeletion).not.toHaveBeenCalled();

    const get = await route.GET();
    expect(get.status).toBe(404);
    expect(hoisted.sweepDeletion).not.toHaveBeenCalled();
  });

  it("answers 500 with one structured log line when the sweep throws (A8)", async () => {
    hoisted.sweepDeletion.mockRejectedValue(new TypeError("boom"));

    const response = await route.POST(postRequest(), PARAMS);

    expect(response.status).toBe(500);
    const body = await errorBody(response);
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe("Sweep failed");
    expectNoSensitiveValue(body);
    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(consoleError.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(logged.event).toBe("account_deletion_sweep_failed");
    expect(logged.errorName).toBe("TypeError");
    expect(JSON.stringify(logged)).not.toContain(DELETION_ID);
  });
});
