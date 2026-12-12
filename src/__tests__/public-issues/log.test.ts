/**
 * EBATT-963 Sprint 1 — the public issue log's read model over real SQLite (SPEC §5 cases 1–11).
 * The migration is located by its `public-issues` suffix, and the D1 adapter implements `batch`,
 * because `listPublicLog` reads four statements in one batch: the row page (51 for a 50-row page),
 * the open count, the closed count and the source watermark/notice. Every fixture value is
 * invented; no network, no wall clock, no `it.skip`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { PublicIssue, PublicIssueSource } from "@/lib/public-issues/types";
import {
  listPublicLog,
  LOG_PAGE_SIZE,
  parseLogQuery,
  type LogQuery,
} from "@/lib/public-issues/log";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const MIGRATION_SQL: string = (() => {
  const files = readdirSync(dir).filter((f) => /^\d{4}_public-issues\.sql$/.test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *public-issues.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
})();

const ALL: LogQuery = { status: "all", kind: "all", page: 1 };

const DEFAULT_SOURCE: PublicIssueSource = {
  source: "src_1",
  owner: "owner_1",
  repo: "repo_1",
  prefix: "E",
  notice_live_at: "2026-06-01T00:00:00Z",
  backlog_released: 1,
  last_synced_at: "2026-12-09T03:00:00Z",
};

const DEFAULT_ISSUE: PublicIssue = {
  ref: "E-1",
  source: "src_1",
  issue_number: 1,
  kind: "fault",
  origin: "internal",
  area: null,
  title_public: "A public title",
  detail_public: null,
  detail_shown: 0,
  state: "Logged",
  visibility: "shown",
  operator_override: null,
  opened_at: "2026-12-01T00:00:00Z",
  closed_at: null,
  synced_at: "2026-12-02T00:00:00Z",
  content_hash: "hash_1",
};

interface Statement {
  query: string;
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** A D1Database-shaped adapter: `bind` honours values and `batch` returns each statement's rows. */
function adapter(handle: SqliteDb): D1Database {
  const sqlite = (query: string): { all: (...args: unknown[]) => Row[]; run: (...args: unknown[]) => unknown } =>
    handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => unknown;
    };
  const rows = (query: string, args: unknown[]): Row[] =>
    sqlite(query).all(...args).map((row) => ({ ...row }));
  const prepare = (query: string): Statement => {
    let args: unknown[] = [];
    const statement: Statement = {
      query,
      bind: (...values: unknown[]) => {
        args = values;
        return statement;
      },
      all: async () => ({ results: rows(query, args), success: true, meta: {} }),
      first: async () => rows(query, args)[0] ?? null,
      run: async () => {
        sqlite(query).run(...args);
        return { results: [], success: true, meta: {} };
      },
    };
    return statement;
  };
  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      const results: Result[] = [];
      for (const statement of statements) results.push(await statement.all());
      return results;
    },
  };
  return db as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;
let issueCounter: number;

const INSERT_ISSUE_SQL = `INSERT INTO public_issues
  (ref, source, issue_number, kind, origin, area, title_public, detail_public, detail_shown,
   state, visibility, operator_override, opened_at, closed_at, synced_at, content_hash)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const INSERT_SOURCE_SQL = `INSERT INTO public_issue_sources
  (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)`;

function runStatement(sql: string, values: unknown[]): void {
  (handle.prepare(sql) as unknown as { run(...args: unknown[]): unknown }).run(...values);
}

/** One public_issue_sources row; all fixture values are invented. */
function seedSource(overrides: Partial<PublicIssueSource> & { source: string }): PublicIssueSource {
  const row: PublicIssueSource = { ...DEFAULT_SOURCE, ...overrides };
  runStatement(INSERT_SOURCE_SQL, [
    row.source, row.owner, row.repo, row.prefix,
    row.notice_live_at, row.backlog_released, row.last_synced_at,
  ]);
  return row;
}

/** One public_issues row with every one of the 16 columns bound; all fixture values are invented. */
function seedIssue(overrides: Partial<PublicIssue> & { ref: string }): PublicIssue {
  issueCounter += 1;
  const row: PublicIssue = {
    ...DEFAULT_ISSUE,
    ...overrides,
    issue_number: overrides.issue_number ?? issueCounter,
  };
  runStatement(INSERT_ISSUE_SQL, [
    row.ref, row.source, row.issue_number, row.kind, row.origin, row.area, row.title_public,
    row.detail_public, row.detail_shown, row.state, row.visibility, row.operator_override,
    row.opened_at, row.closed_at, row.synced_at, row.content_hash,
  ]);
  return row;
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec(MIGRATION_SQL);
  handle.exec("PRAGMA foreign_keys = ON;");
  db = adapter(handle);
  issueCounter = 0;
});

afterEach(() => {
  handle.close();
});

describe("EBATT-963 — public issue log read model", () => {
  it("1: renders exactly the visibility/override combinations isPubliclyVisible admits", async () => {
    seedSource({ source: "src_1" });
    const opened = (day: number): string => `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`;
    seedIssue({ ref: "E-1", visibility: "shown", operator_override: null, opened_at: opened(1) });
    seedIssue({ ref: "E-2", visibility: "held_filter", operator_override: "show", opened_at: opened(2) });
    seedIssue({ ref: "E-3", visibility: "held_backlog", operator_override: "show", opened_at: opened(3) });
    seedIssue({ ref: "E-4", visibility: "shown", operator_override: "show", opened_at: opened(4) });
    seedIssue({ ref: "E-5", visibility: "shown", operator_override: "hide", opened_at: opened(5) });
    seedIssue({ ref: "E-6", visibility: "held_filter", operator_override: null, opened_at: opened(6) });
    seedIssue({ ref: "E-7", visibility: "held_backlog", operator_override: null, opened_at: opened(7) });
    seedIssue({ ref: "E-8", visibility: "held_security", operator_override: null, opened_at: opened(8) });
    seedIssue({ ref: "E-9", visibility: "held_security", operator_override: "show", opened_at: opened(9) });
    seedIssue({ ref: "E-10", visibility: "hidden_spam", operator_override: null, opened_at: opened(10) });
    seedIssue({ ref: "E-11", visibility: "hidden_spam", operator_override: "show", opened_at: opened(11) });

    const page = await listPublicLog(db, ALL);

    expect(page.rows.map((row) => row.ref).sort()).toEqual(["E-1", "E-2", "E-3", "E-4"]);
  });

  it("2: orders by opened_at DESC, then ref ASC on a tie", async () => {
    seedSource({ source: "src_1" });
    seedIssue({ ref: "E-1", opened_at: "2026-12-06T00:00:00Z" });
    seedIssue({ ref: "E-2", opened_at: "2026-12-05T00:00:00Z" });
    seedIssue({ ref: "E-3", opened_at: "2026-12-05T00:00:00Z" });

    const page = await listPublicLog(db, ALL);

    expect(page.rows.map((row) => row.ref)).toEqual(["E-1", "E-2", "E-3"]);
  });

  it("3: filters open, closed and all by closed_at", async () => {
    seedSource({ source: "src_1" });
    seedIssue({ ref: "E-1", opened_at: "2026-12-05T00:00:00Z", closed_at: null });
    seedIssue({ ref: "E-2", opened_at: "2026-12-04T00:00:00Z", closed_at: "2026-12-06T00:00:00Z" });

    const open = await listPublicLog(db, { status: "open", kind: "all", page: 1 });
    const closed = await listPublicLog(db, { status: "closed", kind: "all", page: 1 });
    const all = await listPublicLog(db, { status: "all", kind: "all", page: 1 });

    expect(open.rows.map((row) => row.ref)).toEqual(["E-1"]);
    expect(closed.rows.map((row) => row.ref)).toEqual(["E-2"]);
    expect(all.rows.map((row) => row.ref).sort()).toEqual(["E-1", "E-2"]);
  });

  it("4: filters fault, request and task by kind", async () => {
    seedSource({ source: "src_1" });
    seedIssue({ ref: "E-1", kind: "fault" });
    seedIssue({ ref: "E-2", kind: "request" });
    seedIssue({ ref: "E-3", kind: "task" });

    const fault = await listPublicLog(db, { status: "all", kind: "fault", page: 1 });
    const request = await listPublicLog(db, { status: "all", kind: "request", page: 1 });
    const task = await listPublicLog(db, { status: "all", kind: "task", page: 1 });
    const all = await listPublicLog(db, ALL);

    expect(fault.rows.map((row) => row.ref)).toEqual(["E-1"]);
    expect(request.rows.map((row) => row.ref)).toEqual(["E-2"]);
    expect(task.rows.map((row) => row.ref)).toEqual(["E-3"]);
    expect(all.rows.map((row) => row.ref).sort()).toEqual(["E-1", "E-2", "E-3"]);
  });

  it("5: reads 51 rows for a 50-row page and reports hasOlder from the raw length", async () => {
    seedSource({ source: "src_1" });
    for (let index = 1; index <= LOG_PAGE_SIZE; index += 1) {
      seedIssue({ ref: `R-${String(index).padStart(2, "0")}`, opened_at: "2026-12-01T00:00:00Z" });
    }

    const exactlyFifty = await listPublicLog(db, ALL);
    expect(exactlyFifty.rows).toHaveLength(LOG_PAGE_SIZE);
    expect(exactlyFifty.hasOlder).toBe(false);

    seedIssue({ ref: "R-51", opened_at: "2026-12-01T00:00:00Z" });

    const first = await listPublicLog(db, ALL);
    const second = await listPublicLog(db, { status: "all", kind: "all", page: 2 });

    expect(first.rows).toHaveLength(LOG_PAGE_SIZE);
    expect(first.hasOlder).toBe(true);
    expect(second.rows).toHaveLength(1);
    expect(second.hasOlder).toBe(false);
  });

  it("6: counts only visible rows and ignores the status and kind arguments", async () => {
    seedSource({ source: "src_1" });
    seedIssue({ ref: "E-1", kind: "fault", closed_at: null });
    seedIssue({ ref: "E-2", kind: "request", closed_at: "2026-12-06T00:00:00Z" });
    seedIssue({ ref: "E-3", kind: "fault", visibility: "hidden_spam", closed_at: null });
    seedIssue({ ref: "E-4", kind: "request", operator_override: "hide", closed_at: "2026-12-06T00:00:00Z" });
    seedIssue({ ref: "E-5", kind: "task", closed_at: null });

    const queries: LogQuery[] = [
      { status: "open", kind: "all", page: 1 },
      { status: "closed", kind: "all", page: 1 },
      { status: "all", kind: "fault", page: 1 },
      { status: "all", kind: "task", page: 1 },
    ];

    for (const query of queries) {
      const page = await listPublicLog(db, query);
      expect(page.openCount).toBe(2);
      expect(page.closedCount).toBe(1);
    }
  });

  it("7: reads MAX(last_synced_at) and the earliest notice across sources, null when absent", async () => {
    seedSource({
      source: "src_a",
      notice_live_at: "2026-06-01T00:00:00Z",
      last_synced_at: "2026-12-09T03:00:00Z",
    });
    seedSource({
      source: "src_b",
      owner: "owner_2",
      repo: "repo_2",
      prefix: "F",
      notice_live_at: null,
      last_synced_at: "2026-12-10T04:00:00Z",
    });

    const page = await listPublicLog(db, ALL);
    expect(page.lastSyncedAt).toBe("2026-12-10T04:00:00Z");
    expect(page.noticeLiveAt).toBe("2026-06-01T00:00:00Z");

    handle.exec("UPDATE public_issue_sources SET last_synced_at = NULL, notice_live_at = NULL");
    const cleared = await listPublicLog(db, ALL);
    expect(cleared.lastSyncedAt).toBeNull();
    expect(cleared.noticeLiveAt).toBeNull();
  });

  it("8: computes pre_notice for pre-notice, post-notice, internal, unset-notice and bad dates", async () => {
    seedSource({ source: "src_1", notice_live_at: "2026-06-01T00:00:00Z" });
    seedSource({
      source: "src_2",
      owner: "owner_2",
      repo: "repo_2",
      prefix: "F",
      notice_live_at: null,
    });
    seedIssue({ ref: "E-1", origin: "in-app", opened_at: "2026-01-01T00:00:00Z" });
    seedIssue({ ref: "E-2", origin: "in-app", opened_at: "2026-12-01T00:00:00Z" });
    seedIssue({ ref: "E-3", origin: "internal", opened_at: "2026-01-01T00:00:00Z" });
    seedIssue({ ref: "F-1", source: "src_2", origin: "in-app", opened_at: "2026-12-01T00:00:00Z" });
    seedIssue({ ref: "E-4", origin: "in-app", opened_at: "not-a-date" });

    const page = await listPublicLog(db, ALL);
    const flags = Object.fromEntries(page.rows.map((row) => [row.ref, row.pre_notice]));

    expect(flags).toEqual({ "E-1": 1, "E-2": 0, "E-3": 0, "F-1": 1, "E-4": 1 });
  });

  it("9: parseLogQuery defaults, accepts known values and falls back on everything else", () => {
    expect(parseLogQuery({})).toEqual({ status: "open", kind: "all", page: 1 });
    expect(parseLogQuery({ status: "all", kind: "task", page: "3" })).toEqual({
      status: "all",
      kind: "task",
      page: 3,
    });
    expect(parseLogQuery({ status: ["all", "closed"], kind: "task", page: ["3"] })).toEqual({
      status: "all",
      kind: "task",
      page: 3,
    });

    expect(parseLogQuery({ status: "maybe" }).status).toBe("open");
    expect(parseLogQuery({ kind: "maybe" }).kind).toBe("all");
    for (const page of ["0", "-2", "abc", "10000"]) {
      expect(parseLogQuery({ page }).page).toBe(1);
    }
  });

  it("10: empty tables return no rows, zero counts, null source fields and no older page", async () => {
    const page = await listPublicLog(db, ALL);

    expect(page).toEqual({
      rows: [],
      openCount: 0,
      closedCount: 0,
      lastSyncedAt: null,
      noticeLiveAt: null,
      hasOlder: false,
    });
  });

  it("11: imports only the two allowed specifiers and adds only pre_notice over PublicIssue", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/public-issues/log.ts"), "utf-8");
    const specifiers = [...source.matchAll(/^import\s.*?from\s+"([^"]+)"/gm)].map((match) => match[1]);
    expect(specifiers.sort()).toEqual(["./types", "@/lib/cloudflare-types"]);

    const block = source.match(/export interface PublicLogRow extends PublicIssue \{([\s\S]*?)\n\}/)?.[1] ?? "";
    const properties = [...block.matchAll(/^\s{2}(\w+)\s*:/gm)].map((match) => match[1]);
    expect(properties).toEqual(["pre_notice"]);
  });
});
