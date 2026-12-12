/**
 * Tests for /api/auth/signup guards (EBATT-216 Sprint 3).
 * Verifies: signup_ip 5/hour rate limit, Turnstile token required + verified,
 * disposable email classification still runs, happy-path passes through to signupUser.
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

const signupUserMock = vi.fn();
vi.mock("@/lib/auth/user", () => ({
  signupUser: (...args: unknown[]) => signupUserMock(...args),
}));

vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn(async () => ({
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
  })),
}));

vi.mock("@/lib/lead-pipeline/capture", () => ({
  captureLeadAsync: vi.fn(async () => {}),
}));

vi.unmock("@/lib/rate-limit/rolling-window");
vi.unmock("@/lib/turnstile/verify");
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";
import { TERMS_VERSION } from "@/lib/legal/versions";

const CF_CTX = Symbol.for("__cloudflare-context__");

beforeEach(() => {
  _resetRollingWindow();
  signupUserMock.mockReset();
  signupUserMock.mockResolvedValue({
    success: true,
    requires_verification: true,
  });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = {
    env: {
      DB: { prepare: vi.fn() },
      TURNSTILE_SECRET_KEY: "test-secret",
    },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  vi.restoreAllMocks();
});

function makeReq(
  body: Record<string, unknown>,
  ip = "1.2.3.4",
): { headers: Headers; json: () => Promise<Record<string, unknown>> } {
  const headers = new Headers({
    "Content-Type": "application/json",
    Host: "ebatt.ai",
    "cf-connecting-ip": ip,
  });
  return { headers, json: async () => body };
}

function mockSiteverify(payload: Record<string, unknown>): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async () => new Response(JSON.stringify(payload), { status: 200 }),
  );
}

const validBody = {
  email: "user@example.com",
  first_name: "First",
  last_name: "Last",
  company_name: "Co",
  consent: true,
  terms_accepted: true,
  terms_version: TERMS_VERSION,
  turnstileToken: "cf-test-token",
};

describe("POST /api/auth/signup guards", () => {
  it("returns 400 when turnstileToken is missing and secret is set", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    const { turnstileToken: _t, ...noToken } = validBody;
    const res = await POST(makeReq(noToken) as never);
    expect(res.status).toBe(400);
    expect(signupUserMock).not.toHaveBeenCalled();
  });

  it("returns 403 when Turnstile siteverify fails", async () => {
    mockSiteverify({ success: false, "error-codes": ["invalid-input-response"] });
    const { POST } = await import("@/app/api/auth/signup/route");
    const res = await POST(makeReq(validBody) as never);
    expect(res.status).toBe(403);
    expect(signupUserMock).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After on 6th signup within 1h from same IP", async () => {
    mockSiteverify({ success: true });
    const { POST } = await import("@/app/api/auth/signup/route");
    for (let i = 0; i < 5; i++) {
      const res = await POST(makeReq(validBody) as never);
      expect(res.status).toBe(200);
    }
    const blocked = await POST(makeReq(validBody) as never);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });

  it("returns 400 with a terms_accepted issue and does not call signupUser when the box is unticked", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    const { terms_accepted: _t, ...noTerms } = validBody;
    const res = (await POST(makeReq(noTerms) as never)) as unknown as {
      status: number;
      body: {
        success?: boolean;
        error?: string;
        details?: Array<{ path?: unknown[] }>;
      };
    };
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe("Validation failed");
    expect(res.body.details?.[0]?.path).toEqual(["terms_accepted"]);
    expect(signupUserMock).not.toHaveBeenCalled();
  });

  it("returns 400 with a terms_version issue and does not call signupUser for a stale version", async () => {
    const { POST } = await import("@/app/api/auth/signup/route");
    const res = (await POST(
      makeReq({ ...validBody, terms_version: "terms@0" }) as never,
    )) as unknown as {
      status: number;
      body: {
        success?: boolean;
        error?: string;
        details?: Array<{ path?: unknown[] }>;
      };
    };
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe("Validation failed");
    expect(res.body.details?.[0]?.path).toEqual(["terms_version"]);
    expect(signupUserMock).not.toHaveBeenCalled();
  });

  it("happy-path proceeds to signupUser when RL + Turnstile both pass", async () => {
    mockSiteverify({ success: true });
    const { POST } = await import("@/app/api/auth/signup/route");
    const res = await POST(makeReq(validBody) as never);
    expect(signupUserMock).toHaveBeenCalledOnce();
    expect(res.status).toBe(200);
  });

  it("disposable email still reaches signupUser (pre-existing gate preserved)", async () => {
    mockSiteverify({ success: true });
    signupUserMock.mockResolvedValue({
      success: false,
      error: "Disposable email addresses are not allowed",
    });
    const { POST } = await import("@/app/api/auth/signup/route");
    const res = await POST(
      makeReq({ ...validBody, email: "user@mailinator.com" }) as never,
    );
    expect(signupUserMock).toHaveBeenCalledOnce();
    expect(res.status).toBe(400);
  });
});
