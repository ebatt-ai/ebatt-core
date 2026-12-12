/**
 * EBATT-723 Sprint 2, SPEC §5 S2 cases 1-6: `resolveSurveyAccount` in
 * `src/lib/interviews/respondent-access.ts`. Both middlewares are mocked with the hoisted-factory
 * pattern of `src/__tests__/api/interviews-me-route.test.ts:32-44`, so no D1 and no cookie is read
 * and the identity-pool split is what the assertions see. Fixtures are synthetic (`ra723-` ids,
 * `e2e.invalid` addresses).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  authenticateManufacturerRequest: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: hoisted.authenticateManufacturerRequest,
}));

import { resolveSurveyAccount } from "@/lib/interviews/respondent-access";

const env = { DB: {} as D1Database };
const request = new NextRequest("http://localhost/api/v1/interviews/needs-survey?audience=user");

function userSession(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "ra723-u-1",
      email: " RA723-U1@E2E.INVALID ",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
      ...overrides,
    },
  };
}

beforeEach(() => {
  hoisted.authenticateRequest.mockReset();
  hoisted.authenticateManufacturerRequest.mockReset();
});

describe("EBATT-723 Sprint 2 — resolveSurveyAccount", () => {
  it("case 1: a user session yields the user pool with a trimmed, lower-cased email", async () => {
    hoisted.authenticateRequest.mockResolvedValue(userSession());

    await expect(resolveSurveyAccount(request, env, "user")).resolves.toEqual({
      kind: "account",
      account: { audience: "user", userId: "ra723-u-1", email: "ra723-u1@e2e.invalid" },
    });
  });

  it("case 2: a user API key is refused as session_required", async () => {
    hoisted.authenticateRequest.mockResolvedValue(userSession({ authMethod: "api_key" }));

    const outcome = await resolveSurveyAccount(request, env, "user");

    expect(outcome).toEqual({
      kind: "refused",
      status: 401,
      code: "session_required",
      message: "The survey accepts a signed-in session only",
    });
  });

  it("case 3: a signed-out user passes the middleware status through", async () => {
    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Sign in to continue", status: 401,
    });

    await expect(resolveSurveyAccount(request, env, "user")).resolves.toEqual({
      kind: "refused", status: 401, code: "signed_out", message: "Sign in to continue",
    });

    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Not allowed on this site", status: 403,
    });

    await expect(resolveSurveyAccount(request, env, "user")).resolves.toEqual({
      kind: "refused", status: 403, code: "signed_out", message: "Not allowed on this site",
    });
  });

  it("case 4: a vendor session yields the vendor pool and never reads the user pool", async () => {
    hoisted.authenticateManufacturerRequest.mockResolvedValue({
      success: true,
      context: {
        manufacturerId: 7,
        manufacturerUserId: "mfr-u-1",
        email: " RA723-V1@E2E.INVALID ",
        role: "admin",
        sessionId: "ms-1",
      },
    });

    await expect(resolveSurveyAccount(request, env, "vendor")).resolves.toEqual({
      kind: "account",
      account: {
        audience: "vendor", manufacturerUserId: "mfr-u-1", email: "ra723-v1@e2e.invalid",
      },
    });
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
  });

  it("case 5: a vendor refusal is always 401 signed_out, even when the middleware said 403", async () => {
    hoisted.authenticateManufacturerRequest.mockResolvedValue({
      success: false, error: "Manufacturer authentication required", status: 401,
    });

    await expect(resolveSurveyAccount(request, env, "vendor")).resolves.toEqual({
      kind: "refused", status: 401, code: "signed_out", message: "Sign in to the manufacturer portal",
    });

    hoisted.authenticateManufacturerRequest.mockResolvedValue({
      success: false, error: "Forbidden", status: 403,
    });

    await expect(resolveSurveyAccount(request, env, "vendor")).resolves.toEqual({
      kind: "refused", status: 401, code: "signed_out", message: "Sign in to the manufacturer portal",
    });
  });

  it("case 6: one identity pool per call", async () => {
    hoisted.authenticateRequest.mockResolvedValue(userSession());

    await resolveSurveyAccount(request, env, "user");
    expect(hoisted.authenticateManufacturerRequest).not.toHaveBeenCalled();

    hoisted.authenticateManufacturerRequest.mockResolvedValue({
      success: true,
      context: {
        manufacturerId: 7,
        manufacturerUserId: "mfr-u-1",
        email: "ra723-v1@e2e.invalid",
        role: "admin",
        sessionId: "ms-1",
      },
    });

    await resolveSurveyAccount(request, env, "vendor");
    expect(hoisted.authenticateRequest).toHaveBeenCalledTimes(1);
  });
});
