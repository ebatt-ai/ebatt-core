/**
 * EBATT-934 Sprint 2 — the GitHub → D1 reconcile (SPEC §5 cases 1–9 plus A3 case 10b) over real
 * SQLite (Node 22 `node:sqlite`) with a stubbed fetch. The migration is located by its
 * `public-issues` suffix, and the D1 adapter honours bind values AND implements `batch`: the term
 * loader calls `batch`, the hash read and the watermark update bind, so either half alone would
 * break idempotence (a term-less loader rewrites every row) or the watermark.
 *
 * Every fixture value is invented; no network, no wall clock, no `it.skip`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { PublicIssueSource } from "@/lib/public-issues/types";
import { reconcilePublicIssues, type ReconcileOptions } from "@/lib/public-issues/reconcile";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const MIGRATION_SQL: string = (() => {
  const files = readdirSync(dir).filter((f) => /^\d{4}_public-issues\.sql$/.test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *public-issues.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
})();

const EMAIL = "jane.doe@example.test";
const PAGE_PATH = "/design-studio/workbench";
const DESCRIPTION = "The save button does nothing.";

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/** The exact widget body shape from src/lib/feedback/github-client.ts:18-44 (invented values). */
const WIDGET_BODY = [
  "| Field | Value |",
  "|-------|-------|",
  "| Type | bug |",
  "| Priority | high |",
  "| Category | ui |",
  `| Page | ${PAGE_PATH} |`,
  `| Reporter | ${EMAIL} |`,
  "| User Agent | test-agent |",
  "",
  "## Description",
  "",
  DESCRIPTION,
  "",
  "## Screenshot",
  "",
  "[Screenshot (admins only)](https://example.test/shot.png)",
  "",
  "---",
  "*Submitted via in-app feedback widget*",
].join("\n");

interface Statement {
  readonly query: string;
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

interface Harness {
  db: D1Database;
  prepareCalls: string[];
  batchCalls: string[][];
}

/** A D1Database-shaped adapter: `bind` honours values and `batch` returns each statement's rows. */
function adapter(handle: SqliteDb): Harness {
  const prepareCalls: string[] = [];
  const batchCalls: string[][] = [];
  const sqlite = (query: string): { all: (...args: unknown[]) => Row[]; run: (...args: unknown[]) => unknown } =>
    handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => unknown;
    };
  const rows = (query: string, args: unknown[]): Row[] =>
    sqlite(query).all(...args).map((row) => ({ ...row }));
  const prepare = (query: string): Statement => {
    prepareCalls.push(query);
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
      batchCalls.push(statements.map((statement) => statement.query));
      const results: Result[] = [];
      for (const statement of statements) results.push(await statement.all());
      return results;
    },
  };
  return { db: db as unknown as D1Database, prepareCalls, batchCalls };
}

interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

type Handler = (url: URL) => Response;

/** A URL-keyed fetch stub that records every call. */
function urlKeyedFetch(handler: Handler): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), init });
    return handler(url);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(payload: unknown, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** Serves `pages[page-1]`, adding a same-origin `rel="next"` Link while a further page exists. */
function paginate(pages: unknown[][]): Handler {
  return (url) => {
    const page = Number(url.searchParams.get("page") ?? "1");
    const headers: Record<string, string> = {};
    if (page < pages.length) {
      const next = new URL(url.toString());
      next.searchParams.set("page", String(page + 1));
      headers.link = `<${next.toString()}>; rel="next"`;
    }
    return jsonResponse(pages[page - 1] ?? [], headers);
  };
}

/** A deterministic clock: base, +1 min, +2 min, … */
function scriptedClock(base = "2026-06-01T00:00:00Z"): () => Date {
  let tick = 0;
  return () => new Date(Date.parse(base) + tick++ * 60_000);
}

function issue(number: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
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

let handle: SqliteDb;
let harness: Harness;

const rows = (query: string): Row[] => handle.prepare(query).all().map((row) => ({ ...row }));
const issueRows = (): Row[] => rows("SELECT * FROM public_issues ORDER BY ref");
const row = (ref: string): Row | undefined =>
  rows(`SELECT * FROM public_issues WHERE ref = ${lit(ref)}`)[0];
const sourceRow = (source = "src_1"): Row | undefined =>
  rows(`SELECT * FROM public_issue_sources WHERE source = ${lit(source)}`)[0];

/** One public_issue_sources row; all fixture values are invented. */
function seedSource(overrides: Partial<PublicIssueSource> & { source: string }): void {
  const full: PublicIssueSource = {
    source: overrides.source,
    owner: overrides.owner ?? "acme",
    repo: overrides.repo ?? "widgets",
    prefix: overrides.prefix ?? "E",
    notice_live_at: overrides.notice_live_at ?? "2026-01-01T00:00:00Z",
    backlog_released: overrides.backlog_released ?? 1,
    last_synced_at: overrides.last_synced_at ?? null,
  };
  const nullable = (value: string | null): string => (value === null ? "NULL" : lit(value));
  handle.exec(
    `INSERT INTO public_issue_sources
       (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
     VALUES (${lit(full.source)}, ${lit(full.owner)}, ${lit(full.repo)}, ${lit(full.prefix)},
       ${nullable(full.notice_live_at)}, ${full.backlog_released}, ${nullable(full.last_synced_at)})`,
  );
}

function options(
  fetchImpl: typeof fetch,
  now: () => Date,
  overrides: Partial<ReconcileOptions> = {},
): ReconcileOptions {
  return { token: "test-token", fetchImpl, now, ...overrides };
}

/** The case 1/2 fixture: a closed internal issue, an open security issue, a PR and an in-app issue. */
function pageOne(): unknown[] {
  return [
    issue(1, {
      title: "Closed task",
      state: "closed",
      state_reason: "completed",
      closed_at: "2026-02-02T00:00:00Z",
    }),
    issue(2, { title: "Urgent security thing", labels: [{ name: "security" }] }),
    { ...issue(90), pull_request: { url: "https://api.github.com/pulls/90" } },
  ];
}

function pageTwo(): unknown[] {
  return [
    issue(3, {
      title: `Broken for ${EMAIL}`,
      body: WIDGET_BODY,
      labels: ["source:in-app"],
      created_at: "2026-02-03T00:00:00Z",
    }),
  ];
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec(MIGRATION_SQL);
  handle.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT)");
  handle.exec("CREATE TABLE organisations (id TEXT PRIMARY KEY, name TEXT)");
  handle.exec("CREATE TABLE manufacturers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)");
  harness = adapter(handle);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  handle.close();
});

describe("EBATT-934 reconcile", () => {
  it("1: classifies a two-page source into shown/held_security/held_filter and advances the watermark", async () => {
    seedSource({ source: "src_1", backlog_released: 0 });
    const fetchState = urlKeyedFetch(paginate([pageOne(), pageTwo()]));
    const clock = scriptedClock();

    const result = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, clock));

    expect(result).toMatchObject({
      configured: true,
      full: false,
      sources: 1,
      failed: 0,
      processed: 3,
      skipped: 1,
      changed: 3,
      failures: [],
    });
    expect(result.counts).toEqual({
      shown: 1,
      held_security: 1,
      held_filter: 1,
      held_backlog: 0,
      hidden_spam: 0,
    });
    expect(issueRows().map((entry) => entry.ref)).toEqual(["E-1", "E-2", "E-3"]);
    expect(row("E-1")).toMatchObject({
      state: "Done",
      kind: "task",
      origin: "internal",
      visibility: "shown",
    });
    expect(row("E-2")).toMatchObject({
      state: "Logged",
      origin: "internal",
      visibility: "held_security",
    });
    expect(row("E-3")).toMatchObject({
      state: "Not yet reviewed",
      origin: "in-app",
      visibility: "held_filter",
    });
    expect(sourceRow()?.last_synced_at).toBe("2026-06-01T00:01:00.000Z");
  });

  it("2: stores only the A7 Description section and no metadata, page path, screenshot or footer", async () => {
    seedSource({ source: "src_1", backlog_released: 0 });
    const fetchState = urlKeyedFetch(paginate([pageOne(), pageTwo()]));

    await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));

    const inApp = row("E-3");
    expect(inApp?.detail_public).toBe(DESCRIPTION);
    for (const entry of issueRows()) {
      const json = JSON.stringify(entry);
      expect(json).not.toContain(EMAIL);
      expect(json).not.toContain(PAGE_PATH);
      expect(json).not.toContain("[Screenshot");
      expect(json).not.toContain("Submitted via in-app");
    }
    expect(String(inApp?.title_public)).toContain("[removed]");
    expect(String(inApp?.title_public)).not.toContain(EMAIL);
  });

  it("3: a second sync with identical data writes nothing and changes no column but the watermark", async () => {
    seedSource({ source: "src_1", backlog_released: 0 });
    const fetchState = urlKeyedFetch(paginate([pageOne(), pageTwo()]));
    const clock = scriptedClock();

    const first = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, clock));
    const before = issueRows();
    const watermarkBefore = sourceRow()?.last_synced_at;
    const second = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, clock));
    const after = issueRows();

    expect(second.counts).toEqual(first.counts);
    expect(second.changed).toBe(0);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
    expect(sourceRow()?.last_synced_at).not.toBe(watermarkBefore);
  });

  it("4: a changed issue updates computed columns but keeps operator_override and detail_shown", async () => {
    seedSource({ source: "src_1" });
    const firstFetch = urlKeyedFetch(paginate([[issue(1, { title: "Original title" })]]));
    await reconcilePublicIssues(harness.db, options(firstFetch.fetchImpl, scriptedClock()));
    handle.exec("UPDATE public_issues SET operator_override = 'hide', detail_shown = 1 WHERE ref = 'E-1'");

    const secondFetch = urlKeyedFetch(
      paginate([
        [
          issue(1, {
            title: "Updated title",
            state: "closed",
            state_reason: "completed",
            closed_at: "2026-02-09T00:00:00Z",
          }),
        ],
      ]),
    );
    const result = await reconcilePublicIssues(harness.db, options(secondFetch.fetchImpl, scriptedClock()));

    expect(result.changed).toBe(1);
    const updated = row("E-1");
    expect(updated?.title_public).toBe("Updated title");
    expect(updated?.state).toBe("Done");
    expect(updated?.closed_at).toBe("2026-02-09T00:00:00Z");
    expect(updated?.operator_override).toBe("hide");
    expect(Number(updated?.detail_shown)).toBe(1);
  });

  it("5: a 401 for the only source writes nothing and leaves its watermark NULL", async () => {
    seedSource({ source: "src_1" });
    const fetchState = urlKeyedFetch(() => jsonResponse({ message: "Bad credentials" }, {}, 401));

    const result = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));

    expect(result).toMatchObject({ sources: 1, failed: 1, processed: 0, changed: 0 });
    expect(result.failures).toEqual([{ source: "src_1", reason: "unauthorized", status: 401 }]);
    expect(issueRows()).toHaveLength(0);
    expect(sourceRow()?.last_synced_at).toBeNull();
  });

  it("6: one source's 401 does not stop the next source's sync", async () => {
    seedSource({ source: "src_a", owner: "acme", repo: "alpha", prefix: "A" });
    seedSource({ source: "src_b", owner: "acme", repo: "beta", prefix: "B" });
    const fetchState = urlKeyedFetch((url) => {
      if (url.pathname.includes("/repos/acme/alpha/")) return jsonResponse({}, {}, 401);
      return paginate([
        [issue(7, { title: "Beta item", state: "closed", state_reason: "completed", closed_at: "2026-02-05T00:00:00Z" })],
      ])(url);
    });

    const result = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));

    expect(result.failed).toBe(1);
    expect(result.counts.shown).toBe(1);
    expect(result.processed).toBe(1);
    expect(sourceRow("src_b")?.last_synced_at).not.toBeNull();
    expect(sourceRow("src_a")?.last_synced_at).toBeNull();
  });

  it("7: a null token returns configured false without touching D1 or fetch", async () => {
    let prepareCalls = 0;
    let fetchCalls = 0;
    const db = {
      prepare: () => {
        prepareCalls += 1;
        throw new Error("D1 must not be touched");
      },
    } as unknown as D1Database;
    const fetchImpl = (async (): Promise<Response> => {
      fetchCalls += 1;
      throw new Error("fetch must not be called");
    }) as typeof fetch;

    const result = await reconcilePublicIssues(db, { token: null, fetchImpl });

    expect(result.configured).toBe(false);
    expect(prepareCalls).toBe(0);
    expect(fetchCalls).toBe(0);
  });

  it("8: full false sends since=<watermark>; full true sends none", async () => {
    seedSource({ source: "src_1", last_synced_at: "2026-03-01T00:00:00Z" });
    const fetchState = urlKeyedFetch(paginate([[]]));

    await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));
    await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock(), { full: true }));

    expect(fetchState.calls).toHaveLength(2);
    expect(new URL(fetchState.calls[0].url).searchParams.get("since")).toBe("2026-03-01T00:00:00Z");
    expect(new URL(fetchState.calls[1].url).searchParams.has("since")).toBe(false);
  });

  it("9: an abuse term holds the in-app title and a tenant name is stored as [removed]", async () => {
    handle.exec("INSERT INTO redaction_terms (term, kind) VALUES ('gribblefrot', 'abuse')");
    handle.exec("INSERT INTO tenants (id, display_name) VALUES ('t-1', 'Quorbitron Systems')");
    seedSource({ source: "src_1" });
    const fetchState = urlKeyedFetch(
      paginate([
        [
          issue(1, { title: "The gribblefrot widget misbehaves", labels: ["source:in-app"] }),
          issue(2, { title: "Quorbitron Systems invoice is wrong", labels: ["source:in-app"] }),
        ],
      ]),
    );

    const result = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));

    expect(result.counts.held_filter).toBe(1);
    expect(result.counts.shown).toBe(1);
    expect(row("E-1")?.visibility).toBe("held_filter");
    expect(row("E-2")?.visibility).toBe("shown");
    expect(String(row("E-2")?.title_public)).toContain("[removed]");
    expect(JSON.stringify(row("E-2"))).not.toContain("Quorbitron Systems");
  });

  it("10b(i): a full read re-redacts a stored title after a term is added", async () => {
    seedSource({ source: "src_1" });
    const fetchState = urlKeyedFetch(paginate([[issue(1, { title: "Zephyrion Works outage" })]]));
    await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));
    expect(row("E-1")?.title_public).toBe("Zephyrion Works outage");

    handle.exec("INSERT INTO redaction_terms (term, kind) VALUES ('Zephyrion Works', 'name')");
    const result = await reconcilePublicIssues(
      harness.db,
      options(fetchState.fetchImpl, scriptedClock(), { full: true }),
    );

    expect(result.changed).toBe(1);
    expect(String(row("E-1")?.title_public)).toContain("[removed]");
    expect(String(row("E-1")?.title_public)).not.toContain("Zephyrion Works");
  });

  it("10b(ii): a full read re-classifies a held_backlog row after backlog_released flips", async () => {
    seedSource({ source: "src_1", backlog_released: 0 });
    const fetchState = urlKeyedFetch(paginate([[issue(1, { title: "Backlog item" })]]));
    await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));
    expect(row("E-1")?.visibility).toBe("held_backlog");

    handle.exec("UPDATE public_issue_sources SET backlog_released = 1 WHERE source = 'src_1'");
    const result = await reconcilePublicIssues(
      harness.db,
      options(fetchState.fetchImpl, scriptedClock(), { full: true }),
    );

    expect(result.changed).toBe(1);
    expect(row("E-1")?.visibility).toBe("shown");
  });

  it("10c: a source whose term load throws is reported as reason exception and does not stop the run", async () => {
    seedSource({ source: "src_1" });
    const fetchState = urlKeyedFetch(paginate([[issue(1, { title: "Throwing source" })]]));
    const failingDb = {
      ...harness.db,
      batch: async (): Promise<never> => {
        throw new Error("terms unavailable");
      },
    } as unknown as D1Database;

    const result = await reconcilePublicIssues(failingDb, options(fetchState.fetchImpl, scriptedClock()));

    expect(result).toMatchObject({ sources: 1, failed: 1, processed: 0, changed: 0 });
    expect(result.failures).toEqual([{ source: "src_1", reason: "exception" }]);
    expect(issueRows()).toHaveLength(0);
    expect(sourceRow()?.last_synced_at).toBeNull();
    const logged = vi.mocked(console.error).mock.calls
      .map((call) => String(call[0]))
      .find((entry) => entry.includes('"reason":"exception"'));
    expect(logged).toBeDefined();
    expect(JSON.parse(logged as string)).toMatchObject({
      event: "public_issues_sync_source_error",
      source: "src_1",
      reason: "exception",
      message: "terms unavailable",
    });
  });

  it("12: never stores a type:testimonial notice", async () => {
    seedSource({ source: "src_1" });
    const fetchState = urlKeyedFetch(paginate([[issue(1, { labels: ["type:testimonial"] })]]));

    const result = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));

    expect(result).toMatchObject({
      configured: true,
      sources: 1,
      failed: 0,
      processed: 0,
      skipped: 1,
      changed: 0,
    });
    expect(result.counts).toEqual({
      shown: 0,
      held_security: 0,
      held_filter: 0,
      held_backlog: 0,
      hidden_spam: 0,
    });
    expect(issueRows()).toHaveLength(0);
  });

  it("11: a mid-sync watermark reset survives and the next sync still advances it (A2b)", async () => {
    seedSource({ source: "src_1", last_synced_at: "2026-03-01T00:00:00Z" });
    let reset = false;
    const fetchState = urlKeyedFetch((url) => {
      if (!reset) {
        reset = true;
        handle.exec("UPDATE public_issue_sources SET last_synced_at = NULL WHERE source = 'src_1'");
      }
      return paginate([[issue(1, { title: "Mid-sync reset" })]])(url);
    });

    const first = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));

    expect(first.failed).toBe(0);
    expect(first.processed).toBe(1);
    expect(sourceRow()?.last_synced_at).toBeNull();

    const second = await reconcilePublicIssues(harness.db, options(fetchState.fetchImpl, scriptedClock()));

    expect(second.failed).toBe(0);
    expect(sourceRow()?.last_synced_at).not.toBeNull();
  });
});
