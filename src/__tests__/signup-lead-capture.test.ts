import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock captureLeadAsync before importing the route
const mockCaptureLeadAsync = vi.fn().mockResolvedValue({
  erpnext: { success: true, leadName: "LEAD-001", isNew: true },
  listmonk: { success: false, error: "not configured" },
  webhook: { success: false, error: "not configured" },
});

vi.mock("@/lib/lead-pipeline/capture", () => ({
  captureLeadAsync: (...args: unknown[]) => mockCaptureLeadAsync(...args),
}));

const mockSignupUser = vi.fn();
vi.mock("@/lib/auth/user", () => ({
  signupUser: (...args: unknown[]) => mockSignupUser(...args),
}));

vi.mock("@/lib/auth/types", () => ({
  SignupSchema: {
    parse: (data: unknown) => data,
  },
}));

vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
    fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
    stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
  }),
}));

// Mock CloudFlare context
(globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: {}, RESEND_API_KEY: "test" },
};

// Import after mocks
import { POST } from "@/app/api/auth/signup/route";
import { NextRequest } from "next/server";
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";

function makeRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const VALID_SIGNUP = {
  email: "test@example.com",
  first_name: "Test",
  last_name: "User",
  company_name: "Acme Inc",
  consent: true,
};

describe("Signup → Lead Capture Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Every POST here shares IP "unknown"; without this the 5/hour cap 429s the
    // extra marketing_consent cases below.
    _resetRollingWindow();
  });

  it("should call captureLeadAsync on successful signup", async () => {
    mockSignupUser.mockResolvedValueOnce({
      success: true,
      requires_verification: true,
    });

    const response = await POST(makeRequest(VALID_SIGNUP));
    const data = await response.json();

    expect(data.success).toBe(true);

    // Wait for the fire-and-forget promise
    await new Promise((r) => setTimeout(r, 10));

    expect(mockCaptureLeadAsync).toHaveBeenCalledWith({
      email: "test@example.com",
      fullName: "Test User",
      company: "Acme Inc",
      calculatorType: "ieee-485",
      consent: false,
    });
  });

  it("should NOT call captureLeadAsync on signup failure", async () => {
    mockSignupUser.mockResolvedValueOnce({
      success: false,
      error: "Email already registered",
    });

    const response = await POST(makeRequest(VALID_SIGNUP));
    const data = await response.json();

    expect(data.success).toBe(false);
    expect(mockCaptureLeadAsync).not.toHaveBeenCalled();
  });

  it("should return signup success even if captureLeadAsync fails", async () => {
    mockSignupUser.mockResolvedValueOnce({
      success: true,
      requires_verification: true,
    });
    mockCaptureLeadAsync.mockRejectedValueOnce(new Error("pipeline crash"));

    const response = await POST(makeRequest(VALID_SIGNUP));
    const data = await response.json();

    // Signup still succeeds — captureLeadAsync failure is swallowed by .catch()
    expect(data.success).toBe(true);
  });

  it("should map signup data correctly to LeadCaptureInput", async () => {
    mockSignupUser.mockResolvedValueOnce({
      success: true,
      requires_verification: true,
    });

    await POST(makeRequest({
      email: "jane@corp.com",
      first_name: "Jane",
      last_name: "Doe",
      consent: true,
    }));

    await new Promise((r) => setTimeout(r, 10));

    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "jane@corp.com",
        fullName: "Jane Doe",
        company: undefined,
        calculatorType: "ieee-485",
        consent: false,
      }),
    );
  });

  it("should pass consent: true when the marketing box is ticked", async () => {
    mockSignupUser.mockResolvedValueOnce({
      success: true,
      requires_verification: true,
    });

    await POST(makeRequest({ ...VALID_SIGNUP, marketing_consent: true }));

    await new Promise((r) => setTimeout(r, 10));

    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "test@example.com",
        calculatorType: "ieee-485",
        consent: true,
      }),
    );
  });

  it("should pass consent: false when the marketing box is explicitly unticked", async () => {
    mockSignupUser.mockResolvedValueOnce({
      success: true,
      requires_verification: true,
    });

    await POST(makeRequest({ ...VALID_SIGNUP, marketing_consent: false }));

    await new Promise((r) => setTimeout(r, 10));

    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "test@example.com",
        calculatorType: "ieee-485",
        consent: false,
      }),
    );
  });
});

const CF_CTX = Symbol.for("__cloudflare-context__");
const SIGNUP_SUCCESS_BODY = {
  success: true,
  requires_verification: true,
  message: "Account created successfully. Please check your email for verification instructions.",
};

describe("Signup → lead capture outlives the response (#1388)", () => {
  const globals = globalThis as Record<symbol, unknown>;
  let original: unknown;
  let waitUntil: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    // The real 5/hour/IP limiter: every POST in this file records a hit for IP "unknown".
    _resetRollingWindow();
    original = globals[CF_CTX];
    waitUntil = vi.fn();
    globals[CF_CTX] = { env: { DB: {}, RESEND_API_KEY: "test" }, ctx: { waitUntil } };
    mockSignupUser.mockResolvedValueOnce({ success: true, requires_verification: true });
  });

  afterEach(() => {
    globals[CF_CTX] = original;
    mockSignupUser.mockReset();
    vi.restoreAllMocks();
  });

  it("schedules captureLeadAsync through ctx.waitUntil and returns the unchanged response", async () => {
    const response = await POST(makeRequest(VALID_SIGNUP));

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual(SIGNUP_SUCCESS_BODY);
    expect(mockCaptureLeadAsync).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(waitUntil.mock.calls[0][0]).toBeInstanceOf(Promise);
  });

  it("returns before the pipeline settles: the capture is never awaited inline", async () => {
    mockCaptureLeadAsync.mockReturnValueOnce(new Promise(() => {}));

    const response = await POST(makeRequest(VALID_SIGNUP));

    expect(await response.json()).toStrictEqual(SIGNUP_SUCCESS_BODY);
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it("hands waitUntil a promise that settles even when the pipeline rejects", async () => {
    mockCaptureLeadAsync.mockRejectedValueOnce(new Error("pipeline crash"));

    const response = await POST(makeRequest(VALID_SIGNUP));

    expect(await response.json()).toStrictEqual(SIGNUP_SUCCESS_BODY);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
  });

  it("keeps the response when waitUntil throws, logging only the event and error class", async () => {
    waitUntil.mockImplementation(() => { throw new Error("context closed"); });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await POST(makeRequest(VALID_SIGNUP));

    expect(await response.json()).toStrictEqual(SIGNUP_SUCCESS_BODY);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toStrictEqual({
      event: "signup_lead_capture_waituntil_failed",
      code: "Error",
    });
  });

  it("returns the same response with no execution context (fire-and-forget)", async () => {
    globals[CF_CTX] = { env: { DB: {}, RESEND_API_KEY: "test" } };

    const response = await POST(makeRequest(VALID_SIGNUP));

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual(SIGNUP_SUCCESS_BODY);
    expect(mockCaptureLeadAsync).toHaveBeenCalledTimes(1);
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("schedules nothing when account creation fails", async () => {
    mockSignupUser.mockReset();
    mockSignupUser.mockResolvedValueOnce({ success: false, error: "Email already registered" });

    const response = await POST(makeRequest(VALID_SIGNUP));

    expect(response.status).toBe(400);
    expect(mockCaptureLeadAsync).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });
});
