/**
 * Route tests for POST /api/v1/vendor/statements/verdict (EBATT-884 Sprint 3). Mock boundary:
 * only the vendor-auth resolver and the verdict module; the zod schema, the switch and the
 * response envelope run for real. B5's zero-change 404 is proven here against a mocked module and
 * against real SQLite in `verdicts.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/statements/vendor-auth", () => ({
  resolveStatementVendor: vi.fn(),
}));
vi.mock("@/lib/statements/verdicts", () => ({
  findOwnLine: vi.fn(),
  upsertVerdict: vi.fn(),
}));

import { POST } from "@/app/api/v1/vendor/statements/verdict/route";
import { resolveStatementVendor } from "@/lib/statements/vendor-auth";
import { findOwnLine, upsertVerdict } from "@/lib/statements/verdicts";
import type { StatementLine, StatementVendor } from "@/lib/statements/types";

const mockResolve = vi.mocked(resolveStatementVendor);
const mockFind = vi.mocked(findOwnLine);
const mockUpsert = vi.mocked(upsertVerdict);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

const VENDOR: StatementVendor = { kind: "org", ref: "org_seller", orgId: "org_seller" };

const LINE: StatementLine = {
  quoteKind: "generic",
  quoteRef: "q_accept",
  vendor: VENDOR,
  acceptedAt: "2026-11-10T08:00:00.000Z",
  period: "2026-11",
  currency: "AUD",
  orderValueMinor: 250000,
  feeMinor: 0,
  hasLetter: true,
  verdict: null,
};

function setupCfContext(env: Record<string, unknown> = { DB: mockDb }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

function authenticated(canDecide = true): void {
  mockResolve.mockResolvedValue({
    ok: true,
    principal: { vendor: VENDOR, canDecide, actorRef: "mfr:7" },
  });
}

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/vendor/statements/verdict", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function confirmedBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { quoteKind: "generic", quoteRef: "q_accept", verdict: "confirmed", ...overrides };
}

async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "true");
  setupCfContext();
  authenticated();
  mockFind.mockResolvedValue(LINE);
  mockUpsert.mockResolvedValue({
    verdict: "confirmed",
    reason: null,
    decidedAt: "2026-12-03T10:00:00.000Z",
  });
});

afterEach(() => {
  clearCfContext();
  vi.unstubAllEnvs();
});

describe("POST /api/v1/vendor/statements/verdict", () => {
  it("returns 404 while the switch is off, before auth", async () => {
    vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "false");
    const response = await POST(post(confirmedBody()));
    expect(response.status).toBe(404);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("passes 401 and 404 auth outcomes through", async () => {
    mockResolve.mockResolvedValue({ ok: false, status: 401, error: "Authentication required" });
    expect((await POST(post(confirmedBody()))).status).toBe(401);

    mockResolve.mockResolvedValue({ ok: false, status: 404, error: "Not found" });
    expect((await POST(post(confirmedBody()))).status).toBe(404);
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("refuses a read-only role with 403 before the body is read", async () => {
    authenticated(false);
    const response = await POST(post(confirmedBody()));
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe("Read-only vendor role");
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("rejects malformed bodies with 400 before the ownership lookup", async () => {
    for (const body of [
      "not-json",
      { quoteRef: "q_accept", verdict: "confirmed" },
      { quoteKind: "generic", quoteRef: "q_accept", verdict: "maybe" },
    ]) {
      const response = await POST(post(body));
      expect(response.status).toBe(400);
      expect((await json(response)).error.message).toBe("Invalid request body");
    }
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("rejects a challenge with no, empty or blank reason", async () => {
    for (const reason of [undefined, "", "   "]) {
      const body = confirmedBody({ verdict: "challenged" });
      if (reason !== undefined) body.reason = reason;
      expect((await POST(post(body))).status).toBe(400);
    }
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("rejects a 1,001-character reason and lets a 1,000-character one through", async () => {
    const tooLong = await POST(
      post(confirmedBody({ verdict: "challenged", reason: "x".repeat(1001) })),
    );
    expect(tooLong.status).toBe(400);
    expect(mockFind).not.toHaveBeenCalled();

    const atLimit = await POST(
      post(confirmedBody({ verdict: "challenged", reason: "x".repeat(1000) })),
    );
    expect(atLimit.status).toBe(200);
    expect(mockFind).toHaveBeenCalledTimes(1);
  });

  it("returns 404 when the quote is not the caller's own line", async () => {
    mockFind.mockResolvedValue(null);
    const response = await POST(post(confirmedBody()));
    expect(response.status).toBe(404);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("returns 404 when the guarded write changes no row (B5)", async () => {
    mockUpsert.mockResolvedValue(null);
    const response = await POST(post(confirmedBody()));
    expect(response.status).toBe(404);
  });

  it("stores a confirmation and returns the stored view", async () => {
    const body = await json(await POST(post(confirmedBody())));
    expect(body.success).toBe(true);
    expect(body.result).toEqual({
      quoteKind: "generic",
      quoteRef: "q_accept",
      verdict: "confirmed",
      reason: null,
      decidedAt: "2026-12-03T10:00:00.000Z",
    });
    expect(mockUpsert).toHaveBeenCalledWith(mockDb, LINE, "confirmed", null, "mfr:7");
  });

  it("passes a challenge's raw reason and the acting account to the module", async () => {
    mockUpsert.mockResolvedValue({
      verdict: "challenged",
      reason: "Wrong quantity",
      decidedAt: "2026-12-03T10:00:00.000Z",
    });
    const response = await POST(
      post(confirmedBody({ verdict: "challenged", reason: "  Wrong quantity  " })),
    );
    expect(response.status).toBe(200);
    expect(mockUpsert).toHaveBeenCalledWith(
      mockDb, LINE, "challenged", "  Wrong quantity  ", "mfr:7",
    );
    expect((await json(response)).result.reason).toBe("Wrong quantity");
  });

  it("calls the upsert on a repeat POST rather than short-circuiting", async () => {
    await POST(post(confirmedBody()));
    await POST(post(confirmedBody({ verdict: "challenged", reason: "Changed" })));
    expect(mockUpsert).toHaveBeenCalledTimes(2);
  });

  it("never calls the upsert on a 400, 403 or ownership-404 path", async () => {
    await POST(post("not-json"));
    authenticated(false);
    await POST(post(confirmedBody()));
    authenticated(true);
    mockFind.mockResolvedValue(null);
    await POST(post(confirmedBody()));
    expect(mockUpsert).not.toHaveBeenCalled();
  });
});
