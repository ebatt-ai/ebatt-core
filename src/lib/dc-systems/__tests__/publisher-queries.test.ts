/**
 * Recorder tests for the publisher D1 read/write (EBATT-671 Sprint 3, plan
 * R1–R12): the SQL shape, the A1 guards inside every write, the A4 bind budget
 * and the RETURNING-row accounting. Recorder D1, the queries.test.ts pattern —
 * no in-memory store; the real SQL semantics are proved by
 * publisher-queries-sqlite.test.ts (S1–S10).
 */
import { describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { applyPublisherDiff, loadPublisherState, type PublisherActor } from "../publisher-queries";
import type { PublisherDiff, PublisherDiffChanged } from "../publisher-diff";
import {
  parsePublisherDcSystemRow,
  type PublisherDcSystemRow,
} from "../publisher-rows";
import type { DcSystemRow } from "../types";

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

const emptyMeta = (changes = 0) => ({
  duration: 0,
  size_after: 0,
  rows_read: 0,
  rows_written: changes,
  last_row_id: 0,
  changes,
});

function createRecorderDb(
  opts: {
    firstResult?: Record<string, unknown> | null;
    batchChanges?: number[];
    batchResults?: Array<{ results?: unknown[] }>;
    batchError?: Error;
  } = {},
): { db: D1Database; prepared: RecordedStatement[]; batches: RecordedStatement[][] } {
  const prepared: RecordedStatement[] = [];
  const batches: RecordedStatement[][] = [];
  function prepare(sql: string): { record: RecordedStatement } {
    const record: RecordedStatement = { sql, binds: [] };
    prepared.push(record);
    const stmt = {
      record,
      bind(...args: unknown[]) {
        record.binds = args;
        return stmt;
      },
      async all() {
        return { results: [], success: true };
      },
      async first() {
        return opts.firstResult ?? null;
      },
      async run() {
        return { results: [], success: true, meta: emptyMeta() };
      },
    };
    return stmt;
  }
  const db = {
    prepare,
    async batch(statements: { record: RecordedStatement }[]) {
      batches.push(statements.map((s) => s.record));
      if (opts.batchError) throw opts.batchError;
      return statements.map((statement, i) => {
        const changes = opts.batchChanges?.[i] ?? 0;
        const explicit = opts.batchResults?.[i]?.results;
        // A RETURNING write reports its rows; the module counts those, not meta.changes
        // (workerd D1 inflates the latter with the 0092 trigger's write).
        const returned =
          explicit ??
          (/\bRETURNING\b/i.test(statement.record.sql)
            ? Array.from({ length: changes }, (_, rowIndex) => ({ id: rowIndex + 1 }))
            : []);
        return { results: returned, success: true, meta: emptyMeta(changes) };
      });
    },
  };
  return { db: db as unknown as D1Database, prepared, batches };
}

const ACTOR: PublisherActor = { orgId: "org_kereru", userId: "u-admin" };

const BASE_ROW = {
  system_code: "PB-1",
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1000,
  currency_type: "AUD",
};

const parsedRow = (overrides: Record<string, unknown> = {}): PublisherDcSystemRow => {
  const result = parsePublisherDcSystemRow({ ...BASE_ROW, ...overrides });
  if (result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
  return result.rows[0];
};

const newDiff = (count: number): PublisherDiff => ({
  new: Array.from({ length: count }, (_, i) => ({
    systemCode: `PB-${i}`,
    version: 1,
    row: parsedRow({ system_code: `PB-${i}` }),
  })),
  changed: [],
  unchanged: [],
  withdrawn: [],
});

const changedFromPublished = (count: number): PublisherDiffChanged[] =>
  Array.from({ length: count }, (_, i) => ({
    systemCode: `PB-${i}`,
    fromId: 100 + i,
    fromVersion: 1,
    fromStatus: "published",
    version: 2,
    fields: ["battery_capacity_amp_hours"],
    row: parsedRow({ system_code: `PB-${i}`, battery_capacity_amp_hours: 250 }),
  }));

const emptyDiff: PublisherDiff = { new: [], changed: [], unchanged: [], withdrawn: [] };
const OPTIONS = { dataVintage: "2026", publish: false };

describe("loadPublisherState (R1)", () => {
  it("should issue both SELECTs in one batch, bind the org id and map the group-by row", async () => {
    const liveRow = { id: 1, system_code: "PB-1", status: "published" } as unknown as DcSystemRow;
    const { db, batches } = createRecorderDb({
      batchResults: [
        { results: [liveRow] },
        { results: [{ system_code: "PB-1", max_version: 3, ever_published: 1 }] },
      ],
    });
    const state = await loadPublisherState(db, "org_kereru");
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    expect(batches[0][0].sql).toContain("FROM dc_systems");
    expect(batches[0][1].sql).toContain("GROUP BY system_code");
    expect(batches[0][0].binds).toEqual(["org_kereru"]);
    expect(batches[0][1].binds).toEqual(["org_kereru"]);
    expect(state.live).toEqual([liveRow]);
    expect(state.maxVersionByCode.get("PB-1")).toBe(3);
    expect(state.hasPublication).toBe(true);
  });

  it("should report hasPublication false when ever_published is 0 everywhere", async () => {
    const { db } = createRecorderDb({
      batchResults: [
        { results: [] },
        { results: [{ system_code: "PB-1", max_version: 1, ever_published: 0 }] },
      ],
    });
    const state = await loadPublisherState(db, "org_kereru");
    expect(state.hasPublication).toBe(false);
  });
});

describe("applyPublisherDiff (R2–R11)", () => {
  it("R2: an empty diff writes nothing and reports zeroes", async () => {
    const { db, batches, prepared } = createRecorderDb();
    const outcome = await applyPublisherDiff(db, ACTOR, emptyDiff, OPTIONS);
    expect(outcome).toEqual({
      kind: "applied",
      result: { inserted: 0, rewritten: 0, superseded: 0, withdrawn: 0, writtenStatus: "pending_review", complete: true },
    });
    expect(prepared).toHaveLength(0);
    expect(batches).toHaveLength(0);
  });

  it("R3: three new rows make one 3-tuple 99-bind INSERT with unreviewed, the vintage and no undefined binds", async () => {
    const diff: PublisherDiff = {
      ...newDiff(3),
      new: [
        { systemCode: "PB-1", version: 1, row: parsedRow({ system_code: "PB-1" }) },
        { systemCode: "PB-2", version: 1, row: parsedRow({ system_code: "PB-2", market_countries: "NZ;AU" }) },
        { systemCode: "PB-3", version: 1, row: parsedRow({ system_code: "PB-3" }) },
      ],
    };
    const { db, batches } = createRecorderDb({ batchChanges: [3] });
    const outcome = await applyPublisherDiff(db, ACTOR, diff, OPTIONS);
    expect(batches).toHaveLength(1);
    // One INSERT plan plus the two registry statements for the chunk of three codes.
    expect(batches[0]).toHaveLength(3);
    expect(batches[0][1].sql).toMatch(/^INSERT INTO brands \(/);
    expect(batches[0][2].sql).toMatch(/^INSERT INTO products \(/);
    const [statement] = batches[0];
    expect(statement.sql).toMatch(/^INSERT INTO dc_systems \(/);
    expect(statement.sql).toContain("?99");
    expect(statement.sql).not.toContain("?100");
    expect(statement.sql).toContain("CASE WHEN ?3 = 'published'");
    expect(statement.binds).toHaveLength(99);
    expect(statement.binds[2]).toBe("pending_review");
    // Per-row: 24 base values, then code, version, weight, heat, chem, model, charger, market.
    expect(statement.binds[3]).toBe(48);
    expect(statement.binds[3 + 19]).toBe("unreviewed");
    expect(statement.binds[3 + 20]).toBe("2026");
    expect(statement.binds[3 + 24]).toBe("PB-1");
    expect(statement.binds[3 + 25]).toBe(1);
    expect(statement.binds[3 + 31]).toBeNull();
    expect(statement.binds[35 + 31]).toBe('["AU","NZ"]');
    expect(statement.binds.some((value) => value === undefined)).toBe(false);
    expect(outcome.kind).toBe("applied");
    if (outcome.kind === "applied") {
      expect(outcome.result.inserted).toBe(3);
      expect(outcome.result.complete).toBe(true);
    }
  });

  it("R4: publish true binds 'published'", async () => {
    const { db, batches } = createRecorderDb({ batchChanges: [1] });
    await applyPublisherDiff(db, ACTOR, newDiff(1), { ...OPTIONS, publish: true });
    expect(batches[0][0].binds[2]).toBe("published");
  });

  it("R5: a changed published row INSERTs v2 and then supersedes the old id, in that order", async () => {
    const diff: PublisherDiff = { ...emptyDiff, changed: changedFromPublished(1) };
    const { db, batches } = createRecorderDb({ batchChanges: [1, 1] });
    const outcome = await applyPublisherDiff(db, ACTOR, diff, { ...OPTIONS, publish: true });
    // INSERT + supersede, then brand + product for the one code.
    expect(batches[0]).toHaveLength(4);
    expect(batches[0][0].sql).toMatch(/^INSERT INTO/);
    expect(batches[0][1].sql).toMatch(/^UPDATE dc_systems SET superseded_by/);
    expect(batches[0][1].binds).toEqual(["u-admin", "org_kereru", 100]);
    expect(outcome.kind).toBe("applied");
    if (outcome.kind === "applied") {
      expect(outcome.result).toMatchObject({ inserted: 1, superseded: 1, complete: true });
    }
  });

  it("R6: a changed pending row is one in-place UPDATE guarded on pending_review", async () => {
    const pending: PublisherDiffChanged = { ...changedFromPublished(1)[0], fromStatus: "pending_review", version: 1 };
    const { db, batches } = createRecorderDb({ batchChanges: [1] });
    const outcome = await applyPublisherDiff(db, ACTOR, { ...emptyDiff, changed: [pending] }, OPTIONS);
    // The in-place UPDATE plus brand + product for the one code.
    expect(batches[0]).toHaveLength(3);
    expect(batches[0][0].sql).toMatch(/^UPDATE dc_systems SET /);
    expect(batches[0][0].sql).toContain("WHERE id = ?4 AND publisher_org_id = ?2");
    expect(batches[0][0].sql).toContain("AND status = 'pending_review'");
    expect(batches[0][0].binds[3]).toBe(100);
    expect(outcome.kind).toBe("applied");
    if (outcome.kind === "applied") {
      expect(outcome.result).toMatchObject({ inserted: 0, rewritten: 1, complete: true });
    }
  });

  it("R7: a withdrawn row is one set-based UPDATE bound (userId, orgId, id)", async () => {
    const diff: PublisherDiff = {
      ...emptyDiff,
      withdrawn: [{ systemCode: "PB-9", id: 200, version: 1 }],
    };
    const { db, batches } = createRecorderDb({ batchChanges: [1] });
    await applyPublisherDiff(db, ACTOR, diff, OPTIONS);
    expect(batches[0]).toHaveLength(3);
    expect(batches[0][0].sql).toContain("'withdrawn'");
    expect(batches[0][0].binds).toEqual(["u-admin", "org_kereru", 200]);
  });

  it("R8: every write carries the three guard EXISTS clauses; org_ebatt throws before prepare", async () => {
    const diff: PublisherDiff = {
      ...newDiff(1),
      changed: [{ ...changedFromPublished(1)[0] }, { ...changedFromPublished(1)[0], fromId: 300, fromStatus: "pending_review" }],
      withdrawn: [{ systemCode: "PB-9", id: 400, version: 1 }],
    };
    const { db, batches } = createRecorderDb({ batchChanges: [1, 1, 1, 1, 1] });
    await applyPublisherDiff(db, ACTOR, diff, OPTIONS);
    // EBATT-717: the appended registry statements carry their own org bind and no actor guard,
    // so this shape check applies to the plan statements only.
    const isRegistry = (sql: string): boolean => /^INSERT INTO (brands|products) \(/.test(sql);
    const plans = batches[0].filter((statement) => !isRegistry(statement.sql));
    expect(plans).toHaveLength(4);
    for (const statement of plans) {
      expect(statement.sql).toContain("capability_grants");
      expect(statement.sql).toContain("memberships");
      expect(statement.sql).toContain("organisations");
      expect(statement.sql).not.toContain("DELETE");
      expect(statement.binds[0]).toBe("u-admin");
      expect(statement.binds[1]).toBe("org_kereru");
    }
    const registry = batches[0].filter((statement) => isRegistry(statement.sql));
    expect(registry).toHaveLength(2);
    for (const statement of registry) {
      expect(statement.sql).not.toContain("capability_grants");
      expect(statement.binds[0]).toBe("org_kereru");
    }
    const custodian = { orgId: OPERATOR_ORG_ID, userId: "u-op" };
    const fresh = createRecorderDb();
    await expect(applyPublisherDiff(fresh.db, custodian, diff, OPTIONS)).rejects.toThrow(
      "publisher path never touches the operator custodian",
    );
    await expect(loadPublisherState(fresh.db, OPERATOR_ORG_ID)).rejects.toThrow(
      "publisher path never touches the operator custodian",
    );
    expect(fresh.prepared).toHaveLength(0);
  });

  it("R9: a 500-row upload stays within 100 binds and 100_000 bytes per statement", async () => {
    // 500 distinct codes -> ceil(500 / 98) = 6 chunks -> 12 registry statements (EBATT-717).
    const cases: Array<{ diff: PublisherDiff; statements: number }> = [
      { diff: newDiff(500), statements: 167 + 12 },
      { diff: { ...emptyDiff, changed: changedFromPublished(500) }, statements: 167 + 6 + 12 },
      {
        diff: { ...emptyDiff, withdrawn: Array.from({ length: 500 }, (_, i) => ({ systemCode: `W-${i}`, id: i + 1, version: 1 })) },
        statements: 6 + 12,
      },
    ];
    for (const { diff, statements } of cases) {
      const { db, batches } = createRecorderDb({
        batchChanges: Array.from({ length: statements }, () => 1),
      });
      await applyPublisherDiff(db, ACTOR, diff, OPTIONS);
      expect(batches[0]).toHaveLength(statements);
      for (const statement of batches[0]) {
        expect(statement.binds.length).toBeLessThanOrEqual(100);
        const indices = [...statement.sql.matchAll(/\?(\d+)/g)].map((match) => Number(match[1]));
        expect(Math.max(...indices)).toBeLessThanOrEqual(100);
        expect(Math.max(...indices)).toBe(statement.binds.length);
        expect(statement.sql.length).toBeLessThan(100_000);
      }
    }
  });

  it("R10: counts come from RETURNING rows, so a zero-change withdraw reports zero and incomplete", async () => {
    const diff: PublisherDiff = { ...emptyDiff, withdrawn: [{ systemCode: "PB-9", id: 200, version: 1 }] };
    const { db } = createRecorderDb({ batchChanges: [0] });
    const outcome = await applyPublisherDiff(db, ACTOR, diff, OPTIONS);
    expect(outcome.kind).toBe("applied");
    if (outcome.kind === "applied") {
      expect(outcome.result.withdrawn).toBe(0);
      expect(outcome.result.complete).toBe(false);
    }
  });

  it("R11: a constraint abort is classified by the actor re-read; unknown errors rethrow", async () => {
    const notNull = "D1_ERROR: NOT NULL constraint failed: dc_systems.status: SQLITE_CONSTRAINT";
    const diff: PublisherDiff = { ...emptyDiff, withdrawn: [{ systemCode: "PB-9", id: 200, version: 1 }] };
    const forbidden = createRecorderDb({ batchError: new Error(notNull), firstResult: null });
    expect(await applyPublisherDiff(forbidden.db, ACTOR, diff, OPTIONS)).toEqual({ kind: "forbidden" });

    const state = createRecorderDb({ batchError: new Error(notNull), firstResult: { ok: 1 } });
    expect(await applyPublisherDiff(state.db, ACTOR, diff, OPTIONS)).toEqual({ kind: "conflict", reason: "state" });

    const unique = createRecorderDb({
      batchError: new Error("D1_ERROR: UNIQUE constraint failed: dc_systems.publisher_org_id, dc_systems.system_code, dc_systems.version"),
      firstResult: { ok: 1 },
    });
    expect(await applyPublisherDiff(unique.db, ACTOR, diff, OPTIONS)).toEqual({ kind: "conflict", reason: "unique" });

    const unknown = createRecorderDb({ batchError: new Error("network") });
    await expect(applyPublisherDiff(unknown.db, ACTOR, diff, OPTIONS)).rejects.toThrow("network");
  });
});
