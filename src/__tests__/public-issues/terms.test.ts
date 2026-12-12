/**
 * EBATT-921 Sprint 2 — the D1 term loader (SPEC §4.6). Real SQLite through
 * scripts/lib/local-d1-sqlite.ts; the public-issues migration is located by its suffix, never by
 * number. The three name tables are minimal (only the columns the loader reads) so the test does
 * not depend on the 0003/0004/0086 migrations' unrelated columns and seeds. Their name columns are
 * nullable here only so the NULL-dropping case can be exercised; the production columns are NOT
 * NULL, and the loader is defensive either way.
 *
 * The adapter's `batch()` returns each statement's rows. Quote-view's adapter returns empty
 * `results` for every statement, which would make this loader read zero rows (pipeline lesson
 * "trap 8"); the single-batch assertion below fails loudly if that regression returns.
 *
 * All fixture names are invented; test 13 pins terms.ts against them (OD-53 g / guard 2).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  openSqlite,
  type SqliteDb,
} from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { loadRedactionTerms } from "@/lib/public-issues/terms";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const NAME_TERMS = ["Quorbitron Systems", "Veldtronic Labs"];
const ABUSE_TERMS = ["gribblefrot", "snazzlewump"];
const TENANT_NAME = "Fizzlewatt Power";
const ORG_NAME = "Marrowgate Manufacturing";
const MANUFACTURERS = ["Blunderbuss Cells", "Tintinnabulum Batteries"];
const ALL_NAMES = [...NAME_TERMS, ...ABUSE_TERMS, TENANT_NAME, ORG_NAME, ...MANUFACTURERS];

const dir = join(process.cwd(), "migrations");

/** The one migration file with `suffix` (the 0126 test's locator style). */
function migration(suffix: string): string {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
}

const sql = migration("public-issues");

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const sorted = (values: readonly string[]): string[] => [...values].sort();

interface Prepared {
  readonly sql: string;
  bind(...values: unknown[]): Prepared;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  raw(): Promise<Row[]>;
}

interface Harness {
  db: D1Database;
  batchCalls: Prepared[][];
}

/** A D1Database-shaped adapter whose batch returns each statement's real rows. */
function adapter(handle: SqliteDb): Harness {
  const rows = (query: string): Row[] => handle.prepare(query).all().map((row) => ({ ...row }));
  const batchCalls: Prepared[][] = [];
  const prepare = (query: string): Prepared => {
    const prepared: Prepared = {
      sql: query,
      bind: () => prepared,
      all: async () => ({ results: rows(query), success: true, meta: {} }),
      first: async () => rows(query)[0] ?? null,
      run: async () => ({ results: [], success: true, meta: {} }),
      raw: async () => rows(query),
    };
    return prepared;
  };
  const db = {
    prepare,
    dump: async () => new ArrayBuffer(0),
    exec: async () => ({ count: 0, duration: 0 }),
    batch: async (statements: Prepared[]): Promise<Result[]> => {
      batchCalls.push(statements);
      return statements.map((statement) => ({
        results: rows(statement.sql),
        success: true,
        meta: {},
      }));
    },
  };
  return { db: db as unknown as D1Database, batchCalls };
}

let handle: SqliteDb;
let harness: Harness;

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec(sql);
  handle.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT)");
  handle.exec("CREATE TABLE organisations (id TEXT PRIMARY KEY, name TEXT)");
  handle.exec("CREATE TABLE manufacturers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)");
  harness = adapter(handle);
});

afterEach(() => {
  handle.close();
});

/** The four operator-data sources from SPEC test 10. */
function seedBase(): void {
  const termRows = [
    ...NAME_TERMS.map((term) => `(${lit(term)}, 'name')`),
    ...ABUSE_TERMS.map((term) => `(${lit(term)}, 'abuse')`),
  ].join(", ");
  handle.exec(`INSERT INTO redaction_terms (term, kind) VALUES ${termRows}`);
  handle.exec(`INSERT INTO tenants (id, display_name) VALUES ('tenant-fixture', ${lit(TENANT_NAME)})`);
  handle.exec(`INSERT INTO organisations (id, name) VALUES ('org-fixture', ${lit(ORG_NAME)})`);
  const manufacturerRows = MANUFACTURERS.map((name) => `(${lit(name)})`).join(", ");
  handle.exec(`INSERT INTO manufacturers (name) VALUES ${manufacturerRows}`);
}

describe("EBATT-921 term loader — operator data", () => {
  it("10: every term and name lands in redact; only the abuse rows land in abuse", async () => {
    seedBase();
    handle.exec(`INSERT INTO manufacturers (name) VALUES (${lit(MANUFACTURERS[0])})`);

    const terms = await loadRedactionTerms(harness.db);
    expect(sorted(terms.redact)).toEqual(sorted(ALL_NAMES));
    expect(sorted(terms.abuse)).toEqual(sorted(ABUSE_TERMS));
  });

  it("11: case-blind de-dup keeps the first casing; empty, whitespace and NULL are dropped", async () => {
    seedBase();
    handle.exec(`INSERT INTO manufacturers (name) VALUES (${lit(MANUFACTURERS[0].toLowerCase())})`);
    handle.exec(`INSERT INTO manufacturers (name) VALUES (${lit(NAME_TERMS[0].toLowerCase())})`);
    handle.exec(`INSERT INTO redaction_terms (term, kind) VALUES ('', 'name'), ('   ', 'name')`);
    handle.exec("INSERT INTO tenants (id, display_name) VALUES ('null-tenant', NULL)");
    handle.exec("INSERT INTO organisations (id, name) VALUES ('blank-org', '   ')");

    const terms = await loadRedactionTerms(harness.db);

    // The redaction_terms row is loaded before manufacturers, so its casing must win.
    expect(terms.redact.filter((t) => t.toLowerCase() === NAME_TERMS[0].toLowerCase())).toEqual([
      NAME_TERMS[0],
    ]);
    expect(
      terms.redact.filter((t) => t.toLowerCase() === MANUFACTURERS[0].toLowerCase()),
    ).toHaveLength(1);
    expect(sorted(terms.redact)).toEqual(sorted(ALL_NAMES));
    expect(terms.redact).not.toContain("");
    expect(terms.redact).not.toContain("   ");
  });

  it("12: the loader issues one batch containing the four reads", async () => {
    seedBase();
    await loadRedactionTerms(harness.db);

    expect(harness.batchCalls).toHaveLength(1);
    expect(harness.batchCalls[0]).toHaveLength(4);
    const joined = harness.batchCalls[0]
      .map((statement) => statement.sql)
      .join("\n");
    for (const table of ["redaction_terms", "tenants", "organisations", "manufacturers"]) {
      expect(joined, table).toContain(table);
    }
  });

  it("13: terms.ts hard-codes none of the fixture names", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/public-issues/terms.ts"),
      "utf-8",
    ).toLowerCase();
    for (const name of ALL_NAMES) {
      expect(source, name).not.toContain(name.toLowerCase());
    }
  });
});
