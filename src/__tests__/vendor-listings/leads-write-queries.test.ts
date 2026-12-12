/**
 * Unit tests for vendor_leads write helpers (EBATT-229a Sprint 1).
 * 6 cases per SPEC §8.1.A: insertVendorLead writes contact_details_json with
 * unlocked_at=NULL; unlockVendorLead happy path debits credit + sets
 * unlocked_at; double-unlock returns already_unlocked with no second debit;
 * cross-vendor unlock returns wrong_vendor with no debit; insufficient
 * credits returns insufficient_credits with no UPDATE on vendor_leads;
 * sequential injected race — second caller sees already_unlocked and its
 * debit is refunded (EBATT-BUGFIX-189), including when the refund fails.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  insertVendorLead,
  unlockVendorLead,
} from "@/lib/vendor-listings/leads-write-queries";
import type { VendorLeadRow } from "@/lib/vendor-listings/types";
import { CREDIT_COSTS } from "@/lib/credits/types";

const cost = CREDIT_COSTS.vendor_lead_unlock;
const DEBIT_SQL = /credits_used = credits_used \+ \?/;
const REFUND_SQL = /credits_used = credits_used - \?/;

function makeLeadRow(overrides: Partial<VendorLeadRow> = {}): VendorLeadRow {
  return {
    id: "lead-1",
    vendor_id: 1,
    user_id: null,
    trigger_type: "calculator_match",
    system_spec_json: JSON.stringify({ pv_kw: 5, battery_kwh: 10 }),
    location_summary_json: JSON.stringify({ country: "NZ", region: "NI" }),
    contact_details_json: JSON.stringify({ name: "Anon", email: "a@x.test" }),
    contact_preference: "email",
    status: "new",
    unlocked_at: null,
    created_at: 1_700_000_000,
    viewed_at: null,
    contacted_at: null,
    ...overrides,
  };
}

interface RunResult {
  success?: boolean;
  meta?: { changes?: number };
}

function makeDb(handlers: {
  first?: (sql: string, binds: unknown[]) => unknown;
  run?: (sql: string, binds: unknown[]) => RunResult;
}) {
  const sqls: string[] = [];
  const binds: unknown[][] = [];
  const prepareSpy = vi.fn((sql: string) => {
    sqls.push(sql);
    let currentBind: unknown[] = [];
    const stmt = {
      bind: vi.fn((...args: unknown[]) => {
        currentBind = args;
        binds.push(args);
        return stmt;
      }),
      first: vi.fn(async () => handlers.first?.(sql, currentBind) ?? null),
      run: vi.fn(async () => {
        const r = handlers.run?.(sql, currentBind);
        return {
          success: r?.success ?? true,
          meta: { changes: r?.meta?.changes ?? 0 },
        };
      }),
    };
    return stmt;
  });
  return {
    db: { prepare: prepareSpy } as never,
    sqls,
    binds,
  };
}

describe("insertVendorLead", () => {
  it("INSERTs row with unlocked_at=NULL and contact_details_json populated", async () => {
    const inserted = makeLeadRow();
    const handle = makeDb({ first: () => inserted });
    const row = await insertVendorLead(handle.db, {
      vendorId: 1,
      userId: null,
      triggerType: "calculator_match",
      systemSpec: { pv_kw: 5 },
      locationSummary: { country: "NZ" },
      contactDetails: { name: "A", email: "a@x.test" },
    });
    expect(row.unlocked_at).toBeNull();
    expect(row.contact_details_json).toContain("a@x.test");
    expect(handle.sqls[0]).toMatch(/INSERT INTO vendor_leads/);
    // Bound contact_details_json (index 6) is the JSON.stringify of input.
    expect(handle.binds[0]?.[6]).toBe(JSON.stringify({ name: "A", email: "a@x.test" }));
  });
});

describe("unlockVendorLead", () => {
  it("happy path: debits 1 credit, sets unlocked_at, returns lead with contact_details_json", async () => {
    const locked = makeLeadRow({ unlocked_at: null });
    const unlocked = makeLeadRow({ unlocked_at: 1_700_000_500 });
    let leadFetchCount = 0;
    const leadDb = makeDb({
      first: (sql) => {
        if (/SELECT \* FROM vendor_leads/.test(sql)) {
          return ++leadFetchCount === 1 ? locked : unlocked;
        }
        return null;
      },
      run: (sql) =>
        /UPDATE vendor_leads/.test(sql)
          ? { success: true, meta: { changes: 1 } }
          : { success: true, meta: { changes: 0 } },
    });
    const creditEnv = {
      DB: makeDb({
        first: () => ({ id: 42, credits_remaining: 5 }),
        run: () => ({ success: true, meta: { changes: 1 } }),
      }).db,
    };
    const result = await unlockVendorLead(leadDb.db, creditEnv as never, "lead-1", 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.creditsRemaining).toBe(4);
    expect(result.lead.unlocked_at).toBe(1_700_000_500);
    expect(result.lead.contact_details_json).toContain("a@x.test");
  });

  it("cross-vendor unlock returns wrong_vendor without touching credits", async () => {
    const lead = makeLeadRow({ vendor_id: 1 });
    const leadDb = makeDb({ first: () => lead });
    const creditDb = makeDb({}); // unused
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 2);
    expect(result).toEqual({ ok: false, reason: "wrong_vendor" });
    expect(creditDb.sqls).toHaveLength(0);
  });

  it("double-unlock (already unlocked) returns already_unlocked, no second debit", async () => {
    const lead = makeLeadRow({ unlocked_at: 1_700_000_500 });
    const leadDb = makeDb({ first: () => lead });
    const creditDb = makeDb({});
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 1);
    expect(result).toEqual({ ok: false, reason: "already_unlocked" });
    expect(creditDb.sqls).toHaveLength(0);
  });

  it("insufficient credits returns insufficient_credits with no UPDATE on vendor_leads", async () => {
    const lead = makeLeadRow();
    let vendorLeadsUpdates = 0;
    const leadDb = makeDb({
      first: () => lead,
      run: (sql) => {
        if (/UPDATE vendor_leads/.test(sql)) vendorLeadsUpdates++;
        return { success: true, meta: { changes: 1 } };
      },
    });
    const creditDb = makeDb({ first: () => null }); // no credit row found
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 1);
    expect(result).toEqual({ ok: false, reason: "insufficient_credits" });
    expect(vendorLeadsUpdates).toBe(0);
  });

  it("sequential race: second caller sees already_unlocked when UPDATE guard hits 0 changes", async () => {
    // First caller succeeds: lead is locked at SELECT time, but a parallel caller
    // flips unlocked_at between SELECT and UPDATE. The IS NULL guard makes the
    // second UPDATE affect 0 rows → we map that to already_unlocked and refund
    // the debit this caller already made.
    const lead = makeLeadRow({ unlocked_at: null });
    const leadDb = makeDb({
      first: () => lead,
      run: () => ({ success: true, meta: { changes: 0 } }),
    });
    const creditDb = makeDb({
      first: () => ({ id: 42, credits_remaining: 5 }),
      run: () => ({ success: true, meta: { changes: 1 } }),
    });
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 1);
    expect(result).toEqual({ ok: false, reason: "already_unlocked" });
    // The loser debited before its claim lost, so it must refund that debit.
    const debits = creditDb.sqls.flatMap((s, i) => (DEBIT_SQL.test(s) ? [i] : []));
    const refundAt = creditDb.sqls.findIndex((s) => REFUND_SQL.test(s));
    expect(debits).toHaveLength(1);
    expect(refundAt).toBeGreaterThan(debits[0] ?? Number.POSITIVE_INFINITY);
    expect(creditDb.binds[refundAt]).toEqual([cost, cost, 42]);
    expect(creditDb.sqls.filter((s) => REFUND_SQL.test(s))).toHaveLength(1);
    expect(leadDb.sqls.some((s) => /UPDATE credits/.test(s))).toBe(false);
  });

  it("winning unlock debits exactly once and never refunds", async () => {
    let leadFetchCount = 0;
    const leadDb = makeDb({
      first: () =>
        ++leadFetchCount === 1 ? makeLeadRow() : makeLeadRow({ unlocked_at: 1_700_000_500 }),
      run: () => ({ success: true, meta: { changes: 1 } }),
    });
    const creditDb = makeDb({
      first: () => ({ id: 42, credits_remaining: 5 }),
      run: () => ({ success: true, meta: { changes: 1 } }),
    });
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 1);
    expect(result.ok).toBe(true);
    expect(creditDb.sqls.filter((s) => DEBIT_SQL.test(s))).toHaveLength(1);
    expect(creditDb.sqls.filter((s) => REFUND_SQL.test(s))).toHaveLength(0);
  });

  it("claim returning success:false also refunds the debit", async () => {
    const leadDb = makeDb({
      first: () => makeLeadRow(),
      run: () => ({ success: false, meta: { changes: 0 } }),
    });
    const creditDb = makeDb({
      first: () => ({ id: 42, credits_remaining: 5 }),
      run: () => ({ success: true, meta: { changes: 1 } }),
    });
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 1);
    expect(result).toEqual({ ok: false, reason: "already_unlocked" });
    const refundAt = creditDb.sqls.findIndex((s) => REFUND_SQL.test(s));
    expect(creditDb.binds[refundAt]).toEqual([cost, cost, 42]);
  });
});

describe("unlockVendorLead refund failure", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function lostRaceDbs(refund: () => RunResult): {
    leadDb: ReturnType<typeof makeDb>;
    creditDb: ReturnType<typeof makeDb>;
  } {
    const leadDb = makeDb({
      first: () => makeLeadRow(),
      run: () => ({ success: true, meta: { changes: 0 } }),
    });
    const creditDb = makeDb({
      first: () => ({ id: 42, credits_remaining: 5 }),
      run: (sql) => (REFUND_SQL.test(sql) ? refund() : { success: true, meta: { changes: 1 } }),
    });
    return { leadDb, creditDb };
  }

  function loggedEvent(spy: { mock: { calls: unknown[][] } }): Record<string, unknown> {
    expect(spy.mock.calls).toHaveLength(1);
    const line = String(spy.mock.calls[0]?.[0]);
    expect(line).not.toContain("a@x.test");
    expect(line).not.toContain("contact_details");
    return JSON.parse(line) as Record<string, unknown>;
  }

  it("refund changing 0 rows is logged and still returns already_unlocked", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { leadDb, creditDb } = lostRaceDbs(() => ({ success: true, meta: { changes: 0 } }));
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 1);
    expect(result).toEqual({ ok: false, reason: "already_unlocked" });
    expect(loggedEvent(spy)).toMatchObject({
      event: "vendor_lead_unlock_refund_failed",
      leadId: "lead-1",
      creditRowId: 42,
      cost,
    });
  });

  it("refund that throws is logged and still returns already_unlocked", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { leadDb, creditDb } = lostRaceDbs(() => {
      throw new Error("D1_ERROR: simulated");
    });
    const result = await unlockVendorLead(leadDb.db, { DB: creditDb.db } as never, "lead-1", 1);
    expect(result).toEqual({ ok: false, reason: "already_unlocked" });
    expect(loggedEvent(spy)).toMatchObject({
      event: "vendor_lead_unlock_refund_failed",
      leadId: "lead-1",
      creditRowId: 42,
      cost,
      error: "D1_ERROR: simulated",
    });
  });
});
