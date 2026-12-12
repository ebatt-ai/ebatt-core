/**
 * EBATT-232 / ADR-011: starter-credit grant on manufacturer approval.
 *
 * Covers the 8 cases enumerated in docs/agent-comms/EBATT-232/SPEC.md §10:
 *   1. first approval grants 3 credits
 *   2. second approval (idempotent) does not grant a second time
 *   3. no-op approval (changes===0) does not attempt to grant
 *   4. rejected-then-approved still grants exactly once
 *   5. grant SQL failure does not regress the approve response
 *   6. concurrent approval is atomic
 *   7. atomic deduct path still works on a freshly-granted balance (FR-6 regression)
 *   8. non-admin caller never reaches grant code
 *
 * EBATT-677 Sprint 5 extends this file with the OD-14 seeding window (cases 9–14). The clock is
 * pinned past `seeding.endsOn` for the original 8 cases, so their `3` expectations are unchanged.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// The approve route imports `@/lib/credits/seeding-window`, which is `server-only`.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/manufacturer-auth/registration-queries", () => ({
  approveRegistration: vi.fn(),
  getManufacturerUser: vi.fn(),
}));

vi.mock("@/lib/manufacturer-auth/magic-link", () => ({
  initiateManufacturerLogin: vi.fn(),
}));

vi.mock("@/lib/manufacturer-auth/registration-emails", () => ({
  sendRegistrationApprovalEmail: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  approveRegistration,
  getManufacturerUser,
} from "@/lib/manufacturer-auth/registration-queries";
import { initiateManufacturerLogin } from "@/lib/manufacturer-auth/magic-link";
import { sendRegistrationApprovalEmail } from "@/lib/manufacturer-auth/registration-emails";
import { unlockVendorLead } from "@/lib/vendor-listings/leads-write-queries";
import { ACTIVE_PUBLISHERS_SQL } from "@/lib/credits/seeding-window";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockApprove = approveRegistration as ReturnType<typeof vi.fn>;
const mockGetUser = getManufacturerUser as ReturnType<typeof vi.fn>;
const mockMagicLink = initiateManufacturerLogin as ReturnType<typeof vi.fn>;
const mockApprovalEmail = sendRegistrationApprovalEmail as ReturnType<typeof vi.fn>;

const adminContext = {
  authMethod: "session" as const,
  userId: "u-admin-1",
  email: "admin@ebatt.ai",
  tenantId: "ebatt",
  role: "admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: {
    org: null, membershipRole: null, projectAccess: null,
    canSeeCost: false, capabilities: [], isOperatorStaff: true,
  },
};

const userContext = { ...adminContext, userId: "u-user-1", role: "user" as const };

const tenant = {
  id: "ebatt",
  domain: "ebatt.ai",
  corsOrigin: "https://ebatt.ai",
};

interface CreditRow {
  id: number;
  user_id: string;
  credit_type: string;
  credits_granted: number;
  credits_used: number;
  credits_remaining: number;
  expires: number;
  expiry_date: string | null;
  tenant_id: string;
}

interface VendorLeadRowRecord {
  id: string;
  vendor_id: number;
  unlocked_at: number | null;
}

interface DbState {
  credits: CreditRow[];
  vendorLeads: VendorLeadRowRecord[];
  nextCreditId: number;
  /** Force the grant INSERT to throw (test 5). */
  failGrantInsert?: boolean;
  /** Answer for ACTIVE_PUBLISHERS_SQL (OD-14, cases 9–14). */
  activePublishers: number;
  /** Force the active-publisher COUNT to throw (case 12). */
  failCount?: boolean;
  /** Every prepare() SQL text, so a leg can prove the COUNT was skipped (case 13). */
  sqlSeen: string[];
}

function makeDbState(): DbState {
  return { credits: [], vendorLeads: [], nextCreditId: 1, activePublishers: 0, sqlSeen: [] };
}

/**
 * Statement-level mock that recognises:
 *  - the grant INSERT (`INSERT INTO credits` with `WHERE NOT EXISTS`)
 *  - the deduct lookup (`SELECT id, credits_remaining FROM credits`)
 *  - the deduct UPDATE (`UPDATE credits SET credits_used`)
 *  - the lead lookup (`SELECT * FROM vendor_leads WHERE id`)
 *  - the lead unlock UPDATE (`UPDATE vendor_leads SET unlocked_at`)
 * Anything else returns the inert default (null first/all, changes:0 run).
 */
function makeDb(state: DbState) {
  return {
    prepare: (sql: string) => {
      state.sqlSeen.push(sql);
      let bound: unknown[] = [];
      const stmt = {
        bind: (...args: unknown[]) => {
          bound = args;
          return stmt;
        },
        first: async <T = unknown>() => {
          if (sql === ACTIVE_PUBLISHERS_SQL) {
            if (state.failCount) throw new Error("D1_ERROR: simulated count failure");
            return { count: state.activePublishers } as T;
          }
          if (
            sql.includes("SELECT id, credits_remaining") &&
            sql.includes("FROM credits")
          ) {
            const [userId, cost] = bound as [string, number];
            const row = state.credits.find(
              (c) => c.user_id === userId && c.credits_remaining >= cost,
            );
            if (!row) return null as T | null;
            return { id: row.id, credits_remaining: row.credits_remaining } as T;
          }
          if (sql.includes("SELECT * FROM vendor_leads WHERE id")) {
            const [leadId] = bound as [string];
            const row = state.vendorLeads.find((l) => l.id === leadId);
            return (row ? { ...row } : null) as T | null;
          }
          return null as T | null;
        },
        all: async () => ({ results: [] }),
        run: async () => {
          if (
            sql.includes("INSERT INTO credits") &&
            sql.includes("WHERE NOT EXISTS")
          ) {
            if (state.failGrantInsert) {
              throw new Error("D1_ERROR: simulated insert failure");
            }
            const [userId, granted, remaining, tenantId, userIdGuard] =
              bound as [string, number, number, string, string];
            // Sanity-check parameter ordering matches §FR-3.
            if (userId !== userIdGuard) {
              throw new Error(
                "grant SQL: param 1 (user_id) must equal param 5 (user_id-for-subquery)",
              );
            }
            const exists = state.credits.some(
              (c) => c.user_id === userId && c.credit_type === "promotional",
            );
            if (exists) {
              return { success: true, meta: { changes: 0 } };
            }
            state.credits.push({
              id: state.nextCreditId++,
              user_id: userId,
              credit_type: "promotional",
              credits_granted: granted,
              credits_used: 0,
              credits_remaining: remaining,
              expires: 0,
              expiry_date: null,
              tenant_id: tenantId,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (
            sql.includes("UPDATE credits") &&
            sql.includes("credits_used = credits_used")
          ) {
            const [used, remDelta, rowId, minRem] = bound as [
              number,
              number,
              number,
              number,
            ];
            const row = state.credits.find((c) => c.id === rowId);
            if (!row || row.credits_remaining < minRem) {
              return { success: true, meta: { changes: 0 } };
            }
            row.credits_used += used;
            row.credits_remaining -= remDelta;
            return { success: true, meta: { changes: 1 } };
          }
          if (
            sql.includes("UPDATE vendor_leads") &&
            sql.includes("unlocked_at = unixepoch()")
          ) {
            const [leadId] = bound as [string];
            const row = state.vendorLeads.find((l) => l.id === leadId);
            if (!row || row.unlocked_at !== null) {
              return { success: true, meta: { changes: 0 } };
            }
            row.unlocked_at = Math.floor(Date.now() / 1000);
            return { success: true, meta: { changes: 1 } };
          }
          // Everything else (initiateManufacturerLogin updates, etc.) is mocked
          // upstream — return an inert success so any stray .run() is harmless.
          return { success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
}

let dbState: DbState;
let logSpy: ReturnType<typeof vi.spyOn>;
let errSpy: ReturnType<typeof vi.spyOn>;

function setCloudflareContext(state: DbState) {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: makeDb(state), RESEND_API_KEY: "test-key" },
  };
}

function buildRequest(id: number) {
  return new NextRequest(
    `https://ebatt.ai/api/v1/admin/manufacturers/${id}/approve`,
    { method: "POST" },
  );
}

function findGrantLogs() {
  return logSpy.mock.calls
    .map((c: unknown[]) => c[0])
    .filter(
      (s: unknown): s is string =>
        typeof s === "string" && s.includes("vendor_starter_grant"),
    )
    .map((s: string) => JSON.parse(s));
}

beforeEach(() => {
  vi.clearAllMocks();
  // The OD-14 window is closed by date for the original 8 cases (endsOn 2027-03-31).
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-04-01T00:00:00Z"));
  dbState = makeDbState();
  setCloudflareContext(dbState);
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  // Default-happy mocks; individual tests override as needed.
  mockAuth.mockResolvedValue({ success: true, context: adminContext, tenant });
  mockApprove.mockResolvedValue({ changes: 1 });
  mockGetUser.mockResolvedValue({
    email: "vendor@example.com",
    companyName: "Acme Vendor",
  });
  mockMagicLink.mockResolvedValue({ token: "tok-1", firstName: "Vendor" });
  mockApprovalEmail.mockResolvedValue({ success: true });
});

afterEach(() => {
  vi.useRealTimers();
  logSpy.mockRestore();
  errSpy.mockRestore();
});

describe("EBATT-232: starter-credit grant on manufacturer approval", () => {
  it("(1) first approval grants 3 credits", async () => {
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ manufacturerId: 42, status: "active" });

    expect(dbState.credits).toHaveLength(1);
    expect(dbState.credits[0]).toMatchObject({
      user_id: "42",
      credit_type: "promotional",
      credits_granted: 3,
      credits_remaining: 3,
      credits_used: 0,
      expires: 0,
      expiry_date: null,
      tenant_id: "default",
    });

    const grants = findGrantLogs();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      event: "vendor_starter_grant",
      manufacturerId: 42,
      granted: true,
      amount: 3,
    });
    expect(grants[0].requestId).toEqual(expect.any(String));
  });

  it("(2) second approval (idempotent) does not grant a second time", async () => {
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    // First approval primes the credits row.
    await POST(buildRequest(42), { params: Promise.resolve({ id: "42" }) });
    expect(dbState.credits).toHaveLength(1);

    // Second approval — same manufacturer.
    logSpy.mockClear();
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.credits).toHaveLength(1);

    const grants = findGrantLogs();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      event: "vendor_starter_grant",
      manufacturerId: 42,
      granted: false,
      amount: 0,
    });
  });

  it("(3) no-op approval (changes===0) does not attempt to grant", async () => {
    mockApprove.mockResolvedValueOnce({ changes: 0 });
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(99), {
      params: Promise.resolve({ id: "99" }),
    });
    expect(res.status).toBe(404);
    expect(dbState.credits).toHaveLength(0);
    expect(findGrantLogs()).toHaveLength(0);
  });

  it("(4) rejected-then-approved still grants exactly once", async () => {
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    // First approval — grants.
    await POST(buildRequest(42), { params: Promise.resolve({ id: "42" }) });
    // (Out-of-band rejection wouldn't touch credits — this spec doesn't claw back.)
    // Second approval after a rejection cycle — must NOT grant again.
    await POST(buildRequest(42), { params: Promise.resolve({ id: "42" }) });
    expect(dbState.credits).toHaveLength(1);
    expect(dbState.credits[0].credits_remaining).toBe(3);

    const grants = findGrantLogs();
    expect(grants).toHaveLength(2);
    expect(grants[0].granted).toBe(true);
    expect(grants[1].granted).toBe(false);
  });

  it("(5) grant SQL failure does not regress the approve response", async () => {
    dbState.failGrantInsert = true;
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.credits).toHaveLength(0);

    // No success log; an error log was written.
    expect(findGrantLogs()).toHaveLength(0);
    const errLines = errSpy.mock.calls
      .map((c: unknown[]) => c[0])
      .filter(
        (s: unknown): s is string =>
          typeof s === "string" && s.includes("vendor_starter_grant_error"),
      );
    expect(errLines).toHaveLength(1);

    // Approval email path still attempted.
    expect(mockMagicLink).toHaveBeenCalledTimes(1);
    expect(mockApprovalEmail).toHaveBeenCalledTimes(1);
  });

  it("(6) concurrent approval is atomic", async () => {
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const [r1, r2] = await Promise.all([
      POST(buildRequest(42), { params: Promise.resolve({ id: "42" }) }),
      POST(buildRequest(42), { params: Promise.resolve({ id: "42" }) }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    // Exactly one credit row at the end — the WHERE NOT EXISTS guard wins.
    expect(dbState.credits).toHaveLength(1);
    expect(dbState.credits[0].credits_remaining).toBe(3);

    const grants = findGrantLogs();
    expect(grants).toHaveLength(2);
    const grantedFlags = grants.map((g: { granted: boolean }) => g.granted).sort();
    expect(grantedFlags).toEqual([false, true]);
  });

  it("(7) atomic deduct path still works on a freshly-granted balance", async () => {
    // Seed a vendor_lead owned by the manufacturer.
    dbState.vendorLeads.push({
      id: "lead-1",
      vendor_id: 42,
      unlocked_at: null,
    });

    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    await POST(buildRequest(42), { params: Promise.resolve({ id: "42" }) });
    expect(dbState.credits).toHaveLength(1);
    expect(dbState.credits[0].credits_remaining).toBe(3);

    // Now exercise the FR-6 deduct path against the freshly-granted balance.
    const ctx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
    const result = await unlockVendorLead(
      ctx.env.DB,
      ctx.env,
      "lead-1",
      42,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.creditsRemaining).toBe(2);
    }
    expect(dbState.credits[0].credits_remaining).toBe(2);
    expect(dbState.credits[0].credits_used).toBe(1);
    expect(dbState.vendorLeads[0].unlocked_at).not.toBeNull();
  });

  it("(8) non-admin caller never reaches grant code", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: userContext,
      tenant,
    });
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(403);
    expect(mockApprove).not.toHaveBeenCalled();
    expect(dbState.credits).toHaveLength(0);
    expect(findGrantLogs()).toHaveLength(0);
  });

  it("(9) inside the window (49 active publishers) grants 10", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    dbState.activePublishers = 49;
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.credits).toHaveLength(1);
    expect(dbState.credits[0]).toMatchObject({
      user_id: "42",
      credit_type: "promotional",
      credits_granted: 10,
      credits_remaining: 10,
    });
    const grants = findGrantLogs();
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      event: "vendor_starter_grant",
      granted: true,
      amount: 10,
      activePublishers: 49,
    });
  });

  it("(10) inside the window but 50 active publishers grants 3", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    dbState.activePublishers = 50;
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.credits).toHaveLength(1);
    expect(dbState.credits[0].credits_granted).toBe(3);
    expect(findGrantLogs()[0]).toMatchObject({ granted: true, amount: 3, activePublishers: 50 });
  });

  it("(11) in-window vendor holding a 3-credit grant gets no top-up", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    dbState.credits.push({
      id: dbState.nextCreditId++,
      user_id: "42",
      credit_type: "promotional",
      credits_granted: 3,
      credits_used: 0,
      credits_remaining: 3,
      expires: 0,
      expiry_date: null,
      tenant_id: "default",
    });
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.credits).toHaveLength(1);
    expect(dbState.credits[0].credits_remaining).toBe(3);
    expect(findGrantLogs()[0]).toMatchObject({ granted: false, amount: 0 });
  });

  it("(12) a count-query failure keeps the best-effort contract", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    dbState.failCount = true;
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.credits).toHaveLength(0);
    expect(findGrantLogs()).toHaveLength(0);
    const errLines = errSpy.mock.calls
      .map((c: unknown[]) => c[0])
      .filter(
        (s: unknown): s is string =>
          typeof s === "string" && s.includes("vendor_starter_grant_error"),
      );
    expect(errLines).toHaveLength(1);
    expect(mockMagicLink).toHaveBeenCalledTimes(1);
    expect(mockApprovalEmail).toHaveBeenCalledTimes(1);
  });

  it("(13) outside the date half the COUNT is never run", async () => {
    // The default clock is 2027-04-01, one day past endsOn.
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.sqlSeen).not.toContain(ACTIVE_PUBLISHERS_SQL);
    expect(findGrantLogs()[0]).toMatchObject({ granted: true, amount: 3, activePublishers: null });
  });

  it("(14) the last open UTC millisecond still grants 10", async () => {
    vi.setSystemTime(new Date("2027-03-31T23:59:59.999Z"));
    dbState.activePublishers = 0;
    const { POST } = await import(
      "@/app/api/v1/admin/manufacturers/[id]/approve/route"
    );
    const res = await POST(buildRequest(42), {
      params: Promise.resolve({ id: "42" }),
    });
    expect(res.status).toBe(200);
    expect(dbState.credits[0].credits_granted).toBe(10);
  });
});
