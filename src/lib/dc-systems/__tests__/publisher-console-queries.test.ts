/**
 * publisher-console-queries unit tests (EBATT-677 Sprint 2, plan Phase 2.1
 * tests a–e / spec test 3). A recording D1 stub captures the SQL text and the
 * bind values, proving every value is bound and the status list comes from
 * DC_SYSTEM_STATUSES only. The real-engine behaviour is proved in the sibling
 * publisher-console-queries-sqlite.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  listPublisherSystems,
  PUBLISHER_LIST_LIMIT,
  withdrawPublisherSystem,
} from "@/lib/dc-systems/publisher-console-queries";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

interface Recorded {
  sql: string;
  binds: unknown[];
}

function recordingDb(): { db: D1Database; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const db = {
    prepare(sql: string) {
      const call: Recorded = { sql, binds: [] };
      calls.push(call);
      const statement = {
        bind(...values: unknown[]) {
          call.binds = values;
          return statement;
        },
        all: async () => ({ results: [], success: true, meta: {} }),
      };
      return statement;
    },
  };
  return { db: db as unknown as D1Database, calls };
}

const ORG = "org_kereru";

describe("listPublisherSystems", () => {
  it("(a) binds the systemCode value instead of interpolating it", async () => {
    const { db, calls } = recordingDb();
    const hostile = "X'; DROP TABLE dc_systems; --";
    await listPublisherSystems(db, ORG, { status: "live", systemCode: hostile });
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).not.toContain(hostile);
    expect(calls[0].binds).toContain(hostile);
  });

  it("(b) resolves live, all and a single status from DC_SYSTEM_STATUSES only", async () => {
    const live = recordingDb();
    await listPublisherSystems(live.db, ORG, { status: "live" });
    expect(live.calls[0].binds).toContain("pending_review");
    expect(live.calls[0].binds).toContain("published");

    const all = recordingDb();
    await listPublisherSystems(all.db, ORG, { status: "all" });
    expect(all.calls[0].sql).not.toMatch(/\bstatus IN\b/);

    const superseded = recordingDb();
    await listPublisherSystems(superseded.db, ORG, { status: "superseded" });
    expect(superseded.calls[0].binds.filter((v) => v === "superseded")).toEqual(["superseded"]);
    expect(superseded.calls[0].binds).not.toContain("published");
  });

  it("(c) uses the A5 owner filter and never touches users", async () => {
    const { db, calls } = recordingDb();
    await listPublisherSystems(db, ORG, { status: "live" });
    expect(calls[0].sql).toContain("system_code IS NOT NULL");
    expect(calls[0].sql).not.toMatch(/\busers\b/);
  });

  it("(d) bounds the result at PUBLISHER_LIST_LIMIT + 1", async () => {
    const { db, calls } = recordingDb();
    await listPublisherSystems(db, ORG, { status: "live" });
    const binds = calls[0].binds;
    expect(binds[binds.length - 1]).toBe(PUBLISHER_LIST_LIMIT + 1);
    expect(PUBLISHER_LIST_LIMIT).toBe(1000);
  });

  it("(e) refuses the org_ebatt custodian without preparing a statement", async () => {
    const { db, calls } = recordingDb();
    await expect(
      listPublisherSystems(db, OPERATOR_ORG_ID, { status: "live" }),
    ).rejects.toThrow("org_ebatt is the custodian");
    expect(calls).toHaveLength(0);
  });
});

interface WithdrawStub {
  live: Record<string, unknown>[];
  versions?: { system_code: string; max_version: number; ever_published: number }[];
  write: { changes: number } | { throw: string };
  reRead?: { ok: number } | null;
}

/** A stub for the two load statements then the one withdraw statement.
 *  Write results carry BOTH `results` and `meta.changes` so the case is true
 *  before and after EBATT-676 switches the count to RETURNING (plan Phase 3.3). */
function withdrawDb(config: WithdrawStub): {
  db: D1Database;
  calls: Recorded[];
  batchCalls: () => number;
} {
  const calls: Recorded[] = [];
  let batches = 0;
  const db = {
    prepare(sql: string) {
      const call: Recorded = { sql, binds: [] };
      calls.push(call);
      const statement = {
        bind(...values: unknown[]) {
          call.binds = values;
          return statement;
        },
        all: async () => ({ results: [], success: true, meta: {} }),
        first: async () => config.reRead ?? null,
      };
      return statement;
    },
    async batch(statements: unknown[]) {
      batches += 1;
      if (batches === 1) {
        return [
          { results: config.live, success: true, meta: {} },
          { results: config.versions ?? [], success: true, meta: {} },
        ];
      }
      if ("throw" in config.write) throw new Error(config.write.throw);
      const changes = config.write.changes;
      return statements.map(() => ({
        results: Array.from({ length: changes }, (_, i) => ({ id: i + 1 })),
        success: true,
        meta: { changes },
      }));
    },
  };
  return { db: db as unknown as D1Database, calls, batchCalls: () => batches };
}

/** Untyped on purpose: `DcSystemRow` gains a required `row_version` in EBATT-676. */
const liveRow = (overrides: Record<string, unknown>): Record<string, unknown> => ({
  publisher_org_id: ORG,
  system_code: "PB-1",
  status: "published",
  data_vintage: "2026",
  ...overrides,
});

const ACTOR = { orgId: ORG, userId: "u-admin" };

describe("withdrawPublisherSystem", () => {
  it("(f) returns not_found and runs only the load batch for an unknown code", async () => {
    const stub = withdrawDb({
      live: [liveRow({ id: 1, version: 1 })],
      write: { changes: 1 },
    });
    await expect(withdrawPublisherSystem(stub.db, ACTOR, "NOPE")).resolves.toEqual({
      kind: "not_found",
    });
    expect(stub.batchCalls()).toBe(1);
    expect(stub.calls).toHaveLength(2); // the two load SELECTs only
  });

  it("(g) withdraws every live row of the code with its binds, highest version first", async () => {
    const stub = withdrawDb({
      live: [
        liveRow({ id: 1, version: 1 }),
        liveRow({ id: 2, version: 2, status: "pending_review" }),
      ],
      write: { changes: 2 },
    });
    const outcome = await withdrawPublisherSystem(stub.db, ACTOR, "PB-1");
    expect(outcome).toEqual({
      kind: "withdrawn",
      systemCode: "PB-1",
      withdrawn: 2,
      rows: [
        { id: 2, version: 2 },
        { id: 1, version: 1 },
      ],
    });
    const write = stub.calls[2];
    expect(write.sql).toContain("'withdrawn'");
    expect(write.binds).toContain(2);
    expect(write.binds).toContain(1);
  });

  it("(h) reports not_applied when the committed write changes 0 rows", async () => {
    const stub = withdrawDb({
      live: [liveRow({ id: 1, version: 1 })],
      write: { changes: 0 },
    });
    await expect(withdrawPublisherSystem(stub.db, ACTOR, "PB-1")).resolves.toEqual({
      kind: "not_applied",
    });
  });

  it("(i) reports partial when the write changes 1 of 2 planned rows", async () => {
    const stub = withdrawDb({
      live: [
        liveRow({ id: 1, version: 1 }),
        liveRow({ id: 2, version: 2, status: "pending_review" }),
      ],
      write: { changes: 1 },
    });
    await expect(withdrawPublisherSystem(stub.db, ACTOR, "PB-1")).resolves.toEqual({
      kind: "partial",
      withdrawn: 1,
      planned: 2,
    });
  });

  it("(j) classifies a NOT NULL abort as conflict when the actor may still write", async () => {
    const stub = withdrawDb({
      live: [liveRow({ id: 1, version: 1 })],
      write: { throw: "D1_ERROR: NOT NULL constraint failed: dc_systems.status" },
      reRead: { ok: 1 },
    });
    await expect(withdrawPublisherSystem(stub.db, ACTOR, "PB-1")).resolves.toEqual({
      kind: "conflict",
      reason: "state",
    });
  });

  it("(j) classifies a NOT NULL abort as forbidden when the actor may no longer write", async () => {
    const stub = withdrawDb({
      live: [liveRow({ id: 1, version: 1 })],
      write: { throw: "D1_ERROR: NOT NULL constraint failed: dc_systems.status" },
      reRead: null,
    });
    await expect(withdrawPublisherSystem(stub.db, ACTOR, "PB-1")).resolves.toEqual({
      kind: "forbidden",
    });
  });

  it("(k) refuses an org_ebatt actor without preparing a statement", async () => {
    const stub = withdrawDb({
      live: [liveRow({ id: 1, version: 1, publisher_org_id: OPERATOR_ORG_ID })],
      write: { changes: 1 },
    });
    await expect(
      withdrawPublisherSystem(stub.db, { orgId: OPERATOR_ORG_ID, userId: "u-admin" }, "PB-1"),
    ).rejects.toThrow("operator custodian");
    expect(stub.calls).toHaveLength(0);
  });
});
