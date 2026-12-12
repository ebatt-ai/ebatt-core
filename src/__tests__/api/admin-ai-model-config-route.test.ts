/**
 * EBATT-928 — GET /api/v1/admin/ai/model-config: auth, envelope and lane report.
 *
 * Only `@/lib/api/auth-middleware` is mocked; `requirePlatformRole` and the
 * response envelope run for real. The route must refuse every non-operator
 * before returning any lane data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { MODEL_LANES } from "@/lib/ai/provider-options";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

import * as route from "@/app/api/v1/admin/ai/model-config/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/ai/model-config";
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

const plainUserWithOperatorOrg = {
  ...adminOperator,
  role: "user" as const,
};

interface ErrorBody {
  success: false;
  error: { type: string; message: string };
  metadata: { requestId: string };
}

interface SuccessBody {
  success: true;
  result: { lanes: typeof MODEL_LANES };
  metadata: { standard: string; requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async (response: Response): Promise<SuccessBody> =>
  (await response.json()) as SuccessBody;

const getRequest = (): NextRequest => new NextRequest(URL_UNDER_TEST, { method: "GET" });

const authenticate = (context: Record<string, unknown> = adminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context });
};

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  authenticate();
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("GET /api/v1/admin/ai/model-config (EBATT-928)", () => {
  it("T1.7 returns every lane to an operator-staff admin", async () => {
    const response = await route.GET(getRequest());

    expect(response.status).toBe(200);
    const body = await successBody(response);
    expect(body.success).toBe(true);
    expect(body.result.lanes).toEqual(MODEL_LANES);
    expect(body.metadata.standard).toBe("EBATT-928");
  });

  it("T1.8 refuses an admin outside the operator organisation", async () => {
    authenticate({ ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } });
    const response = await route.GET(getRequest());

    expect(response.status).toBe(403);
    const body = await errorBody(response);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(JSON.stringify(body)).not.toContain("lanes");
  });

  it("T1.9 refuses a plain user even inside the operator organisation", async () => {
    authenticate(plainUserWithOperatorOrg);
    const response = await route.GET(getRequest());

    expect(response.status).toBe(403);
    const body = await errorBody(response);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toContain("requires admin role");
    expect(JSON.stringify(body)).not.toContain("lanes");
  });

  it("T1.10 answers 401 when authentication fails", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    const response = await route.GET(getRequest());

    expect(response.status).toBe(401);
    expect((await errorBody(response)).error.type).toBe("authentication_error");
  });

  it("T1.11 leaks no key name or key-shaped value", async () => {
    const response = await route.GET(getRequest());
    const text = JSON.stringify(await successBody(response));

    expect(text).not.toContain("apiKey");
    expect(text).not.toContain("ANTHROPIC_API_KEY");
    expect(text).not.toContain("sk-ant");
  });

  it("answers 503 when the CF context has no DB", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: {} };
    const response = await route.GET(getRequest());

    expect(response.status).toBe(503);
    expect((await errorBody(response)).error.type).toBe("internal_error");
  });
});
