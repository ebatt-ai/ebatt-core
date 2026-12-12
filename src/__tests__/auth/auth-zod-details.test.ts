/**
 * EBATT-744 Sprint 4: a zod validation failure in the auth routes answers 400 with the
 * issues under `details`, and any other throw still answers 500.
 *
 * zod 3.25.76 exposes a ZodError's issue list as both `issues` and `errors` (the latter a
 * getter for the former); zod 4.6.6 has only `issues`. The routes read `.issues` so the
 * same payload survives D6's bump (spec §4.7). Every case here passes on zod 3 already:
 * on zod 3 both names return the same array, so a regression to `.errors` would still be
 * green in this file. The detecting proof is the zod 4.6.6 scratch run (spec gate step 6).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => {
      const headers = opts?.headers ?? new Headers();
      return { body, status: opts?.status ?? 200, headers };
    },
  },
  NextRequest: vi.fn(),
}));

const authMocks = vi.hoisted(() => ({
  initiateLogin: vi.fn(),
  signupUser: vi.fn(),
  verifyEmail: vi.fn(),
}));

vi.mock("@/lib/auth/user", () => ({
  initiateLogin: authMocks.initiateLogin,
  signupUser: authMocks.signupUser,
  verifyEmail: authMocks.verifyEmail,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: vi.fn(async () => ({
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
    cookieDomain: "ebatt.ai",
  })),
  resolveTenantById: vi.fn(async () => ({
    id: "ebatt",
    domain: "ebatt.ai",
    cookieDomain: "ebatt.ai",
  })),
}));

vi.mock("@/lib/lead-pipeline/capture", () => ({
  captureLeadAsync: vi.fn(async () => {}),
}));

vi.unmock("@/lib/rate-limit/rolling-window");
vi.unmock("@/lib/turnstile/verify");

import {
  _resetRollingWindow,
  checkRollingWindow,
} from "@/lib/rate-limit/rolling-window";
import { TERMS_VERSION } from "@/lib/legal/versions";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { POST as verify } from "@/app/api/auth/verify/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const IP = "203.0.113.7";
const SIGNUP_IP_MAX = 1;
const SIGNUP_IP_WINDOW_MS = 60 * 60 * 1000;

interface RouteResponse {
  body: {
    success?: boolean;
    error?: string;
    details?: Array<{ path?: unknown[]; message?: string }>;
  };
  status: number;
  headers: Headers;
}

function makeReq(body: Record<string, unknown>): {
  headers: Headers;
  json: () => Promise<Record<string, unknown>>;
} {
  return {
    headers: new Headers({
      "Content-Type": "application/json",
      Host: "ebatt.ai",
      "cf-connecting-ip": IP,
    }),
    json: async () => body,
  };
}

beforeEach(() => {
  _resetRollingWindow();
  authMocks.initiateLogin.mockReset();
  authMocks.signupUser.mockReset();
  authMocks.verifyEmail.mockReset();
  authMocks.initiateLogin.mockResolvedValue({ success: true });
  authMocks.signupUser.mockResolvedValue({
    success: true,
    requires_verification: true,
  });
  authMocks.verifyEmail.mockResolvedValue({ success: false, error: "nope" });
  // No TURNSTILE_SECRET_KEY, so signup skips Turnstile (Fallback F2) and its
  // one-shot misconfiguration warning is silenced below.
  (globalThis as Record<symbol, unknown>)[CF_CTX] = {
    env: { DB: { prepare: vi.fn() } },
  };
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  vi.restoreAllMocks();
});

describe("auth routes report zod issues under details (EBATT-744)", () => {
  it("login answers 400 with the zod issues in details for a malformed email", async () => {
    const res = (await login(
      makeReq({ email: "not-an-email" }) as never,
    )) as unknown as RouteResponse;

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe("Invalid email address");
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(res.body.details?.[0]?.path).toEqual(["email"]);
    expect(res.body.details?.[0]?.message).toBe("Invalid email format");
    expect(authMocks.initiateLogin).not.toHaveBeenCalled();
  });

  it("signup answers 400 with details and leaves the IP window unconsumed for a malformed email", async () => {
    const res = (await signup(
      makeReq({
        email: "not-an-email",
        first_name: "Probe",
        last_name: "Zod",
        consent: true,
        terms_accepted: true,
        terms_version: TERMS_VERSION,
      }) as never,
    )) as unknown as RouteResponse;

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe("Validation failed");
    expect(res.body.details?.[0]?.path).toEqual(["email"]);
    expect(authMocks.signupUser).not.toHaveBeenCalled();
    expect(
      checkRollingWindow("signup_ip", IP, SIGNUP_IP_MAX, SIGNUP_IP_WINDOW_MS)
        .allowed,
    ).toBe(true);
  });

  it("verify answers 400 with the token message in details for an empty token", async () => {
    const res = (await verify(
      makeReq({ token: "" }) as never,
    )) as unknown as RouteResponse;

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe("Invalid verification token");
    expect(res.body.details?.[0]?.path).toEqual(["token"]);
    expect(res.body.details?.[0]?.message).toBe(
      "Verification token required",
    );
    expect(authMocks.verifyEmail).not.toHaveBeenCalled();
  });

  it("login answers 500, not 400, when the handler throws a non-validation error", async () => {
    authMocks.initiateLogin.mockRejectedValueOnce(new Error("boom"));
    const res = (await login(
      makeReq({ email: "probe@e2e.invalid" }) as never,
    )) as unknown as RouteResponse;

    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Internal server error");
    expect(res.body.details).toBeUndefined();
  });

  it("signup answers 500, not 400, when the handler throws a non-validation error", async () => {
    authMocks.signupUser.mockRejectedValueOnce(new Error("boom"));
    const res = (await signup(
      makeReq({
        email: "probe@e2e.invalid",
        first_name: "Probe",
        last_name: "Zod",
        consent: true,
        terms_accepted: true,
        terms_version: TERMS_VERSION,
      }) as never,
    )) as unknown as RouteResponse;

    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Internal server error");
    expect(res.body.details).toBeUndefined();
  });

  it("verify answers 500, not 400, when the handler throws a non-validation error", async () => {
    authMocks.verifyEmail.mockRejectedValueOnce(new Error("boom"));
    const res = (await verify(
      makeReq({ token: "probe-token" }) as never,
    )) as unknown as RouteResponse;

    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Internal server error");
    expect(res.body.details).toBeUndefined();
  });
});
