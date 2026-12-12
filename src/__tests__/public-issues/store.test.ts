/**
 * EBATT-921 Sprint 4: the public_issues upsert over real SQLite (Node 22 `node:sqlite`). The
 * migration is located by its `public-issues` suffix so a renumber is a rename, not an edit.
 *
 * Proves: a full insert, an operator `operator_override`/`detail_shown` surviving a sync that
 * changes every computed column, detail truncation at PUBLIC_ISSUE_DETAIL_MAX, the detailAllowed
 * NULL rule, idempotence and a failed insert leaving no partial row. A2's brand is exercised by
 * one plain-string write that only type-checks with `@ts-expect-error`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { PUBLIC_ISSUE_DETAIL_MAX } from "@/lib/public-issues/types";
import { redact } from "@/lib/public-issues/redact";
import { upsertPublicIssue, type PublicIssueWrite } from "@/lib/public-issues/store";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const sql = migration("public-issues");
const SOURCE = "src_1";

/** The only legitimate `RedactedText` producer (A2). */
const safe = (text: string): ReturnType<typeof redact>["text"] =>
  redact({ text, terms: [], sourcePrefix: "E" }).text;

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** A D1Database-shaped adapter over `node:sqlite`; the store needs only bind().run(). */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const statement = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = values;
        return prepared;
      },
      all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
      first: async () => statement.all(...args)[0] ?? null,
      run: async () => {
        statement.run(...args);
        return { results: [], success: true, meta: {} };
      },
    };
    return prepared;
  };
  return { prepare } as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] => handle.prepare(query).all();
const read = (ref = "E-1"): Row | undefined =>
  rows(`SELECT * FROM public_issues WHERE ref = '${ref}'`)[0];
const count = (query: string): number => Number(rows(query)[0]?.n);

/** A complete write with branded strings; `overrides` replace one or more fields. */
function write(overrides: Partial<PublicIssueWrite> = {}): PublicIssueWrite {
  return {
    ref: "E-1",
    source: SOURCE,
    issueNumber: 1,
    kind: "fault",
    origin: "internal",
    area: null,
    titlePublic: safe("A public title"),
    detailPublic: safe("A public detail"),
    detailAllowed: true,
    state: "Logged",
    visibility: "shown",
    openedAt: "2026-12-01T00:00:00Z",
    closedAt: null,
    syncedAt: "2026-12-02T00:00:00Z",
    contentHash: "hash_1",
    ...overrides,
  };
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec(sql);
  handle.exec("PRAGMA foreign_keys = ON;");
  handle.exec(
    `INSERT INTO public_issue_sources (source, owner, repo, prefix)
     VALUES ('${SOURCE}', 'owner_1', 'repo_1', 'E')`,
  );
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-921 — public_issues upsert", () => {
  it("1: an insert writes every computed column, detail_shown 0 and operator_override NULL", async () => {
    await upsertPublicIssue(db, write());

    const row = read();
    expect(row).toBeDefined();
    expect(row?.ref).toBe("E-1");
    expect(row?.source).toBe(SOURCE);
    expect(Number(row?.issue_number)).toBe(1);
    expect(row?.kind).toBe("fault");
    expect(row?.origin).toBe("internal");
    expect(row?.area).toBeNull();
    expect(row?.title_public).toBe("A public title");
    expect(row?.detail_public).toBe("A public detail");
    expect(Number(row?.detail_shown)).toBe(0);
    expect(row?.state).toBe("Logged");
    expect(row?.visibility).toBe("shown");
    expect(row?.operator_override).toBeNull();
    expect(row?.opened_at).toBe("2026-12-01T00:00:00Z");
    expect(row?.closed_at).toBeNull();
    expect(row?.synced_at).toBe("2026-12-02T00:00:00Z");
    expect(row?.content_hash).toBe("hash_1");
  });

  it("2: a sync updates computed columns but keeps operator_override and detail_shown", async () => {
    await upsertPublicIssue(db, write());
    handle.exec(
      "UPDATE public_issues SET operator_override = 'hide', detail_shown = 1 WHERE ref = 'E-1'",
    );

    await upsertPublicIssue(
      db,
      write({
        titlePublic: safe("An updated public title"),
        state: "Done",
        visibility: "held_filter",
        syncedAt: "2026-12-03T00:00:00Z",
        contentHash: "hash_2",
      }),
    );

    const row = read();
    expect(row?.title_public).toBe("An updated public title");
    expect(row?.state).toBe("Done");
    expect(row?.visibility).toBe("held_filter");
    expect(row?.synced_at).toBe("2026-12-03T00:00:00Z");
    expect(row?.content_hash).toBe("hash_2");
    expect(row?.operator_override).toBe("hide");
    expect(Number(row?.detail_shown)).toBe(1);
  });

  it("3: a detail longer than PUBLIC_ISSUE_DETAIL_MAX is stored as its first 400 characters", async () => {
    const long = "detail ".repeat(70);
    const redacted = safe(long);
    expect(redacted.length).toBeGreaterThan(PUBLIC_ISSUE_DETAIL_MAX);

    await upsertPublicIssue(db, write({ detailPublic: redacted }));

    const stored = String(read()?.detail_public ?? "");
    expect(stored).toBe(redacted.slice(0, PUBLIC_ISSUE_DETAIL_MAX));
    expect(stored.length).toBe(PUBLIC_ISSUE_DETAIL_MAX);
  });

  it("4: a NULL detail stays NULL and detailAllowed false also writes NULL", async () => {
    await upsertPublicIssue(db, write({ detailPublic: null }));
    expect(read()?.detail_public).toBeNull();

    await upsertPublicIssue(
      db,
      write({ detailPublic: safe("A detail that must not be shown"), detailAllowed: false }),
    );
    expect(read()?.detail_public).toBeNull();
  });

  it("5: the same write twice is idempotent and a failed insert leaves no partial row", async () => {
    const one = write();
    await upsertPublicIssue(db, one);
    await upsertPublicIssue(db, one);

    expect(count("SELECT count(*) AS n FROM public_issues")).toBe(1);
    const row = read();
    expect(row?.title_public).toBe("A public title");
    expect(row?.content_hash).toBe("hash_1");

    await expect(
      upsertPublicIssue(db, write({ ref: "E-2", issueNumber: 2, source: "unknown_source" })),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/);
    expect(count("SELECT count(*) AS n FROM public_issues WHERE ref = 'E-2'")).toBe(0);
  });

  it("A2: a plain string is not assignable to titlePublic", async () => {
    const plain: PublicIssueWrite = {
      ...write({ ref: "E-3", issueNumber: 3 }),
      // @ts-expect-error titlePublic is RedactedText; a plain string must not type-check (A2)
      titlePublic: "plain title",
    };

    await upsertPublicIssue(db, plain);
    expect(read("E-3")?.title_public).toBe("plain title");
  });
});
