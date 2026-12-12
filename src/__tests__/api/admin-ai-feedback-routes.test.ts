/**
 * Tests for the EBATT-480 Sprint 3 admin AI-feedback read routes:
 *   GET /api/v1/admin/ai-feedback           (list)
 *   GET /api/v1/admin/ai-feedback/aggregate (aggregate)
 *
 * Auth matrix (401 / 403 user / 200 admin / 200 super_admin), the missing-DB
 * 503 guard, the 500 catch, paging clamps, lenient filter parsing, and the
 * session-derived tenant.
 *
 * `@/lib/api/authorization` is deliberately NOT mocked — `requireRole` stays
 * real and roles are driven through the mocked `context.role`, so the 403 and
 * super_admin cases exercise the actual ROLE_HIERARCHY rather than a stub.
 * Mirrors src/__tests__/api/admin-expert-requests-route.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock the Sprint 1-2 query layer so the 401/403 cases can assert it was never
// reached — that is the disclosure assertion, not a spy detail.
const mockList = vi.fn();
const mockAggregate = vi.fn();
// The constants are re-declared here because the export route imports them from
// this same (mocked) module — omit them and `pageSize` arrives `undefined`.
vi.mock("@/lib/ai/admin-feedback-queries", () => ({
  listAdminFeedback: (...args: unknown[]) => mockList(...args),
  aggregateAdminFeedback: (...args: unknown[]) => mockAggregate(...args),
  AGGREGATE_ROW_CAP: 10_000,
  LIST_TEXT_LIMITS: { answer: 500, question: 200 },
  FULL_TEXT_LIMITS: {
    answer: Number.POSITIVE_INFINITY,
    question: Number.POSITIVE_INFINITY,
  },
}));

// Transitive deps of auth-middleware.
vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

function authSuccess(role: string) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "admin@example.com",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure(status: 401 | 403 = 401) {
  return {
    success: false,
    error: status === 401 ? "Authentication required" : "Forbidden",
    status,
  };
}

function emptyPage() {
  return { rows: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } };
}

function emptyAggregate() {
  return {
    byWeek: [],
    byQualifier: [],
    byModel: [],
    byManufacturer: [],
    totals: { up: 0, down: 0, rows: 0 },
    truncated: false,
  };
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

async function callList(searchParams = ""): Promise<Response> {
  const { GET } = await import("@/app/api/v1/admin/ai-feedback/route");
  const url = `https://ebatt.ai/api/v1/admin/ai-feedback${searchParams ? `?${searchParams}` : ""}`;
  return GET(new NextRequest(url, { method: "GET" }));
}

async function callExport(searchParams = ""): Promise<Response> {
  const { GET } = await import("@/app/api/v1/admin/ai-feedback/export/route");
  const url = `https://ebatt.ai/api/v1/admin/ai-feedback/export${searchParams ? `?${searchParams}` : ""}`;
  return GET(new NextRequest(url, { method: "GET" }));
}

async function callAggregate(searchParams = ""): Promise<Response> {
  const { GET } = await import("@/app/api/v1/admin/ai-feedback/aggregate/route");
  const url = `https://ebatt.ai/api/v1/admin/ai-feedback/aggregate${searchParams ? `?${searchParams}` : ""}`;
  return GET(new NextRequest(url, { method: "GET" }));
}

describe("GET /api/v1/admin/ai-feedback", () => {
  it("returns 401 for an unauthenticated request and never calls the query", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callList();
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("returns 403 for a user-role caller and never calls the query", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));
    const res = await callList();
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authorization_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("returns 200 with rows + pagination and the EBATT-480 envelope for an admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue({
      rows: [
        {
          id: "fb-1",
          threadId: "th-1",
          messageId: "m-1",
          vote: 1,
          qualifier: "great",
          comment: null,
          modelId: "claude-sonnet-5",
          manufacturers: [],
          createdAt: 1_750_000_000,
          updatedAt: 1_750_000_000,
          answerText: "answer",
          questionText: "question",
        },
      ],
      pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });

    const res = await callList();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.rows).toHaveLength(1);
    expect(data.result.pagination.total).toBe(1);
    expect(data.metadata.standard).toBe("EBATT-480");
  });

  it("returns 200 for a super_admin (real ROLE_HIERARCHY admits it)", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockList.mockResolvedValue(emptyPage());
    const res = await callList();
    expect(res.status).toBe(200);
  });

  it("returns 503 without naming the binding when env.DB is missing", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];
    const res = await callList();
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error.type).toBe("internal_error");
    expect(data.error.message).not.toContain("DB");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it.each([
    ["pageSize=5000", 1, 100],
    ["pageSize=0", 1, 1],
    ["page=-3", 1, 20],
    ["page=2&pageSize=50", 2, 50],
    ["page=abc&pageSize=abc", 1, 20],
  ])("clamps %s to page=%i pageSize=%i", async (query, page, pageSize) => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(emptyPage());
    await callList(query);
    expect(mockList).toHaveBeenLastCalledWith(
      expect.anything(),
      "ebatt",
      page,
      pageSize,
      expect.anything(),
    );
  });

  it("drops unknown vote/qualifier values with 200, and keeps valid ones", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(emptyPage());

    const res = await callList("vote=0&qualifier=bogus");
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenLastCalledWith(expect.anything(), "ebatt", 1, 20, {
      from: undefined,
      to: undefined,
      vote: undefined,
      qualifier: undefined,
      manufacturer: undefined,
    });

    await callList("vote=abc");
    expect(mockList.mock.calls.at(-1)?.[4]).toMatchObject({ vote: undefined });

    await callList("vote=-1&qualifier=wrong_numbers&from=100&to=200&manufacturer=Shoto");
    expect(mockList).toHaveBeenLastCalledWith(expect.anything(), "ebatt", 1, 20, {
      from: 100,
      to: 200,
      vote: -1,
      qualifier: "wrong_numbers",
      manufacturer: "Shoto",
    });
  });

  it("uses the session tenant and ignores a tenantId query param", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(emptyPage());
    await callList("tenantId=other-tenant");
    expect(mockList).toHaveBeenLastCalledWith(
      expect.anything(),
      "ebatt",
      1,
      20,
      expect.anything(),
    );
  });

  it("returns 500 (not an unhandled rejection) when the query throws, disclosing no rows", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockRejectedValue(new Error("no such table: ai_message_feedback"));
    const res = await callList();
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error.type).toBe("internal_error");
    expect(data.error.message).toBe("An unexpected error occurred");
  });
});

describe("GET /api/v1/admin/ai-feedback/aggregate", () => {
  it("returns 401 for an unauthenticated request and never calls the query", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callAggregate();
    expect(res.status).toBe(401);
    expect(mockAggregate).not.toHaveBeenCalled();
  });

  it("returns 403 for a user-role caller and never calls the query", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));
    const res = await callAggregate();
    expect(res.status).toBe(403);
    expect(mockAggregate).not.toHaveBeenCalled();
  });

  it("returns 200 with the aggregate passed through unchanged for an admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockAggregate.mockResolvedValue({
      ...emptyAggregate(),
      totals: { up: 3, down: 1, rows: 4 },
      truncated: true,
    });
    const res = await callAggregate();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.totals).toEqual({ up: 3, down: 1, rows: 4 });
    expect(data.result.truncated).toBe(true);
    expect(data.result.byManufacturer).toEqual([]);
    expect(data.metadata.standard).toBe("EBATT-480");
  });

  it("returns 200 for a super_admin (real ROLE_HIERARCHY admits it)", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockAggregate.mockResolvedValue(emptyAggregate());
    const res = await callAggregate();
    expect(res.status).toBe(200);
  });

  it("returns 503 when env.DB is missing", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];
    const res = await callAggregate();
    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("uses the session tenant and forwards the same parsed filters as the list route", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockAggregate.mockResolvedValue(emptyAggregate());
    await callAggregate("tenantId=other-tenant&vote=1&qualifier=unsafe");
    expect(mockAggregate).toHaveBeenLastCalledWith(expect.anything(), "ebatt", {
      from: undefined,
      to: undefined,
      vote: 1,
      qualifier: "unsafe",
      manufacturer: undefined,
    });
  });

  it("returns 500 when the aggregate query throws", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockAggregate.mockRejectedValue(new Error("boom"));
    const res = await callAggregate();
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error.type).toBe("internal_error");
  });
});

const CSV_HEADER_LINE =
  "created_at_iso,vote,qualifier,model_id,manufacturers,thread_id,message_id,question,answer,comment";

function exportRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "fb-1",
    threadId: "th-1",
    messageId: "m-1",
    vote: 1,
    qualifier: "great",
    comment: null,
    modelId: "claude-sonnet-5",
    manufacturers: [],
    createdAt: 1_750_000_000,
    updatedAt: 1_750_000_000,
    answerText: "answer",
    questionText: "question",
    ...overrides,
  };
}

function exportPage(rows: unknown[], total = rows.length) {
  return { rows, pagination: { page: 1, pageSize: 10_000, total, totalPages: 1 } };
}

describe("GET /api/v1/admin/ai-feedback/export", () => {
  it.each([
    [401, authFailure(401), "authentication_error"],
    [403, authSuccess("user"), "authorization_error"],
  ])("returns a JSON %i, never a CSV, and never calls the query", async (
    status,
    auth,
    errorType,
  ) => {
    mockAuth.mockResolvedValue(auth);
    const res = await callExport();
    expect(res.status).toBe(status);
    expect(res.headers.get("Content-Type")).not.toContain("text/csv");
    const data = await res.json();
    expect(data.error.type).toBe(errorType);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("returns a text/csv attachment with a dated filename for an admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(exportPage([exportRow()]));
    const res = await callExport();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    // Shape, not a fixed date — a literal date would rot at midnight UTC.
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="ebatt-ai-feedback-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("emits the spec §4.3 header line first, in order", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(exportPage([exportRow()]));
    const body = await (await callExport()).text();
    expect(body.split("\n")[0]).toBe(CSV_HEADER_LINE);
  });

  it("quotes a comment containing a comma, a quote and a newline, doubling the quote", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(
      exportPage([exportRow({ comment: 'a,b "q"\nsecond' })]),
    );
    const body = await (await callExport()).text();
    expect(body).toContain('"a,b ""q""\nsecond"');
  });

  it("renders vote as up/down and manufacturers as a semicolon list", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(
      exportPage([
        exportRow({ vote: 1, manufacturers: ["A", "B"] }),
        exportRow({ vote: -1, manufacturers: [] }),
      ]),
    );
    const [, up, down] = (await (await callExport()).text()).split("\n");
    // `A; B` is semicolon-joined, so it holds no comma and is correctly left
    // unquoted — quoting is only required for , " \n \r.
    expect(up.split(",")).toEqual(
      expect.arrayContaining(["up", "A; B"]),
    );
    // Empty manufacturers is an empty field — never `[]` or `null`.
    expect(down).toContain(",down,");
    expect(down).not.toMatch(/\[\]|null/);
  });

  it("asks the query for full text and passes a 900-char answer through unclipped", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(
      exportPage([exportRow({ answerText: "a".repeat(900) })]),
    );
    const body = await (await callExport()).text();
    expect(body).toContain("a".repeat(900));
    expect(mockList).toHaveBeenLastCalledWith(
      expect.anything(),
      "ebatt",
      1,
      10_000,
      expect.anything(),
      { answer: Number.POSITIVE_INFINITY, question: Number.POSITIVE_INFINITY },
    );
    // The query module is MOCKED here, so this proves only that the route
    // requested full text and did not clip on its own. The untruncation itself
    // is proven in src/__tests__/ai/admin-feedback-queries.test.ts (Q-1/Q-2).
  });

  it.each([
    [10_001, "10001"],
    [10_000, null],
    [5, null],
  ])("sets X-Export-Truncated only above the cap (total=%i)", async (total, header) => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(exportPage([exportRow()], total));
    const res = await callExport();
    expect(res.headers.get("X-Export-Truncated")).toBe(header);
  });

  it("returns 200 with just the header line when there are no rows", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(exportPage([]));
    const res = await callExport();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(`${CSV_HEADER_LINE}\n`);
  });

  it("uses the session tenant and ignores a tenantId query param", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockResolvedValue(exportPage([]));
    await callExport("tenantId=other-tenant&vote=-1");
    expect(mockList).toHaveBeenLastCalledWith(
      expect.anything(),
      "ebatt",
      1,
      10_000,
      expect.objectContaining({ vote: -1 }),
      expect.anything(),
    );
  });

  it("returns 503 when env.DB is missing and 500 when the query throws", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ];
    expect((await callExport()).status).toBe(503);

    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] = { env: { DB: mockDb } };
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockList.mockRejectedValue(new Error("no such table: ai_message_feedback"));
    const res = await callExport();
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toBe("An unexpected error occurred");
  });
});
