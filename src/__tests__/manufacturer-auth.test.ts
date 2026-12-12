import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createManufacturerSession,
  getManufacturerSession,
  destroyManufacturerSession,
  createManufacturerSessionCookie,
  clearManufacturerSessionCookie,
  extractManufacturerSessionId,
  MFR_SESSION_CONFIG,
} from "@/lib/manufacturer-auth/session";
import {
  initiateManufacturerLogin,
  completeManufacturerLogin,
} from "@/lib/manufacturer-auth/magic-link";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import {
  generateManufacturerMagicLinkHTML,
  generateManufacturerMagicLinkText,
} from "@/lib/manufacturer-auth/email-templates";

// --- D1 mock helpers ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

function createMockRequest(cookies?: string, userAgent?: string): Request {
  const headers: Record<string, string> = {};
  if (cookies) headers["Cookie"] = cookies;
  if (userAgent) headers["user-agent"] = userAgent;
  headers["cf-connecting-ip"] = "1.2.3.4";
  return new Request("https://ebatt.ai/test", { headers });
}

// --- Test data ---

const TEST_USER_ID = "mfr-user-abc-123";
const TEST_MANUFACTURER_ID = 42;
const TEST_EMAIL = "sales@acmebatteries.com";

const MOCK_SESSION_ROW = {
  session_id: "a".repeat(64),
  manufacturer_user_id: TEST_USER_ID,
  session_expires_at: Math.floor(Date.now() / 1000) + 86400,
  session_last_accessed: Math.floor(Date.now() / 1000),
  session_user_agent: "Mozilla/5.0",
  session_ip_address: "1.2.3.4",
  session_is_active: 1,
  session_created_at: Math.floor(Date.now() / 1000) - 3600,
  user_id: TEST_USER_ID,
  manufacturer_id: TEST_MANUFACTURER_ID,
  email: TEST_EMAIL,
  first_name: "Alice",
  last_name: "Smith",
  role: "sales_rep",
  email_verified: 1,
  last_login: Math.floor(Date.now() / 1000),
  account_status: "active",
  verification_token: null,
  verification_expires: null,
  user_created_at: Math.floor(Date.now() / 1000) - 86400,
  user_updated_at: Math.floor(Date.now() / 1000),
};

// --- Session CRUD tests ---

describe("Manufacturer Session CRUD", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.restoreAllMocks();
  });

  it("should create session with valid 64-char hex ID", async () => {
    db.mockRun.mockResolvedValue({ success: true });
    const request = createMockRequest(undefined, "TestAgent");
    const session = await createManufacturerSession(
      TEST_USER_ID,
      request,
      { DB: db.db as any },
    );

    expect(session.id).toHaveLength(64);
    expect(session.id).toMatch(/^[0-9a-f]{64}$/);
    expect(session.manufacturerUserId).toBe(TEST_USER_ID);
    expect(session.isActive).toBe(true);
    expect(session.userAgent).toBe("TestAgent");
    expect(session.ipAddress).toBe("1.2.3.4");
    expect(db.db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO manufacturer_sessions"),
    );
  });

  it("should set session expiry to 30 days from now", async () => {
    db.mockRun.mockResolvedValue({ success: true });
    const request = createMockRequest();
    const now = Math.floor(Date.now() / 1000);
    const session = await createManufacturerSession(
      TEST_USER_ID,
      request,
      { DB: db.db as any },
    );

    const expectedExpiry = now + 30 * 24 * 60 * 60;
    expect(Math.abs(session.expiresAt - expectedExpiry)).toBeLessThan(2);
  });

  it("should return user and session for active session", async () => {
    db.mockFirst.mockResolvedValue(MOCK_SESSION_ROW);
    db.mockRun.mockResolvedValue({ success: true });

    const result = await getManufacturerSession("a".repeat(64), {
      DB: db.db as any,
    });

    expect(result).not.toBeNull();
    expect(result!.user.id).toBe(TEST_USER_ID);
    expect(result!.user.email).toBe(TEST_EMAIL);
    expect(result!.user.manufacturerId).toBe(TEST_MANUFACTURER_ID);
    expect(result!.session.id).toBe("a".repeat(64));
  });

  it("should return null for expired or inactive session", async () => {
    db.mockFirst.mockResolvedValue(null);

    const result = await getManufacturerSession("expired-session", {
      DB: db.db as any,
    });

    expect(result).toBeNull();
  });

  it("should return null for suspended account", async () => {
    db.mockFirst.mockResolvedValue({
      ...MOCK_SESSION_ROW,
      account_status: "suspended",
    });

    const result = await getManufacturerSession("a".repeat(64), {
      DB: db.db as any,
    });

    expect(result).toBeNull();
  });

  it("should return null for empty session ID", async () => {
    const result = await getManufacturerSession("", {
      DB: db.db as any,
    });

    expect(result).toBeNull();
    expect(db.db.prepare).not.toHaveBeenCalled();
  });

  it("should set is_active = 0 on destroy", async () => {
    db.mockRun.mockResolvedValue({ success: true });

    await destroyManufacturerSession("session-to-destroy", {
      DB: db.db as any,
    });

    expect(db.db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE manufacturer_sessions SET is_active = 0"),
    );
    expect(db.mockBind).toHaveBeenCalledWith("session-to-destroy");
  });
});

// --- Cookie tests ---

describe("Manufacturer Session Cookies", () => {
  it("should create cookie with correct name and path", () => {
    const cookie = createManufacturerSessionCookie("test-session-id");

    expect(cookie).toContain("ebatt_mfr_session=test-session-id");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toContain("Path=/manufacturer/");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("SameSite=Strict");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
  });

  it("should set Max-Age to 30 days in seconds", () => {
    const cookie = createManufacturerSessionCookie("x");
    const expectedMaxAge = 30 * 24 * 60 * 60;
    expect(cookie).toContain(`Max-Age=${expectedMaxAge}`);
  });

  it("should clear cookie with Max-Age=0", () => {
    const cookie = clearManufacturerSessionCookie();

    expect(cookie).toContain("ebatt_mfr_session=");
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toContain("Path=/manufacturer/");
  });

  it("should extract ebatt_mfr_session cookie value", () => {
    const request = createMockRequest(
      "ebatt_session=engineer123; ebatt_mfr_session=mfr456",
    );

    const sessionId = extractManufacturerSessionId(request);
    expect(sessionId).toBe("mfr456");
  });

  it("should ignore ebatt_session cookie", () => {
    const request = createMockRequest("ebatt_session=engineer123");

    const sessionId = extractManufacturerSessionId(request);
    expect(sessionId).toBeNull();
  });

  it("should return null when no cookies present", () => {
    const request = createMockRequest();

    const sessionId = extractManufacturerSessionId(request);
    expect(sessionId).toBeNull();
  });
});

// --- Magic link tests ---

describe("Manufacturer Magic Link", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.restoreAllMocks();
  });

  it("should set token and expires on manufacturer_users for valid email", async () => {
    db.mockFirst.mockResolvedValue({
      id: TEST_USER_ID,
      first_name: "Alice",
      account_status: "active",
    });
    db.mockRun.mockResolvedValue({ success: true });

    const result = await initiateManufacturerLogin(TEST_EMAIL, {
      DB: db.db as any,
    });

    expect(result).not.toBeNull();
    expect(result!.token).toHaveLength(64);
    expect(result!.token).toMatch(/^[0-9a-f]{64}$/);
    expect(result!.firstName).toBe("Alice");
    expect(db.db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE manufacturer_users"),
    );
  });

  it("should return null for nonexistent email", async () => {
    db.mockFirst.mockResolvedValue(null);

    const result = await initiateManufacturerLogin(
      "nobody@example.com",
      { DB: db.db as any },
    );

    expect(result).toBeNull();
  });

  it("should create session for valid token via completeManufacturerLogin", async () => {
    // First call: find user by token
    db.mockFirst.mockResolvedValueOnce({
      id: TEST_USER_ID,
      manufacturer_id: TEST_MANUFACTURER_ID,
      email: TEST_EMAIL,
      first_name: "Alice",
      last_name: "Smith",
      role: "sales_rep",
      account_status: "active",
    });
    // Subsequent calls for UPDATE + INSERT
    db.mockRun.mockResolvedValue({ success: true });

    const request = createMockRequest();
    const result = await completeManufacturerLogin("valid-token", request, {
      DB: db.db as any,
    });

    expect(result).not.toBeNull();
    expect(result!.auth.manufacturerId).toBe(TEST_MANUFACTURER_ID);
    expect(result!.auth.email).toBe(TEST_EMAIL);
    expect(result!.sessionId).toHaveLength(64);
  });

  it("should return null for expired or invalid token", async () => {
    db.mockFirst.mockResolvedValue(null);

    const request = createMockRequest();
    const result = await completeManufacturerLogin("expired-token", request, {
      DB: db.db as any,
    });

    expect(result).toBeNull();
  });
});

// --- Auth middleware tests ---

describe("Manufacturer Auth Middleware", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    vi.restoreAllMocks();
  });

  it("should extract session from ebatt_mfr_session cookie", async () => {
    db.mockFirst.mockResolvedValue(MOCK_SESSION_ROW);
    db.mockRun.mockResolvedValue({ success: true });

    const request = createMockRequest(
      `ebatt_mfr_session=${"a".repeat(64)}`,
    );

    const result = await authenticateManufacturerRequest(request, {
      DB: db.db as any,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.manufacturerId).toBe(TEST_MANUFACTURER_ID);
      expect(result.context.email).toBe(TEST_EMAIL);
      expect(result.context.role).toBe("sales_rep");
    }
  });

  it("should ignore ebatt_session cookie (engineer auth)", async () => {
    const request = createMockRequest(
      "ebatt_session=engineer-session-id",
    );

    const result = await authenticateManufacturerRequest(request, {
      DB: db.db as any,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
    }
  });

  it("should return 401 for missing cookie", async () => {
    const request = createMockRequest();

    const result = await authenticateManufacturerRequest(request, {
      DB: db.db as any,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
      expect(result.error).toContain("Manufacturer authentication required");
    }
  });

  it("should return 401 for invalid session ID", async () => {
    db.mockFirst.mockResolvedValue(null);

    const request = createMockRequest(
      "ebatt_mfr_session=invalid-session",
    );

    const result = await authenticateManufacturerRequest(request, {
      DB: db.db as any,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
      expect(result.error).toContain("Invalid or expired");
    }
  });
});

// --- Email template tests ---

describe("Manufacturer Email Templates", () => {
  it("should generate HTML with manufacturer portal branding", () => {
    const html = generateManufacturerMagicLinkHTML({
      firstName: "Alice",
      loginUrl: "https://ebatt.ai/manufacturer/login?token=abc123",
    });

    expect(html).toContain("Manufacturer Portal");
    expect(html).toContain("Hello, Alice!");
    expect(html).toContain("token=abc123");
    expect(html).toContain("15 minutes");
  });

  it("should handle null firstName gracefully", () => {
    const html = generateManufacturerMagicLinkHTML({
      firstName: null,
      loginUrl: "https://ebatt.ai/manufacturer/login?token=abc",
    });

    expect(html).toContain("Hello!");
    expect(html).not.toContain("null");
  });

  it("should generate plain text with login URL", () => {
    const text = generateManufacturerMagicLinkText({
      firstName: "Bob",
      loginUrl: "https://ebatt.ai/manufacturer/login?token=xyz",
    });

    expect(text).toContain("Hello, Bob!");
    expect(text).toContain("token=xyz");
    expect(text).toContain("15 minutes");
  });
});

// --- Config constant tests ---

describe("MFR_SESSION_CONFIG", () => {
  it("should have correct cookie name per spec", () => {
    expect(MFR_SESSION_CONFIG.COOKIE_NAME).toBe("ebatt_mfr_session");
  });

  it("should have correct cookie path per spec", () => {
    expect(MFR_SESSION_CONFIG.COOKIE_PATH).toBe("/");
  });

  it("should use SameSite=Lax for cross-site magic-link compatibility", () => {
    expect(MFR_SESSION_CONFIG.SAME_SITE).toBe("Lax");
  });

  it("should have 30-day session TTL per config.json", () => {
    expect(MFR_SESSION_CONFIG.SESSION_TTL_DAYS).toBe(30);
  });

  it("should have 15-minute magic link TTL per config.json", () => {
    expect(MFR_SESSION_CONFIG.MAGIC_LINK_TTL_MINUTES).toBe(15);
  });
});
