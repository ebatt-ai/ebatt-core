/**
 * Tests for POST /api/v1/feedback route.
 * Tests auth gating, validation, rate limiting, the success path and (EBATT-969 Sprint 1) the
 * submit-time publication into public_issues.
 *
 * The publish cases run the real F04 pipeline (redactor, term loader, classifier, upsert) over
 * `migrations/*public-issues.sql` on `node:sqlite`, because a shape-only D1 fake would let the term
 * batch pass vacuously (pipeline lesson "trap 8"). Uses vi.resetModules() + dynamic import to reset
 * the in-memory rate limiter.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";

const probeState = vi.hoisted(() => ({
  rowAtResponse: null as boolean | null,
  checkRow: null as (() => boolean) | null,
}));

// Mock next/server
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
  NextRequest: vi.fn(),
}));

// Mock build-version
vi.mock("@/lib/build-version", () => ({
  BUILD_VERSION: "test-version",
}));

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock GitHub issue creation only; publish.ts needs the real buildLabels/resolveFeedbackRepository.
const mockCreateIssue = vi.fn();
vi.mock("@/lib/feedback/github-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/feedback/github-client")>();
  return { ...actual, createGitHubIssue: (...args: unknown[]) => mockCreateIssue(...args) };
});

// Case 8: record whether the public row exists when the response envelope is built.
vi.mock("@/lib/api/response", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/response")>();
  return {
    ...actual,
    apiSuccess: (
      result: unknown,
      opts: { standard: string; requestId?: string; responseTimeMs?: number; status?: number },
    ) => {
      probeState.rowAtResponse = probeState.checkRow?.() ?? null;
      return actual.apiSuccess(result, opts);
    },
  };
});

// Mock screenshot storage
const mockUploadScreenshot = vi.fn();
vi.mock("@/lib/feedback/screenshot-storage", () => ({
  uploadScreenshot: (...args: unknown[]) => mockUploadScreenshot(...args),
}));

const VALID_BODY = {
  type: "bug",
  title: "Calculator shows wrong result",
  description: "When I enter 48V system voltage, the capacity calculation returns NaN.",
  priority: "high",
  category: "calculator",
  pageUrl: "https://ebatt.ai/tools/ieee485",
  userAgent: "Mozilla/5.0 Test",
  publicNoticeAccepted: true,
};

const TICKED_BODY = VALID_BODY;

const NO_TICK_BODY = (() => {
  const { publicNoticeAccepted, ...rest } = VALID_BODY;
  void publicNoticeAccepted;
  return rest;
})();

const SOURCE_ROW =
  "('E', 'ebatt-ai', 'ebatt-feedback', 'E', '2026-06-01T00:00:00Z', 1, NULL)";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
/** The public-issues migration, located by suffix so a renumber is a rename. */
function migration(suffix: string): string {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
}

const sql = migration("public-issues");

interface Prepared {
  readonly sql: string;
  bind(...values: unknown[]): Prepared;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** A D1Database-shaped adapter over `node:sqlite` whose batch returns each statement's rows. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Prepared => {
    let args: unknown[] = [];
    const sqlite = handle.prepare(query) as unknown as {
      all: (...values: unknown[]) => Row[];
      run: (...values: unknown[]) => unknown;
    };
    const prepared: Prepared = {
      sql: query,
      bind: (...values: unknown[]) => {
        args = values;
        return prepared;
      },
      all: async () => ({
        results: sqlite.all(...args).map((row) => ({ ...row })),
        success: true,
        meta: {},
      }),
      first: async () => {
        const row = sqlite.all(...args)[0];
        return row ? { ...row } : null;
      },
      run: async () => {
        sqlite.run(...args);
        return { results: [], success: true, meta: {} };
      },
    };
    return prepared;
  };
  return {
    prepare,
    dump: async () => new ArrayBuffer(0),
    exec: async () => ({ count: 0, duration: 0 }),
    batch: async (statements: Prepared[]) => Promise.all(statements.map((statement) => statement.all())),
  } as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;
let testUserId = 0;

function rows(query: string, ...args: unknown[]): Row[] {
  const statement = handle.prepare(query) as unknown as {
    all: (...values: unknown[]) => Row[];
  };
  return statement.all(...args).map((row) => ({ ...row }));
}

const rowFor = (ref: string): Row | undefined =>
  rows("SELECT * FROM public_issues WHERE ref = ?", ref)[0];

const countRows = (query = "SELECT COUNT(*) AS n FROM public_issues"): number =>
  Number(rows(query)[0]?.n);

function setEnvDb(value: D1Database | null): void {
  (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: value },
  };
}

function makeRequest(body: unknown): { json: () => Promise<unknown>; headers: Headers } {
  return {
    json: () => Promise.resolve(body),
    headers: new Headers(),
  };
}

describe("POST /api/v1/feedback", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    testUserId++;

    // Default: authenticated user — unique userId per test to avoid rate limit collisions
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: `user-${testUserId}`, email: "test@ebatt.ai", authMethod: "session", tenantId: "ebatt", rateLimitTier: "free" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai" },
    });

    // Default: GitHub succeeds
    mockCreateIssue.mockResolvedValue({
      success: true,
      issueNumber: 42,
      issueUrl: "https://github.com/ebatt-ai/ebatt/issues/42",
    });

    // Default: screenshot upload succeeds (EBATT-861: returns the R2 key, not a public URL)
    mockUploadScreenshot.mockResolvedValue({
      success: true,
      key: "screenshots/abc.png",
    });

    // EBATT-969: the real migration plus the three minimal name tables loadRedactionTerms reads.
    handle = openSqlite(":memory:");
    handle.exec(sql);
    handle.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT)");
    handle.exec("CREATE TABLE organisations (id TEXT PRIMARY KEY, name TEXT)");
    handle.exec("CREATE TABLE manufacturers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)");
    handle.exec(`INSERT INTO public_issue_sources
      (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
      VALUES ${SOURCE_ROW}`);
    db = adapter(handle);
    setEnvDb(db);
    probeState.rowAtResponse = null;
    probeState.checkRow = () => countRows() > 0;

    vi.stubEnv("GITHUB_FEEDBACK_OWNER", "ebatt-ai");
    vi.stubEnv("GITHUB_FEEDBACK_REPO", "ebatt-feedback");

    // Mock process.env for Resend
    process.env.RESEND_API_KEY = "";
  });

  afterEach(() => {
    handle.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function callPOST(body: unknown): Promise<{ body: Record<string, unknown>; status: number }> {
    const { POST } = await import("@/app/api/v1/feedback/route");
    const req = makeRequest(body);
    return POST(req as unknown as import("next/server").NextRequest) as unknown as { body: Record<string, unknown>; status: number };
  }

  function resultOf(res: { body: Record<string, unknown> }): Record<string, unknown> {
    return res.body.result as Record<string, unknown>;
  }

  it("should reject unauthenticated requests", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Auth required", status: 401 });
    const res = await callPOST(VALID_BODY);
    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty("success", false);
  });

  it("should reject invalid JSON", async () => {
    const { POST } = await import("@/app/api/v1/feedback/route");
    const req = {
      json: () => Promise.reject(new Error("Invalid JSON")),
      headers: new Headers(),
    };
    const res = await POST(req as unknown as import("next/server").NextRequest) as unknown as { body: Record<string, unknown>; status: number };
    expect(res.status).toBe(400);
  });

  it("should reject invalid body (missing title)", async () => {
    const { title, ...noTitle } = VALID_BODY;
    void title;
    const res = await callPOST(noTitle);
    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty("success", false);
  });

  it("should reject invalid type", async () => {
    const res = await callPOST({ ...VALID_BODY, type: "question" });
    expect(res.status).toBe(400);
  });

  it("should reject short title", async () => {
    const res = await callPOST({ ...VALID_BODY, title: "Bug" });
    expect(res.status).toBe(400);
  });

  it("should accept valid bug report and create GitHub Issue", async () => {
    const res = await callPOST(VALID_BODY);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("success", true);
    const result = resultOf(res);
    expect(result.githubIssue).toEqual({
      number: 42,
      url: "https://github.com/ebatt-ai/ebatt/issues/42",
    });
    expect(mockCreateIssue).toHaveBeenCalledWith(
      expect.objectContaining({ type: "bug", title: "Calculator shows wrong result" }),
      "test@ebatt.ai",
      undefined, // no screenshot
    );
    // Sprint 2: a ticked body publishes at submit time.
    expect(result.publicRef).toBe("E-42");
    expect(result.listed).toBe(true);
  });

  it("should upload screenshot when provided and pass the admin route link", async () => {
    const body = { ...VALID_BODY, screenshotBase64: "data:image/png;base64,abc=" };
    const res = await callPOST(body);
    expect(res.status).toBe(200);
    expect(mockUploadScreenshot).toHaveBeenCalled();
    const result = resultOf(res);
    expect(result.screenshotUploaded).toBe(true);
    // EBATT-861: the issue links to the authenticated admin route, not a public bucket URL.
    expect(mockCreateIssue).toHaveBeenCalledWith(
      expect.anything(),
      "test@ebatt.ai",
      expect.stringMatching(
        /^https:\/\/ebatt\.ai\/api\/v1\/admin\/feedback\/screenshots\/[a-f0-9]{24}$/,
      ),
    );
  });

  it("should still create issue if screenshot upload fails", async () => {
    mockUploadScreenshot.mockResolvedValue({ success: false, error: "R2 error" });
    const body = { ...VALID_BODY, screenshotBase64: "data:image/png;base64,abc=" };
    const res = await callPOST(body);
    expect(res.status).toBe(200);
    expect(mockCreateIssue).toHaveBeenCalled();
    // A failed upload must not leak a screenshot link into the issue.
    expect(mockCreateIssue.mock.calls[0][2]).toBeUndefined();
    const result = resultOf(res);
    expect(result.screenshotUploaded).toBe(false);
  });

  it("should succeed even if GitHub Issue creation fails", async () => {
    mockCreateIssue.mockResolvedValue({ success: false, error: "PAT expired" });
    const res = await callPOST(TICKED_BODY);
    expect(res.status).toBe(200);
    const result = resultOf(res);
    expect(result.githubIssue).toBeNull();
    expect(result.publicRef).toBeNull();
    expect(countRows()).toBe(0);
  });

  it("should accept all valid categories", async () => {
    const categories = [
      "calculator", "battery-data", "ai-assistant", "room-layout",
      "battery-search", "authentication", "payments", "pdf-reports", "other",
    ];
    // Use unique userId per iteration to avoid rate limit within this test
    for (let i = 0; i < categories.length; i++) {
      mockAuth.mockResolvedValue({
        success: true,
        context: { userId: `category-test-${i}`, email: "test@ebatt.ai", authMethod: "session", tenantId: "ebatt", rateLimitTier: "free" },
        tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai" },
      });
      const res = await callPOST({ ...VALID_BODY, category: categories[i] });
      expect(res.status).toBe(200);
    }
  });

  it("should accept suggestion type", async () => {
    const res = await callPOST({ ...VALID_BODY, type: "suggestion" });
    expect(res.status).toBe(200);
  });

  it("should enforce rate limit after 3 submissions", async () => {
    // Use a fixed userId for this test
    const fixedUserId = "rate-limit-test-user";
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: fixedUserId, email: "test@ebatt.ai", authMethod: "session", tenantId: "ebatt", rateLimitTier: "free" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai" },
    });

    // First 3 should succeed
    for (let i = 0; i < 3; i++) {
      const res = await callPOST(VALID_BODY);
      expect(res.status).toBe(200);
    }

    // 4th should be rate-limited
    const res = await callPOST(VALID_BODY);
    expect(res.status).toBe(429);
  });

  // EBATT-969 Sprint 1 case 7: a ticked clean submission writes and lists one row.
  it("7: a ticked clean submission returns the ref and writes the shown in-app row", async () => {
    const res = await callPOST(TICKED_BODY);

    expect(res.status).toBe(200);
    const result = resultOf(res);
    expect(result.publicRef).toBe("E-42");
    expect(result.listed).toBe(true);

    const row = rowFor("E-42");
    expect(row).toBeDefined();
    expect(row).toMatchObject({
      source: "E",
      issue_number: 42,
      kind: "fault",
      origin: "in-app",
      area: "calculator",
      state: "Not yet reviewed",
      visibility: "shown",
      title_public: "Calculator shows wrong result",
      detail_public: "When I enter 48V system voltage, the capacity calculation returns NaN.",
    });
  });

  // EBATT-969 Sprint 1 case 8: the row exists before apiSuccess builds the response.
  it("8: publishes before the response is built and returns the publisher's values", async () => {
    const res = await callPOST(TICKED_BODY);

    expect(probeState.rowAtResponse).toBe(true);
    expect(resultOf(res).publicRef).toBe("E-42");
    expect(resultOf(res).listed).toBe(true);
  });

  // EBATT-969 Sprint 2 case 9: the tick is required, so a no-tick body is a validation error.
  it("9: a body without the tick returns 400 and writes no row", async () => {
    const res = await callPOST(NO_TICK_BODY);

    expect(res.status).toBe(400);
    expect((res.body.error as Record<string, unknown>).type).toBe("validation_error");
    expect(mockCreateIssue).not.toHaveBeenCalled();
    expect(countRows()).toBe(0);
  });

  // EBATT-969 Sprint 1 case 10: contact detail or an abuse term holds the title.
  it("10: an email or a seeded abuse term in the title is held and redacted", async () => {
    const emailTitle = "Broken for ra969.reporter@example.test";
    let res = await callPOST({ ...TICKED_BODY, title: emailTitle });

    expect(res.status).toBe(200);
    expect(resultOf(res).listed).toBe(false);
    let row = rowFor("E-42");
    expect(row?.visibility).toBe("held_filter");
    expect(String(row?.title_public)).toContain("[removed]");
    expect(String(row?.title_public)).not.toContain("ra969.reporter@example.test");

    handle.exec("INSERT INTO redaction_terms (term, kind) VALUES ('gribblefrot', 'abuse')");
    res = await callPOST({ ...TICKED_BODY, title: "gribblefrot breaks the form" });

    expect(res.status).toBe(200);
    expect(resultOf(res).listed).toBe(false);
    row = rowFor("E-42");
    expect(row?.visibility).toBe("held_filter");
    expect(row?.title_public).toBe("[removed] breaks the form");
  });

  // EBATT-969 Sprint 1 case 11: a security keyword in the description holds the row.
  it("11: a description with a security keyword is held_security and not listed", async () => {
    const res = await callPOST({
      ...TICKED_BODY,
      description: "The login form accepts any password without checking it.",
    });

    expect(res.status).toBe(200);
    expect(resultOf(res).listed).toBe(false);
    expect(rowFor("E-42")?.visibility).toBe("held_security");
  });

  // EBATT-969 Sprint 1 case 12: no notice date keeps detail NULL but still lists the row.
  it("12: a NULL notice_live_at stores no detail and still lists the row", async () => {
    handle.exec("UPDATE public_issue_sources SET notice_live_at = NULL WHERE source = 'E'");

    const res = await callPOST(TICKED_BODY);

    expect(res.status).toBe(200);
    expect(resultOf(res).listed).toBe(true);
    const row = rowFor("E-42");
    expect(row?.detail_public).toBeNull();
    expect(row?.title_public).toBe("Calculator shows wrong result");
  });

  // EBATT-969 Sprint 1 case 13: with no source row for the repository nothing is written.
  it("13: no source row returns null/false and writes nothing", async () => {
    handle.exec("DELETE FROM public_issue_sources");

    const res = await callPOST(TICKED_BODY);

    expect(res.status).toBe(200);
    expect(resultOf(res).publicRef).toBeNull();
    expect(resultOf(res).listed).toBe(false);
    expect(countRows()).toBe(0);
  });

  // EBATT-969 Sprint 1 case 14: the hide line is present only when a ref exists.
  it("14: the operator email carries the canonical hide line only when a row was written", async () => {
    process.env.RESEND_API_KEY = "test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));

    await callPOST(TICKED_BODY);
    const withRef = String((fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined)?.body);
    expect(withRef).toContain(
      "Hide from the public list: https://ebatt.ai/api/v1/admin/public-issues/E-42/hide",
    );

    // A ticked body with no ref this time: the second GitHub call fails once, so the route still
    // sends the email but has no row to hide.
    mockCreateIssue.mockResolvedValueOnce({ success: false, error: "PAT expired" });
    await callPOST(TICKED_BODY);
    const withoutRef = String((fetchSpy.mock.calls[1]?.[1] as RequestInit | undefined)?.body);
    expect(withoutRef).not.toContain("Hide from the public list:");
  });

  it("14b: a publisher failure keeps 200 null/false and logs no personal data", async () => {
    const failingDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw new Error("d1 unavailable");
          },
        }),
      }),
    } as unknown as D1Database;
    setEnvDb(failingDb);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await callPOST(TICKED_BODY);

    expect(res.status).toBe(200);
    expect(resultOf(res).publicRef).toBeNull();
    expect(resultOf(res).listed).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const line = String(errorSpy.mock.calls[0]?.[0]);
    expect(line).toContain('"event":"feedback_publish_error"');
    expect(line).not.toContain(VALID_BODY.title);
    expect(line).not.toContain(VALID_BODY.description);
    expect(line).not.toContain("test@ebatt.ai");
    expect(line).not.toContain(VALID_BODY.pageUrl);
  });
});
