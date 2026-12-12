/**
 * EBATT-714 Sprint 3 (spec §5 Sprint 3 case 8; plan Phase 3.5): GET
 * /api/v1/admin/catalogue/queue.
 *
 * `authenticateRequest` is mocked flat. The queue module is mocked *around* the shipped module
 * (`vi.mock` + `importOriginal`), so `reviewQueueQuerySchema` stays the real one — a flat mock would
 * make it `undefined` and every request a 500.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";
import type { ReviewQueue } from "@/lib/catalogue-review/queue";
import { DISCHARGE_RATES_SET } from "@/lib/catalogue-review/descriptors/batteries";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/catalogue-review/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/catalogue-review/queue")>()),
  getReviewQueue: vi.fn(),
}));

import { GET } from "../route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { getReviewQueue } from "@/lib/catalogue-review/queue";

const mockAuth = vi.mocked(authenticateRequest);
const mockQueue = vi.mocked(getReviewQueue);

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;
const URL_UNDER_TEST = "http://localhost/api/v1/admin/catalogue/queue";

function stubDb(): Record<string, unknown> {
  return { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
}

function cfEnv(env: Record<string, unknown>): void {
  cfGlobal[CF_CONTEXT] = { env };
}

type AuthOptions = {
  role?: "user" | "admin";
  authMethod?: "session" | "api_key";
  operator?: "yes" | "no" | "absent";
};

function authResult(options: AuthOptions = {}): AuthResult {
  const { role = "admin", authMethod = "session", operator = "yes" } = options;
  return {
    success: true,
    context: {
      authMethod,
      userId: "u-op",
      email: "op@example.test",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      ...(operator === "yes" ? { actor: { isOperatorStaff: true } } : operator === "no" ? { actor: { isOperatorStaff: false } } : {}),
    },
    tenant: { id: "ebatt" },
  } as unknown as AuthResult;
}

function stubQueue(overrides: Partial<ReviewQueue> = {}): ReviewQueue {
  return {
    table: "power_components",
    label: "Power components",
    status: "unreviewed",
    columns: [],
    total: 0,
    limit: 50,
    offset: 0,
    brands: [],
    rows: [],
    counts: [],
    actionRowsMax: 25,
    sets: [],
    ...overrides,
  };
}

function request(query: string): NextRequest {
  return new NextRequest(`${URL_UNDER_TEST}${query}`);
}

interface EnvelopeBody {
  success: boolean;
  result?: ReviewQueue;
  error: { type: string; message: string; details?: { issues: Array<{ path: string; message: string }> } };
  metadata?: { standard?: string };
}

function bodyOf(response: Response): Promise<EnvelopeBody> {
  return response.json() as Promise<EnvelopeBody>;
}

beforeEach(() => {
  vi.resetAllMocks();
  mockAuth.mockResolvedValue(authResult());
  mockQueue.mockResolvedValue(stubQueue());
  cfEnv({ DB: stubDb() });
});

afterEach(() => {
  delete cfGlobal[CF_CONTEXT];
  vi.restoreAllMocks();
});

describe("GET /api/v1/admin/catalogue/queue", () => {
  it("should answer 503 when the CF context or DB binding is missing", async () => {
    delete cfGlobal[CF_CONTEXT];
    const noContext = await GET(request("?table=power_components"));
    expect(noContext.status).toBe(503);
    expect((await bodyOf(noContext)).error.type).toBe("internal_error");

    cfEnv({});
    const noDb = await GET(request("?table=power_components"));
    expect(noDb.status).toBe(503);
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it("should return the authentication error on a 401", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await GET(request("?table=power_components"));
    expect(response.status).toBe(401);
    const body = await bodyOf(response);
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.message).toBe("Authentication required");
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it("should refuse a role user, a non-operator admin and an API-key admin", async () => {
    mockAuth.mockResolvedValue(authResult({ role: "user" }));
    const roleUser = await GET(request("?table=power_components"));
    expect(roleUser.status).toBe(403);
    expect((await bodyOf(roleUser)).error.type).toBe("authorization_error");

    for (const operator of ["absent", "no"] as const) {
      mockAuth.mockResolvedValue(authResult({ operator }));
      const nonOperator = await GET(request("?table=power_components"));
      expect(nonOperator.status).toBe(403);
      expect((await bodyOf(nonOperator)).error.message).toBe(OPERATOR_ONLY_ERROR);
    }

    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key" }));
    const apiKey = await GET(request("?table=power_components"));
    expect(apiKey.status).toBe(403);
    expect((await bodyOf(apiKey)).error.message).toContain("signed-in operator session");
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it("should answer 400 with issues for every malformed query", async () => {
    for (const query of [
      "?table=nope",
      "?status=nope&table=power_components",
      "?table=power_components&limit=51",
      "?table=power_components&offset=-1",
      "",
    ]) {
      const response = await GET(request(query));
      expect(response.status).toBe(400);
      const body = await bodyOf(response);
      expect(body.error.type).toBe("validation_error");
      expect(body.error.details?.issues.length ?? 0).toBeGreaterThan(0);
    }
    expect(mockQueue).not.toHaveBeenCalled();
  });

  it("should parse the query, call the read model and return its queue", async () => {
    const expected = stubQueue({ limit: 10, offset: 20 });
    mockQueue.mockResolvedValue(expected);

    const response = await GET(request("?table=power_components&manufacturerId=7&limit=10&offset=20"));

    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    expect(body.result).toEqual(expected);
    expect(body.metadata?.standard).toBe("EBATT-714");
    expect(mockQueue).toHaveBeenCalledWith(expect.anything(), {
      table: "power_components",
      status: "unreviewed",
      manufacturerId: "7",
      limit: 10,
      offset: 20,
    });
  });

  it("should return the table's sets unchanged (EBATT-718 case 6)", async () => {
    const expected = stubQueue({ table: "batteries", sets: [DISCHARGE_RATES_SET] });
    mockQueue.mockResolvedValue(expected);

    const response = await GET(request("?table=batteries"));

    expect(response.status).toBe(200);
    expect((await bodyOf(response)).result).toEqual(expected);
  });

  it("should apply the default status, limit and offset", async () => {
    const response = await GET(request("?table=cabinets"));

    expect(response.status).toBe(200);
    const [db, query] = mockQueue.mock.calls[0];
    expect(db).toBeDefined();
    expect(query.table).toBe("cabinets");
    expect(query.status).toBe("unreviewed");
    expect(query.limit).toBe(50);
    expect(query.offset).toBe(0);
    expect(query.manufacturerId).toBeUndefined();
  });
});
