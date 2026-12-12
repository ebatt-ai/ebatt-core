/**
 * EBATT-951 Sprint 1 — the operator data module over real SQLite (Node 22 `node:sqlite`). The
 * migration is located by its `public-issues` suffix so a renumber is a rename, not an edit.
 *
 * Proves SPEC §5 cases 1–12 plus the operator amendments: the held-first list order, the filtered
 * total, the escaped LIKE, the two preserved columns, the A2 one-batch term/watermark write, the
 * A1 identity freeze and typed source refusals, the release manifest and A2b's reconciliation path.
 * The A9 adapter returns `meta.changes` from `run()` and implements `batch` for the two-statement
 * reads and the A2 writes. Every fixture value is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  PublicIssueOverride,
  PublicIssueVisibility,
} from "@/lib/public-issues/types";
import { redact } from "@/lib/public-issues/redact";
import { upsertPublicIssue, type PublicIssueWrite } from "@/lib/public-issues/store";
import { reconcilePublicIssues } from "@/lib/public-issues/reconcile";
import {
  getPublicIssue,
  hideLinkPath,
  listPublicIssues,
  listSources,
  listTerms,
  releaseBacklog,
  removeTerm,
  resetSyncWatermarks,
  saveSource,
  saveTerm,
  setDetailShown,
  setOperatorOverride,
} from "@/lib/public-issues/operator";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: { changes: number } };

const dir = join(process.cwd(), "migrations");
const MIGRATION_SQL: string = (() => {
  const files = readdirSync(dir).filter((f) => /^\d{4}_public-issues\.sql$/.test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *public-issues.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
})();

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const nullable = (value: string | null): string => (value === null ? "NULL" : lit(value));

interface Statement {
  readonly query: string;
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** A SELECT returns rows; everything else is a write whose `meta.changes` comes from `run()`. */
const isRead = (query: string): boolean => /^\s*(SELECT|WITH|PRAGMA)/i.test(query);

/** A D1Database-shaped adapter: `bind` honours values, `run` reports `meta.changes`, `batch` runs in order. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const sqlite = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    let args: unknown[] = [];
    const statement: Statement = {
      query,
      bind: (...values: unknown[]) => {
        args = values;
        return statement;
      },
      all: async () => ({
        results: sqlite.all(...args).map((row) => ({ ...row })),
        success: true,
        meta: { changes: 0 },
      }),
      first: async () => {
        const found = sqlite.all(...args);
        return found.length > 0 ? { ...found[0] } : null;
      },
      run: async () => {
        const outcome = sqlite.run(...args);
        return { results: [], success: true, meta: { changes: Number(outcome.changes) } };
      },
    };
    return statement;
  };
  return {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      const results: Result[] = [];
      for (const statement of statements) {
        results.push(isRead(statement.query) ? await statement.all() : await statement.run());
      }
      return results;
    },
  } as unknown as D1Database;
}

const safe = (text: string): ReturnType<typeof redact>["text"] =>
  redact({ text, terms: [], sourcePrefix: "E" }).text;

interface SourceSeed {
  source: string;
  owner?: string;
  repo?: string;
  prefix?: string;
  noticeLiveAt?: string | null;
  backlogReleased?: number;
  lastSyncedAt?: string | null;
}

interface IssueSeed {
  ref: string;
  source?: string;
  visibility?: PublicIssueVisibility;
  issueNumber?: number;
  title?: string;
  detail?: string | null;
  detailShown?: number;
  override?: PublicIssueOverride | null;
  openedAt?: string;
  state?: string;
  kind?: string;
  origin?: string;
  area?: string | null;
  closedAt?: string | null;
  syncedAt?: string;
  contentHash?: string;
}

let handle: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] => handle.prepare(query).all().map((row) => ({ ...row }));
const issueRow = (ref: string): Row | undefined =>
  rows(`SELECT * FROM public_issues WHERE ref = ${lit(ref)}`)[0];
const sourceRows = (): Row[] => rows("SELECT * FROM public_issue_sources ORDER BY source");
const count = (query: string): number => Number(rows(query)[0]?.n);

function addSource(seed: SourceSeed): void {
  handle.exec(
    `INSERT INTO public_issue_sources
       (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
     VALUES (${lit(seed.source)}, ${lit(seed.owner ?? "owner_1")}, ${lit(seed.repo ?? "repo_1")},
       ${lit(seed.prefix ?? "E")}, ${nullable(seed.noticeLiveAt ?? null)}, ${seed.backlogReleased ?? 0},
       ${nullable(seed.lastSyncedAt ?? null)})`,
  );
}

function addIssue(seed: IssueSeed): void {
  const number = seed.issueNumber ?? Number(seed.ref.split("-").pop());
  handle.exec(
    `INSERT INTO public_issues
       (ref, source, issue_number, kind, origin, area, title_public, detail_public, detail_shown,
        state, visibility, operator_override, opened_at, closed_at, synced_at, content_hash)
     VALUES (${lit(seed.ref)}, ${lit(seed.source ?? "src_1")}, ${number}, ${lit(seed.kind ?? "fault")},
       ${lit(seed.origin ?? "internal")}, ${nullable(seed.area ?? null)}, ${lit(seed.title ?? `Title ${seed.ref}`)},
       ${nullable(seed.detail ?? null)}, ${seed.detailShown ?? 0}, ${lit(seed.state ?? "Logged")},
       ${lit(seed.visibility ?? "shown")}, ${nullable(seed.override ?? null)},
       ${lit(seed.openedAt ?? "2026-01-01T00:00:00Z")}, ${nullable(seed.closedAt ?? null)},
       ${lit(seed.syncedAt ?? "2026-01-10T00:00:00Z")}, ${lit(seed.contentHash ?? `hash_${seed.ref}`)})`,
  );
}

/** The case 1/2/4 fixture: six rows across the five ranks, two of them held_filter. */
function seedRankedRows(): void {
  addSource({ source: "src_1" });
  addIssue({ ref: "E-1", visibility: "held_security", openedAt: "2026-01-01T00:00:00Z" });
  addIssue({ ref: "E-2", visibility: "held_filter", openedAt: "2026-01-02T00:00:00Z" });
  addIssue({ ref: "E-3", visibility: "held_filter", openedAt: "2026-01-05T00:00:00Z" });
  addIssue({ ref: "E-4", visibility: "held_backlog", openedAt: "2026-01-03T00:00:00Z" });
  addIssue({ ref: "E-5", visibility: "shown", openedAt: "2026-01-04T00:00:00Z" });
  addIssue({ ref: "E-6", visibility: "hidden_spam", openedAt: "2026-01-06T00:00:00Z" });
}

const watermarks = (): Record<string, unknown> =>
  Object.fromEntries(sourceRows().map((entry) => [String(entry.source), entry.last_synced_at]));

const setAllWatermarks = (value: string): void => {
  handle.exec(`UPDATE public_issue_sources SET last_synced_at = ${lit(value)}`);
};

function write(overrides: Partial<PublicIssueWrite> = {}): PublicIssueWrite {
  return {
    ref: "E-1",
    source: "src_1",
    issueNumber: 1,
    kind: "fault",
    origin: "internal",
    area: null,
    titlePublic: safe("A public title"),
    detailPublic: safe("A public detail"),
    detailAllowed: true,
    state: "Logged",
    visibility: "shown",
    openedAt: "2026-01-01T00:00:00Z",
    closedAt: null,
    syncedAt: "2026-01-10T00:00:00Z",
    contentHash: "hash_1",
    ...overrides,
  };
}

function issuePayload(number: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number,
    title: `Issue ${number}`,
    body: null,
    state: "open",
    state_reason: null,
    labels: [],
    created_at: "2026-02-01T00:00:00Z",
    closed_at: null,
    ...extra,
  };
}

function fetchIssues(issues: unknown[]): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(issues), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec(MIGRATION_SQL);
  handle.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT)");
  handle.exec("CREATE TABLE organisations (id TEXT PRIMARY KEY, name TEXT)");
  handle.exec("CREATE TABLE manufacturers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)");
  handle.exec("PRAGMA foreign_keys = ON;");
  db = adapter(handle);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  handle.close();
});

describe("EBATT-951 — operator data module", () => {
  it("1: lists held rows first, newest first within a rank", async () => {
    seedRankedRows();

    const result = await listPublicIssues(db);

    expect(result.rows.map((entry) => entry.ref)).toEqual(["E-1", "E-3", "E-2", "E-4", "E-5", "E-6"]);
    expect(result.total).toBe(6);
  });

  it("2: filters by visibility and reports the filtered total", async () => {
    seedRankedRows();

    const heldFilter = await listPublicIssues(db, { visibility: "held_filter" });
    expect(heldFilter.rows.map((entry) => entry.ref)).toEqual(["E-3", "E-2"]);
    expect(heldFilter.total).toBe(2);

    const all = await listPublicIssues(db, { visibility: "all" });
    const fallback = await listPublicIssues(db);
    expect(all.total).toBe(6);
    expect(fallback.rows.map((entry) => entry.ref)).toEqual(all.rows.map((entry) => entry.ref));
  });

  it("3: a ref search is a case-insensitive substring and % _ \\ are literal", async () => {
    addSource({ source: "src_1" });
    addIssue({ ref: "E-1" });
    addIssue({ ref: "E-2" });
    addIssue({ ref: "F-3" });

    expect((await listPublicIssues(db, { ref: "e-1" })).rows.map((entry) => entry.ref)).toEqual(["E-1"]);
    expect((await listPublicIssues(db, { ref: "E%" })).total).toBe(0);
    expect((await listPublicIssues(db, { ref: "E_1" })).total).toBe(0);
    expect((await listPublicIssues(db, { ref: "\\" })).total).toBe(0);
  });

  it("4: a limit truncates the page but the total counts every match", async () => {
    seedRankedRows();

    const result = await listPublicIssues(db, { limit: 2 });

    expect(result.rows).toHaveLength(2);
    expect(result.total).toBe(6);
  });

  it("5: getPublicIssue returns the full row and null for an unknown ref", async () => {
    addSource({ source: "src_1" });
    addIssue({
      ref: "E-1",
      visibility: "held_filter",
      title: "A stored title",
      detail: "A stored detail",
      detailShown: 1,
      override: "hide",
      area: "ui",
      openedAt: "2026-01-02T03:04:05Z",
    });

    const found = await getPublicIssue(db, "E-1");

    expect(found).toMatchObject({
      ref: "E-1",
      source: "src_1",
      issue_number: 1,
      title_public: "A stored title",
      detail_public: "A stored detail",
      detail_shown: 1,
      visibility: "held_filter",
      operator_override: "hide",
      area: "ui",
      opened_at: "2026-01-02T03:04:05Z",
    });
    expect(await getPublicIssue(db, "E-404")).toBeNull();
  });

  it("6: the two setters persist each value, clear the override and refuse an unknown ref", async () => {
    addSource({ source: "src_1" });
    addIssue({ ref: "E-1" });

    expect(await setOperatorOverride(db, "E-1", "hide")).toBe(true);
    expect(issueRow("E-1")?.operator_override).toBe("hide");
    expect(await setOperatorOverride(db, "E-1", "show")).toBe(true);
    expect(issueRow("E-1")?.operator_override).toBe("show");
    expect(await setOperatorOverride(db, "E-1", null)).toBe(true);
    expect(issueRow("E-1")?.operator_override).toBeNull();
    expect(await setOperatorOverride(db, "E-404", "hide")).toBe(false);

    expect(await setDetailShown(db, "E-1", true)).toBe(true);
    expect(Number(issueRow("E-1")?.detail_shown)).toBe(1);
    expect(await setDetailShown(db, "E-1", false)).toBe(true);
    expect(Number(issueRow("E-1")?.detail_shown)).toBe(0);
    expect(await setDetailShown(db, "E-404", true)).toBe(false);
  });

  it("7: a term is inserted, its kind updated, listed by kind then term and removed once", async () => {
    await saveTerm(db, "zeta", "name");
    await saveTerm(db, "alpha", "abuse");
    await saveTerm(db, "beta", "name");

    expect(await listTerms(db)).toEqual([
      { term: "alpha", kind: "abuse" },
      { term: "beta", kind: "name" },
      { term: "zeta", kind: "name" },
    ]);

    await saveTerm(db, "zeta", "abuse");
    const zeta = (await listTerms(db)).find((entry) => entry.term === "zeta");
    expect(zeta?.kind).toBe("abuse");

    expect(await removeTerm(db, "beta")).toBe(true);
    expect(await removeTerm(db, "beta")).toBe(false);
  });

  it("8: A2 resets every watermark in one batch, unconditionally for removeTerm", async () => {
    addSource({ source: "src_1", lastSyncedAt: "2026-02-01T00:00:00Z" });
    addSource({ source: "src_2", owner: "owner_2", repo: "repo_2", prefix: "F", lastSyncedAt: "2026-02-01T00:00:00Z" });

    await saveTerm(db, "acme", "name");
    expect(watermarks()).toEqual({ src_1: null, src_2: null });

    setAllWatermarks("2026-02-02T00:00:00Z");
    expect(await removeTerm(db, "acme")).toBe(true);
    expect(watermarks()).toEqual({ src_1: null, src_2: null });

    setAllWatermarks("2026-02-03T00:00:00Z");
    expect(await removeTerm(db, "never-stored")).toBe(false);
    expect(watermarks()).toEqual({ src_1: null, src_2: null });

    setAllWatermarks("2026-02-04T00:00:00Z");
    await resetSyncWatermarks(db);
    expect(watermarks()).toEqual({ src_1: null, src_2: null });

    setAllWatermarks("2026-02-05T00:00:00Z");
    await resetSyncWatermarks(db, "src_1");
    expect(watermarks()).toEqual({ src_1: null, src_2: "2026-02-05T00:00:00Z" });
  });

  it("9a: saveSource inserts a new row with backlog 0 and a NULL watermark", async () => {
    const result = await saveSource(db, {
      source: "src_1",
      owner: "owner_1",
      repo: "repo_1",
      prefix: "E",
      noticeLiveAt: "2026-01-01T00:00:00Z",
    });

    expect(result).toEqual({ ok: true });
    const stored = sourceRows()[0];
    expect(stored).toMatchObject({
      source: "src_1",
      owner: "owner_1",
      repo: "repo_1",
      prefix: "E",
      notice_live_at: "2026-01-01T00:00:00Z",
      backlog_released: 0,
      last_synced_at: null,
    });
  });

  it("9b: a same-identity save updates the notice, keeps the backlog flag and NULLs the watermark", async () => {
    addSource({ source: "src_1", backlogReleased: 1, lastSyncedAt: "2026-02-01T00:00:00Z" });

    const result = await saveSource(db, {
      source: "src_1",
      owner: "owner_1",
      repo: "repo_1",
      prefix: "E",
      noticeLiveAt: "2026-03-01T00:00:00Z",
    });

    expect(result).toEqual({ ok: true });
    const stored = sourceRows()[0];
    expect(stored?.notice_live_at).toBe("2026-03-01T00:00:00Z");
    expect(Number(stored?.backlog_released)).toBe(1);
    expect(stored?.last_synced_at).toBeNull();
  });

  it("9c: a second source claiming the same repository is a typed conflict and writes nothing", async () => {
    addSource({ source: "src_1", owner: "owner_1", repo: "repo_1", prefix: "E" });

    const result = await saveSource(db, {
      source: "src_2",
      owner: "owner_1",
      repo: "repo_1",
      prefix: "F",
      noticeLiveAt: null,
    });

    expect(result).toEqual({ ok: false, reason: "repository_conflict", conflictSource: "src_1" });
    expect(sourceRows()).toHaveLength(1);
  });

  it("9d: A1 freezes owner, repo and prefix on an existing source and names the changed fields", async () => {
    addSource({ source: "src_1", owner: "owner_1", repo: "repo_1", prefix: "E" });

    const repoChange = await saveSource(db, {
      source: "src_1",
      owner: "owner_1",
      repo: "repo_2",
      prefix: "E",
      noticeLiveAt: null,
    });
    expect(repoChange).toEqual({ ok: false, reason: "identity_frozen", fields: ["repo"] });

    const allChange = await saveSource(db, {
      source: "src_1",
      owner: "owner_9",
      repo: "repo_9",
      prefix: "Z",
      noticeLiveAt: null,
    });
    expect(allChange).toEqual({ ok: false, reason: "identity_frozen", fields: ["owner", "repo", "prefix"] });

    const stored = sourceRows()[0];
    expect(stored).toMatchObject({ owner: "owner_1", repo: "repo_1", prefix: "E" });
  });

  it("9e: A1 refuses a new source whose prefix differs only in case and writes nothing", async () => {
    addSource({ source: "src_1", owner: "owner_1", repo: "repo_1", prefix: "E" });

    const result = await saveSource(db, {
      source: "src_2",
      owner: "owner_2",
      repo: "repo_2",
      prefix: "e",
      noticeLiveAt: null,
    });

    expect(result).toEqual({ ok: false, reason: "prefix_conflict", conflictSource: "src_1" });
    expect(sourceRows()).toHaveLength(1);
  });

  it("10: releaseBacklog sets the flag, NULLs the watermark and refuses an unknown source", async () => {
    addSource({ source: "src_1", backlogReleased: 0, lastSyncedAt: "2026-02-01T00:00:00Z" });

    expect(await releaseBacklog(db, "src_1")).toBe(true);
    const stored = sourceRows()[0];
    expect(Number(stored?.backlog_released)).toBe(1);
    expect(stored?.last_synced_at).toBeNull();
    expect(await releaseBacklog(db, "src_404")).toBe(false);
  });

  it("11: an operator hide survives a title-changing sync", async () => {
    addSource({ source: "src_1" });
    addIssue({ ref: "E-1", override: "hide", title: "Old title", contentHash: "hash_old" });

    await upsertPublicIssue(db, write({ titlePublic: safe("New title"), contentHash: "hash_new" }));

    const stored = issueRow("E-1");
    expect(stored?.title_public).toBe("New title");
    expect(stored?.content_hash).toBe("hash_new");
    expect(stored?.operator_override).toBe("hide");
  });

  it("12: a released backlog moves the held row on the next read and keeps the security row held", async () => {
    addSource({ source: "src_1", backlogReleased: 0, noticeLiveAt: "2026-01-01T00:00:00Z" });
    const payload = [
      issuePayload(1, { title: "Internal queue item" }),
      issuePayload(2, { title: "Security fault", labels: [{ name: "security" }] }),
    ];
    const options = {
      token: "test-token",
      fetchImpl: fetchIssues(payload),
      now: () => new Date("2026-06-01T00:00:00Z"),
    };

    const first = await reconcilePublicIssues(db, options);
    expect(first.failed).toBe(0);
    expect(issueRow("E-1")?.visibility).toBe("held_backlog");
    expect(issueRow("E-2")?.visibility).toBe("held_security");

    expect(await releaseBacklog(db, "src_1")).toBe(true);
    const second = await reconcilePublicIssues(db, options);

    expect(second.failed).toBe(0);
    expect(issueRow("E-1")?.visibility).toBe("shown");
    expect(issueRow("E-2")?.visibility).toBe("held_security");
    expect(count("SELECT count(*) AS n FROM public_issues")).toBe(2);
  });

  it("13: hideLinkPath encodes the ref and listSources reads every stored source", async () => {
    addSource({ source: "src_1", owner: "owner_1", repo: "repo_1", prefix: "E" });
    addSource({ source: "src_2", owner: "owner_2", repo: "repo_2", prefix: "F" });

    expect(hideLinkPath("E-1")).toBe("/api/v1/admin/public-issues/E-1/hide");
    expect(hideLinkPath("E 1/x")).toBe("/api/v1/admin/public-issues/E%201%2Fx/hide");

    const sources = await listSources(db);
    expect(sources.map((entry) => entry.source)).toEqual(["src_1", "src_2"]);
    expect(sources[0]).toMatchObject({ owner: "owner_1", repo: "repo_1", prefix: "E" });
  });
});
