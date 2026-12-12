/**
 * Route tests for GET /api/v1/vendor/statements (EBATT-884 Sprint 3). Mock boundary: only the
 * vendor-auth resolver and the two line readers; the switch, the period helpers and the response
 * envelope run for real. The module owns isolation; this suite proves the route forwards the
 * vendor and merges verdicts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/statements/vendor-auth", () => ({
  resolveStatementVendor: vi.fn(),
}));
vi.mock("@/lib/statements/lines", () => ({
  linesForVendor: vi.fn(),
  verdictsForVendor: vi.fn(),
}));
vi.mock("@/lib/statements/charge-entries", () => ({
  statementEntriesEnabled: vi.fn(),
  statementForVendor: vi.fn(),
}));

import { GET } from "@/app/api/v1/vendor/statements/route";
import { resolveStatementVendor } from "@/lib/statements/vendor-auth";
import { linesForVendor, verdictsForVendor } from "@/lib/statements/lines";
import {
  statementEntriesEnabled,
  statementForVendor,
} from "@/lib/statements/charge-entries";
import type {
  StatementEntry, StatementLine, StatementVendor,
} from "@/lib/statements/types";

const mockResolve = vi.mocked(resolveStatementVendor);
const mockLines = vi.mocked(linesForVendor);
const mockVerdicts = vi.mocked(verdictsForVendor);
const mockEnabled = vi.mocked(statementEntriesEnabled);
const mockStatement = vi.mocked(statementForVendor);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

const VENDOR: StatementVendor = { kind: "org", ref: "org_seller", orgId: "org_seller" };

function setupCfContext(env: Record<string, unknown> = { DB: mockDb }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

function authenticated(vendor: StatementVendor = VENDOR): void {
  mockResolve.mockResolvedValue({
    ok: true,
    principal: { vendor, canDecide: true, actorRef: "u_seller" },
  });
}

function line(overrides: Partial<StatementLine> = {}): StatementLine {
  return {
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
    ...overrides,
  };
}

function get(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/v1/vendor/statements${query}`, { method: "GET" });
}

async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "true");
  setupCfContext();
  authenticated();
  mockLines.mockResolvedValue([]);
  mockVerdicts.mockResolvedValue(new Map());
  mockEnabled.mockResolvedValue(false);
});

afterEach(() => {
  clearCfContext();
  vi.unstubAllEnvs();
});

describe("GET /api/v1/vendor/statements", () => {
  it("returns 404 while the switch is off, before auth or any read", async () => {
    vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "false");
    const response = await GET(get());
    expect(response.status).toBe(404);
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockLines).not.toHaveBeenCalled();
    expect(mockVerdicts).not.toHaveBeenCalled();
  });

  it("passes an unauthenticated outcome through as 401", async () => {
    mockResolve.mockResolvedValue({ ok: false, status: 401, error: "Authentication required" });
    const response = await GET(get());
    expect(response.status).toBe(401);
    expect((await json(response)).error.type).toBe("authentication_error");
    expect(mockLines).not.toHaveBeenCalled();
  });

  it("passes a signed-in user with no acting organisation through as 404", async () => {
    mockResolve.mockResolvedValue({ ok: false, status: 404, error: "Not found" });
    const response = await GET(get());
    expect(response.status).toBe(404);
    expect(mockLines).not.toHaveBeenCalled();
  });

  it("defaults to the last complete month and reads lines and verdicts together (B6)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    try {
      const response = await GET(get());
      expect(response.status).toBe(200);
      expect(mockLines).toHaveBeenCalledWith(mockDb, VENDOR, "2026-11");
      expect(mockVerdicts).toHaveBeenCalledWith(mockDb, VENDOR, "2026-11");
      expect((await json(response)).result.period).toBe("2026-11");
    } finally {
      vi.useRealTimers();
    }
  });

  it("honours a valid period and rejects a malformed one without reading", async () => {
    const good = await GET(get("?period=2026-11"));
    expect(good.status).toBe(200);
    expect(mockLines).toHaveBeenCalledWith(mockDb, VENDOR, "2026-11");
    expect(mockVerdicts).toHaveBeenCalledWith(mockDb, VENDOR, "2026-11");
    mockLines.mockClear();
    mockVerdicts.mockClear();

    const bad = await GET(get("?period=2026-13"));
    expect(bad.status).toBe(400);
    expect((await json(bad)).error.message).toBe("period must be YYYY-MM");
    expect(mockLines).not.toHaveBeenCalled();
    expect(mockVerdicts).not.toHaveBeenCalled();
  });

  it("merges a stored verdict onto its line and leaves the others null", async () => {
    mockLines.mockResolvedValue([
      line(),
      line({ quoteKind: "legacy", quoteRef: "req_1", orderValueMinor: 123450 }),
    ]);
    mockVerdicts.mockResolvedValue(
      new Map([
        [
          "generic:q_accept",
          { verdict: "confirmed" as const, reason: null, decidedAt: "2026-12-01T00:00:00Z" },
        ],
      ]),
    );

    const body = await json(await GET(get("?period=2026-11")));
    expect(body.result.lines).toHaveLength(2);
    expect(body.result.lines[0].verdict.verdict).toBe("confirmed");
    expect(body.result.lines[1].verdict).toBeNull();
  });

  it("returns an empty line list for a vendor with nothing in the period", async () => {
    const body = await json(await GET(get("?period=2026-11")));
    expect(body.result.lines).toEqual([]);
  });

  it("returns 503 before auth when the DB binding is missing", async () => {
    setupCfContext({});
    const response = await GET(get("?period=2026-11"));
    expect(response.status).toBe(503);
    expect(mockResolve).not.toHaveBeenCalled();
  });
});

function entry(overrides: Partial<StatementEntry> = {}): StatementEntry {
  const base: StatementEntry = {
    kind: "charge_received",
    chargeId: "ec_1",
    at: "2026-11-05T00:00:00.000Z",
    period: "2026-11",
    currency: "AUD",
    amountMinor: 123456,
    feeMinor: 0,
  };
  return { ...base, ...overrides } as StatementEntry;
}

const STORED_VERDICT = {
  verdict: "confirmed" as const, reason: null, decidedAt: "2026-12-01T00:00:00Z",
};

describe("GET /api/v1/vendor/statements — the engineering-charge ledger (EBATT-907)", () => {
  it("15: with the gate false returns exactly the shipped { period, lines } result", async () => {
    mockLines.mockResolvedValue([line()]);
    mockVerdicts.mockResolvedValue(new Map([["generic:q_accept", STORED_VERDICT]]));

    const body = await json(await GET(get("?period=2026-11")));

    expect(Object.keys(body.result)).toEqual(["period", "lines"]);
    expect(body.result).toEqual({
      period: "2026-11",
      lines: [{ ...line(), verdict: STORED_VERDICT }],
    });
    expect(body.result.entries).toBeUndefined();
    expect(body.result.totals).toBeUndefined();
    expect(mockStatement).not.toHaveBeenCalled();
  });

  it("16: with the gate true returns the extended result and keeps verdicts", async () => {
    mockEnabled.mockResolvedValue(true);
    const storedLine = { ...line(), verdict: STORED_VERDICT };
    const entries = [entry()];
    const totals = [{ currency: "AUD", netMinor: 550000 }];
    mockStatement.mockResolvedValue({ lines: [storedLine], entries, totals });

    const body = await json(await GET(get("?period=2026-11")));

    expect(mockStatement).toHaveBeenCalledWith(mockDb, VENDOR, "2026-11");
    expect(mockLines).not.toHaveBeenCalled();
    expect(body.result).toEqual({
      period: "2026-11", lines: [storedLine], entries, totals,
    });
    expect(body.result.lines[0].verdict.verdict).toBe("confirmed");
  });

  it("17: checks the switch, DB, auth and period before the gate", async () => {
    vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "false");
    expect((await GET(get())).status).toBe(404);
    expect(mockEnabled).not.toHaveBeenCalled();
    vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "true");

    setupCfContext({});
    expect((await GET(get())).status).toBe(503);
    expect(mockEnabled).not.toHaveBeenCalled();
    setupCfContext();

    mockResolve.mockResolvedValue({ ok: false, status: 401, error: "Authentication required" });
    expect((await GET(get())).status).toBe(401);
    expect(mockEnabled).not.toHaveBeenCalled();

    mockResolve.mockResolvedValue({ ok: false, status: 404, error: "Not found" });
    expect((await GET(get())).status).toBe(404);
    expect(mockEnabled).not.toHaveBeenCalled();

    authenticated();
    expect((await GET(get("?period=2026-13"))).status).toBe(400);
    expect(mockEnabled).not.toHaveBeenCalled();
    expect(mockStatement).not.toHaveBeenCalled();

    expect((await GET(get("?period=2026-11"))).status).toBe(200);
    expect(mockEnabled).toHaveBeenCalledTimes(1);
  });

  it("18: carries no email address or org_u_ id and only documented entry fields", async () => {
    mockEnabled.mockResolvedValue(true);
    mockStatement.mockResolvedValue({
      lines: [line()],
      entries: [
        entry(),
        entry({
          kind: "charge_credited", chargeId: "ec_1", quoteRef: "q_accept", amountMinor: -123456,
        }),
      ],
      totals: [{ currency: "AUD", netMinor: 550000 }],
    });

    const body = await json(await GET(get("?period=2026-11")));
    const serialised = JSON.stringify(body);

    expect(serialised).not.toContain("@");
    expect(serialised).not.toContain("org_u_");
    expect(Object.keys(body.result.entries[0]).sort()).toEqual([
      "amountMinor", "at", "chargeId", "currency", "feeMinor", "kind", "period",
    ]);
    expect(Object.keys(body.result.entries[1]).sort()).toEqual([
      "amountMinor", "at", "chargeId", "currency", "feeMinor", "kind", "period", "quoteRef",
    ]);
  });
});
