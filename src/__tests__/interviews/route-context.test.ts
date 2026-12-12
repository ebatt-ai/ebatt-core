/**
 * EBATT-701 Sprint 2: src/lib/interviews/route-context.ts is the shared front door of the operator
 * interview routes (SPEC §5 Sprint 2 cases 6–8): the Cloudflare env with a 503 when D1 is absent, a
 * 404 on any non-home tenant host, and a session-only operator authentication that passes a 401
 * through and refuses an API key with details.code = "session_required".
 *
 * auth-middleware and tenant are mocked (the module imports both); the tenant mock must also export
 * DEFAULT_TENANT_ID or route-context.ts fails at import. vi.hoisted keeps the factories above the
 * imports, as src/__tests__/auth/verify-route-cookie.test.ts:21-34 does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

import {
  interviewRouteEnv,
  refuseOffHomeSite,
  requireOperatorSession,
  resolveInterviewSession,
} from "@/lib/interviews/route-context";

const CF_CTX = Symbol.for("__cloudflare-context__");
const REQUEST_ID = "req_test_1";
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/interviews/cohorts";
const request = (): NextRequest => new NextRequest(URL_UNDER_TEST);
const mockDb = { prepare: vi.fn() };
const env = { DB: mockDb } as unknown as Parameters<typeof refuseOffHomeSite>[1];

/** The parsed `{ success, error }` body of an apiError response. */
interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
}
const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
});
afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  vi.clearAllMocks();
});

describe("interviewRouteEnv (EBATT-701)", () => {
  it("1: returns 503 internal_error when the Cloudflare context is absent", async () => {
    const result = interviewRouteEnv(REQUEST_ID);
    expect(result).toBeInstanceOf(Response);
    const response = result as Response;
    expect(response.status).toBe(503);
    const body = await errorBody(response);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe("Service temporarily unavailable");
  });

  it("2: returns 503 when the context env has no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: {} };
    const response = interviewRouteEnv(REQUEST_ID) as Response;
    expect(response.status).toBe(503);
    expect((await errorBody(response)).error.type).toBe("internal_error");
  });

  it("3: returns the context env when DB is bound", () => {
    const contextEnv = { DB: mockDb, AI_CACHE: {} };
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: contextEnv };
    expect(interviewRouteEnv(REQUEST_ID)).toBe(contextEnv);
  });
});

describe("refuseOffHomeSite (EBATT-701)", () => {
  it("4: returns null on the home tenant", async () => {
    hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
    await expect(refuseOffHomeSite(request(), env, REQUEST_ID)).resolves.toBeNull();
    expect(hoisted.resolveTenant).toHaveBeenCalledTimes(1);
  });

  it("5: returns 404 validation_error on any other tenant host", async () => {
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    const result = await refuseOffHomeSite(request(), env, REQUEST_ID);
    const response = result as Response;
    expect(response.status).toBe(404);
    const body = await errorBody(response);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe("Not found");
  });
});

describe("requireOperatorSession (EBATT-701)", () => {
  it("6: passes authenticateRequest's 401 through as authentication_error", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    const result = await requireOperatorSession(request(), env, REQUEST_ID);
    const response = result as Response;
    expect(response.status).toBe(401);
    const body = await errorBody(response);
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.message).toBe("Authentication required");
  });

  it("7: refuses an API key with 403 and details.code session_required", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { authMethod: "api_key", userId: "user_1", email: "op@example.com", tenantId: "ebatt" },
    });
    const response = (await requireOperatorSession(request(), env, REQUEST_ID)) as Response;
    expect(response.status).toBe(403);
    const body = await errorBody(response);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe("Interview routes accept a signed-in session only");
    expect(body.error.details).toEqual({ code: "session_required" });
  });

  it("8: returns the session context itself for a cookie session", async () => {
    const context = {
      authMethod: "session",
      userId: "user_1",
      email: "op@example.com",
      tenantId: "ebatt",
      role: "admin",
    };
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context,
      tenant: { id: "ebatt", domain: "ebatt.ai" },
    });
    await expect(requireOperatorSession(request(), env, REQUEST_ID)).resolves.toBe(context);
  });
});

describe("resolveInterviewSession (EBATT-705)", () => {
  it("14: returns the context env and the session context for the home site", async () => {
    const contextEnv = { DB: mockDb };
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: contextEnv };
    const context = {
      authMethod: "session",
      userId: "user_1",
      email: "op@example.com",
      tenantId: "ebatt",
      role: "admin",
    };
    hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
    hoisted.authenticateRequest.mockResolvedValue({ success: true, context });

    const result = await resolveInterviewSession(request(), REQUEST_ID);
    expect(result).not.toBeInstanceOf(Response);
    const session = result as { env: unknown; context: unknown };
    expect(session.env).toBe(contextEnv);
    expect(session.context).toBe(context);
    expect(hoisted.resolveTenant).toHaveBeenCalledTimes(1);
    expect(hoisted.authenticateRequest).toHaveBeenCalledTimes(1);
  });

  it("15: stops at the first failed step (env, tenant, authentication, session-only)", async () => {
    // (a) no Cloudflare context: 503, and neither mock is reached.
    const noContext = (await resolveInterviewSession(request(), REQUEST_ID)) as Response;
    expect(noContext.status).toBe(503);
    expect((await errorBody(noContext)).error.type).toBe("internal_error");
    expect(hoisted.resolveTenant).not.toHaveBeenCalled();
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();

    // (b) off the home site: 404, authentication is not reached.
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env };
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    const offSite = (await resolveInterviewSession(request(), REQUEST_ID)) as Response;
    expect(offSite.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();

    // (c) unauthenticated: the 401 passes through as authentication_error.
    hoisted.resolveTenant.mockResolvedValue({ id: "ebatt", domain: "ebatt.ai" });
    hoisted.authenticateRequest.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    const unauthenticated = (await resolveInterviewSession(request(), REQUEST_ID)) as Response;
    expect(unauthenticated.status).toBe(401);
    expect((await errorBody(unauthenticated)).error.type).toBe("authentication_error");

    // (d) an API key instead of a cookie session: 403 session_required.
    hoisted.authenticateRequest.mockResolvedValue({
      success: true,
      context: { authMethod: "api_key", userId: "user_1", email: "op@example.com", tenantId: "ebatt" },
    });
    const apiKey = (await resolveInterviewSession(request(), REQUEST_ID)) as Response;
    expect(apiKey.status).toBe(403);
    const body = await errorBody(apiKey);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.details).toEqual({ code: "session_required" });
  });
});
