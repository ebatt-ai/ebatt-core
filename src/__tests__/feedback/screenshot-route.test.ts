/**
 * EBATT-861 Sprint 1 — GET /api/v1/admin/feedback/screenshots/[feedbackId].
 * Order under test: 503 missing DB binding → 401 anonymous → 403 role hierarchy →
 * 403 operator staff → 400 malformed id (before R2) → 404 missing object → 200 PNG.
 * Only `authenticateRequest` is mocked; the platform guard, the envelope and the
 * feedback-bucket accessor run real against a mocked R2 binding.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const DB = { prepare: vi.fn() };
const mockBucket = { get: vi.fn() };

const FEEDBACK_ID = "861e000000000000000000ab";
const PNG_BYTES = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};
const NON_OPERATOR_ACTOR = { ...OPERATOR_ACTOR, isOperatorStaff: false };

function authSuccess(role: string, actor = OPERATOR_ACTOR) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "admin-7",
      email: "admin@example.com",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      actor,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure() {
  return {
    success: false,
    error: "Authentication required",
    status: 401,
  };
}

function setEnv(env: Record<string, unknown>) {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env };
}

function seededObject() {
  const body = new Response(PNG_BYTES).body;
  return {
    key: `screenshots/${FEEDBACK_ID}.png`,
    size: PNG_BYTES.byteLength,
    body,
    text: async () => "",
    arrayBuffer: async () => PNG_BYTES.buffer,
  };
}

async function callGet(feedbackId: string = FEEDBACK_ID): Promise<Response> {
  const { GET } = await import(
    "@/app/api/v1/admin/feedback/screenshots/[feedbackId]/route"
  );
  const url = `https://ebatt.ai/api/v1/admin/feedback/screenshots/${feedbackId}`;
  return GET(new NextRequest(url), {
    params: Promise.resolve({ feedbackId }),
  });
}

beforeEach(() => {
  setEnv({ DB, FEEDBACK_SCREENSHOTS: mockBucket });
  mockBucket.get.mockResolvedValue(seededObject());
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("GET /api/v1/admin/feedback/screenshots/[feedbackId]", () => {
  it("should return 503 when the DB binding is missing, before auth", async () => {
    setEnv({ FEEDBACK_SCREENSHOTS: mockBucket });

    const res = await callGet();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockBucket.get).not.toHaveBeenCalled();
  });

  it("should return 401 for an anonymous request", async () => {
    mockAuth.mockResolvedValue(authFailure());

    const res = await callGet();
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(mockBucket.get).not.toHaveBeenCalled();
  });

  it("should return 403 for a signed-in non-admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));

    const res = await callGet();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(mockBucket.get).not.toHaveBeenCalled();
  });

  it("should return 403 with the operator-only message for an admin outside operator staff", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin", NON_OPERATOR_ACTOR));

    const res = await callGet();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockBucket.get).not.toHaveBeenCalled();
  });

  it("should stream the PNG for an operator admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));

    const res = await callGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toContain(
      `filename="${FEEDBACK_ID}.png"`,
    );
    expect(res.headers.get("cache-control")).toContain("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG_BYTES);
    expect(mockBucket.get).toHaveBeenCalledWith(
      `screenshots/${FEEDBACK_ID}.png`,
    );
  });

  it("should return 404 when the object is missing", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockBucket.get.mockResolvedValue(null);

    const res = await callGet();
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
  });

  it("should return 400 for a malformed id before reading R2", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));

    const res = await callGet("not-a-feedback-id");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.type).toBe("validation_error");
    expect(mockBucket.get).not.toHaveBeenCalled();
  });
});
