/**
 * EBATT-480 Sprint 1: admin-feedback read-model unit tests.
 *
 * Mocked D1 with a bind-recorder (the pattern from `feedback-store.test.ts` —
 * the chat-store mock discards bound args and these cases assert bind ORDER).
 * They prove the SQL text has the right shape and that tenant scoping lives in
 * the query; they cannot prove SQLite accepts the statements. That is spec
 * §8.A RA-3/RA-4, which run in Sprint 6.
 */
import { describe, it, expect, vi } from "vitest";
import {
  listAdminFeedback,
  aggregateAdminFeedback,
  parseSurfacedManufacturers,
  AGGREGATE_ROW_CAP,
  FULL_TEXT_LIMITS,
} from "@/lib/ai/admin-feedback-queries";
import type { D1Database } from "@/lib/cloudflare-types";

const T = "tenant-x";

interface Recorded {
  sql: string;
  args: unknown[];
}

interface JoinedRowFixture {
  id: string;
  thread_id: string;
  message_id: string;
  vote: -1 | 1;
  qualifier: string | null;
  comment: string | null;
  model_id: string | null;
  surfaced_manufacturers_json: string | null;
  created_at: number;
  updated_at: number;
  answer_content_json: string;
  question_content_json: string | null;
}

function row(overrides: Partial<JoinedRowFixture> = {}): JoinedRowFixture {
  return {
    id: "fb-1",
    thread_id: "th-1",
    message_id: "msg-1",
    vote: 1,
    qualifier: null,
    comment: null,
    model_id: null,
    surfaced_manufacturers_json: null,
    created_at: 1_700_000_000,
    updated_at: 1_700_000_000,
    answer_content_json: JSON.stringify("answer"),
    question_content_json: null,
    ...overrides,
  };
}

function mockDb(rows: JoinedRowFixture[] = [], count = rows.length) {
  const calls: Recorded[] = [];
  const prepare = vi.fn((sql: string) => ({
    bind: vi.fn((...args: unknown[]) => {
      calls.push({ sql, args });
      return {
        first: vi.fn(async () => ({ count })),
        all: vi.fn(async () => ({ results: rows })),
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      };
    }),
  }));
  const db = { prepare } as unknown as D1Database;
  return { db, calls };
}

const countCall = (calls: Recorded[]) => calls.find((c) => c.sql.includes("COUNT(*)"))!;
const pageCall = (calls: Recorded[]) => calls.find((c) => !c.sql.includes("COUNT(*)"))!;

describe("listAdminFeedback binding", () => {
  it("binds tenantId first, filters in declaration order, pageSize/offset last", async () => {
    const { db, calls } = mockDb([row()]);
    await listAdminFeedback(db, T, 3, 20, {
      from: 100,
      to: 200,
      vote: -1,
      qualifier: "unhelpful",
    });

    expect(pageCall(calls).args).toEqual([T, 100, 200, -1, "unhelpful", 20, 40]);
    const sql = pageCall(calls).sql;
    expect(sql.indexOf("f.created_at >= ?")).toBeLessThan(sql.indexOf("f.created_at <= ?"));
    expect(sql.indexOf("f.vote = ?")).toBeLessThan(sql.indexOf("f.qualifier = ?"));
  });

  it("omits the optional predicates entirely when no filters are given", async () => {
    const { db, calls } = mockDb([row()]);
    await listAdminFeedback(db, T, 1, 10);

    expect(pageCall(calls).args).toEqual([T, 10, 0]);
    const sql = pageCall(calls).sql;
    expect(sql).toContain("WHERE f.tenant_id = ?");
    expect(sql).not.toContain("f.created_at >= ?");
    expect(sql).not.toContain("f.vote = ?");
    expect(sql).not.toContain("f.qualifier = ?");
  });

  it("gives the COUNT query and the page query identical filter binds", async () => {
    const { db, calls } = mockDb([row()], 7);
    const result = await listAdminFeedback(db, T, 1, 10, { from: 100, vote: 1 });

    expect(countCall(calls).args).toEqual([T, 100, 1]);
    expect(pageCall(calls).args.slice(0, 3)).toEqual(countCall(calls).args);
    expect(result.pagination).toEqual({ page: 1, pageSize: 10, total: 7, totalPages: 1 });
  });

  it("orders by created_at DESC with an id DESC tiebreak", async () => {
    const { db, calls } = mockDb([row()]);
    await listAdminFeedback(db, T, 1, 10);
    expect(pageCall(calls).sql).toContain("ORDER BY f.created_at DESC, f.id DESC");
  });
});

describe("listAdminFeedback view mapping", () => {
  it("clips answerText to 500 chars", async () => {
    const { db } = mockDb([
      row({ answer_content_json: JSON.stringify("a".repeat(900)) }),
    ]);
    const result = await listAdminFeedback(db, T, 1, 10);
    expect(result.rows[0].answerText).toHaveLength(500);
  });

  it("returns null questionText when prev is missing and clips it to 200 otherwise", async () => {
    const { db } = mockDb([
      row({ id: "fb-a", question_content_json: null }),
      row({ id: "fb-b", question_content_json: JSON.stringify("q".repeat(400)) }),
    ]);
    const result = await listAdminFeedback(db, T, 1, 10);
    expect(result.rows[0].questionText).toBeNull();
    expect(result.rows[1].questionText).toHaveLength(200);
  });

  // Q-1/Q-2 (Sprint 4). The route test mocks this module, so this is the only
  // place the untruncation the CSV export depends on can actually be proven.
  it("leaves answer and question unclipped under FULL_TEXT_LIMITS", async () => {
    const { db } = mockDb([
      row({
        answer_content_json: JSON.stringify("a".repeat(900)),
        question_content_json: JSON.stringify("q".repeat(300)),
      }),
    ]);
    const result = await listAdminFeedback(db, T, 1, 10, {}, FULL_TEXT_LIMITS);
    expect(result.rows[0].answerText).toHaveLength(900);
    expect(result.rows[0].questionText).toHaveLength(300);
  });

  it("still clips to 500/200 when the limits argument is omitted", async () => {
    const { db } = mockDb([
      row({
        answer_content_json: JSON.stringify("a".repeat(900)),
        question_content_json: JSON.stringify("q".repeat(300)),
      }),
    ]);
    const result = await listAdminFeedback(db, T, 1, 10);
    expect(result.rows[0].answerText).toHaveLength(500);
    expect(result.rows[0].questionText).toHaveLength(200);
  });
});

describe("parseSurfacedManufacturers", () => {
  it("returns [] for null, empty, malformed and non-array JSON", () => {
    for (const input of [null, "", "{", '"x"', "{}", "[]"]) {
      expect(parseSurfacedManufacturers(input)).toEqual([]);
    }
  });

  it("reads a flat string array and the defensive [{name}] shape", () => {
    expect(parseSurfacedManufacturers('["Shoto"]')).toEqual(["Shoto"]);
    expect(parseSurfacedManufacturers('[{"name":"Shoto"}]')).toEqual(["Shoto"]);
  });

  it("drops non-string and empty-name entries from a mixed array", () => {
    expect(
      parseSurfacedManufacturers('["Shoto", 7, null, "", {"name":""}, {"other":1}, {"name":"EnerSys"}]'),
    ).toEqual(["Shoto", "EnerSys"]);
  });
});

describe("listAdminFeedback manufacturer slow path", () => {
  it("scans up to AGGREGATE_ROW_CAP with no OFFSET and reports a post-filter total", async () => {
    const { db, calls } = mockDb([
      row({ id: "fb-a", surfaced_manufacturers_json: '["Shoto"]' }),
      row({ id: "fb-b", surfaced_manufacturers_json: '["EnerSys"]' }),
      row({ id: "fb-c", surfaced_manufacturers_json: '["Shoto","EnerSys"]' }),
    ]);
    const result = await listAdminFeedback(db, T, 1, 10, { manufacturer: "Shoto" });

    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("LIMIT ?");
    expect(calls[0].sql).not.toContain("OFFSET");
    expect(calls[0].args).toEqual([T, AGGREGATE_ROW_CAP]);
    expect(result.rows.map((r) => r.id)).toEqual(["fb-a", "fb-c"]);
    expect(result.pagination.total).toBe(2);
  });
});

/* EBATT-480 Sprint 2 — aggregateAdminFeedback.
 *
 * A sibling mock rather than an extension of `mockDb`: the fast path issues two
 * DIFFERENT statements and `mockDb` answers every call with one fixed row array,
 * which would let a broken pivot look correct. Sprint 1's cases keep `mockDb`
 * untouched (plan fallback F1). */
interface GroupedFixture {
  week: string;
  qualifier: string;
  model_id: string;
  vote: -1 | 1;
  n: number;
}

interface ScanFixture {
  week: string;
  qualifier: string;
  model_id: string;
  vote: -1 | 1;
  surfaced_manufacturers_json: string | null;
}

function grouped(overrides: Partial<GroupedFixture> = {}): GroupedFixture {
  return { week: "2026-36", qualifier: "none", model_id: "unknown", vote: 1, n: 1, ...overrides };
}

function scan(overrides: Partial<ScanFixture> = {}): ScanFixture {
  return {
    week: "2026-36",
    qualifier: "none",
    model_id: "unknown",
    vote: 1,
    surfaced_manufacturers_json: null,
    ...overrides,
  };
}

function mockAggregateDb(groupedRows: GroupedFixture[] = [], scanRows: ScanFixture[] = []) {
  const calls: Recorded[] = [];
  const prepare = vi.fn((sql: string) => ({
    bind: vi.fn((...args: unknown[]) => {
      calls.push({ sql, args });
      return {
        first: vi.fn(async () => null),
        all: vi.fn(async () => ({
          results: sql.includes("GROUP BY") ? groupedRows : scanRows,
        })),
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      };
    }),
  }));
  return { db: { prepare } as unknown as D1Database, calls };
}

describe("aggregateAdminFeedback pivot", () => {
  it("pivots one grouped row into every bucket and totals", async () => {
    const { db } = mockAggregateDb([grouped({ n: 3 })]);
    const agg = await aggregateAdminFeedback(db, T);

    expect(agg.byWeek).toEqual([{ week: "2026-36", up: 3, down: 0 }]);
    expect(agg.byQualifier).toEqual([{ qualifier: "none", up: 3, down: 0 }]);
    expect(agg.byModel).toEqual([{ modelId: "unknown", up: 3, down: 0 }]);
    expect(agg.totals).toEqual({ up: 3, down: 0, rows: 3 });
    expect(agg.byManufacturer).toEqual([]);
    expect(agg.truncated).toBe(false);
  });

  it("accumulates a week across grouped rows instead of overwriting it", async () => {
    const { db } = mockAggregateDb([
      grouped({ model_id: "claude-a", vote: 1, n: 2 }),
      grouped({ model_id: "claude-b", vote: -1, n: 5 }),
    ]);
    const agg = await aggregateAdminFeedback(db, T);

    expect(agg.byWeek).toEqual([{ week: "2026-36", up: 2, down: 5 }]);
    expect(agg.byModel).toHaveLength(2);
    expect(agg.totals).toEqual({ up: 2, down: 5, rows: 7 });
  });

  it("sorts byWeek oldest-first and the rest by total desc, key asc on ties", async () => {
    const { db } = mockAggregateDb(
      [
        grouped({ week: "2026-37", model_id: "b", n: 1 }),
        grouped({ week: "2026-05", model_id: "a", n: 1 }),
        grouped({ week: "2026-36", model_id: "c", n: 4 }),
      ],
      [
        scan({ surfaced_manufacturers_json: '["Shoto"]' }),
        scan({ surfaced_manufacturers_json: '["EnerSys"]' }),
        scan({ surfaced_manufacturers_json: '["EnerSys"]' }),
      ],
    );
    const agg = await aggregateAdminFeedback(db, T);

    expect(agg.byWeek.map((w) => w.week)).toEqual(["2026-05", "2026-36", "2026-37"]);
    expect(agg.byModel.map((m) => m.modelId)).toEqual(["c", "a", "b"]);
    expect(agg.byManufacturer.map((m) => m.manufacturer)).toEqual(["EnerSys", "Shoto"]);
  });

  it("returns an empty byManufacturer when no scanned row carries a snapshot", async () => {
    const { db } = mockAggregateDb([grouped()], [scan(), scan()]);
    const agg = await aggregateAdminFeedback(db, T);

    expect(agg.byManufacturer).toEqual([]);
    expect(agg.truncated).toBe(false);
  });

  it("sets truncated only when the scan reaches AGGREGATE_ROW_CAP", async () => {
    const atCap = Array.from({ length: AGGREGATE_ROW_CAP }, () => scan());
    const { db } = mockAggregateDb([grouped()], atCap);
    expect((await aggregateAdminFeedback(db, T)).truncated).toBe(true);

    const belowCap = atCap.slice(0, AGGREGATE_ROW_CAP - 1);
    const { db: db2 } = mockAggregateDb([grouped()], belowCap);
    expect((await aggregateAdminFeedback(db2, T)).truncated).toBe(false);
  });
});

describe("aggregateAdminFeedback SQL", () => {
  it("binds the same filter values the list query binds", async () => {
    const filters = { from: 100, to: 200, vote: -1 as const, qualifier: "unhelpful" as const };
    const { db: listDb, calls: listCalls } = mockDb([row()]);
    await listAdminFeedback(listDb, T, 1, 10, filters);
    const { db: aggDb, calls: aggCalls } = mockAggregateDb([grouped()]);
    await aggregateAdminFeedback(aggDb, T, filters);

    const filterBinds = [T, 100, 200, -1, "unhelpful"];
    expect(pageCall(listCalls).args.slice(0, 5)).toEqual(filterBinds);
    expect(aggCalls[0].args).toEqual(filterBinds);
    expect(aggCalls[1].args).toEqual([...filterBinds, AGGREGATE_ROW_CAP]);
  });

  it("fast path issues one GROUP BY and one capped, unpaged scan", async () => {
    const { db, calls } = mockAggregateDb([grouped()], [scan()]);
    await aggregateAdminFeedback(db, T);

    expect(calls).toHaveLength(2);
    expect(calls[0].sql).toContain("GROUP BY week, qualifier, model_id, vote");
    expect(calls[1].sql).not.toContain("GROUP BY");
    expect(calls[1].sql).toContain("ORDER BY f.created_at DESC, f.id DESC");
    expect(calls[1].sql).toContain("LIMIT ?");
    expect(calls[1].sql).not.toContain("OFFSET");
    for (const call of calls) {
      expect(call.sql).toContain("strftime('%Y-%W', f.created_at, 'unixepoch') AS week");
    }
  });

  it("slow path derives every bucket from one scan filtered to the manufacturer", async () => {
    const { db, calls } = mockAggregateDb(
      [grouped({ n: 999 })],
      [
        scan({ model_id: "m-1", surfaced_manufacturers_json: '["Shoto"]' }),
        scan({ model_id: "m-2", vote: -1, surfaced_manufacturers_json: '["EnerSys"]' }),
        scan({ model_id: "m-1", vote: -1, surfaced_manufacturers_json: '["Shoto","EnerSys"]' }),
      ],
    );
    const agg = await aggregateAdminFeedback(db, T, { manufacturer: "Shoto" });

    expect(calls).toHaveLength(1);
    expect(calls[0].sql).not.toContain("GROUP BY");
    expect(agg.totals).toEqual({ up: 1, down: 1, rows: 2 });
    expect(agg.byWeek).toEqual([{ week: "2026-36", up: 1, down: 1 }]);
    expect(agg.byModel).toEqual([{ modelId: "m-1", up: 1, down: 1 }]);
    expect(agg.byManufacturer).toEqual([
      { manufacturer: "Shoto", up: 1, down: 1 },
      { manufacturer: "EnerSys", up: 0, down: 1 },
    ]);
  });
});
