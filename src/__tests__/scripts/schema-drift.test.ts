import { describe, expect, it } from "vitest";
import { ACCEPTED_DIFFERENCES } from "../../../scripts/lib/schema-drift-accepted";
import {
  checkAcceptances,
  compareSchemas,
  stripForeignKeys,
  type SchemaColumn,
  type SchemaForeignKey,
  type SchemaIndex,
  type SchemaObject,
  type SchemaSnapshot,
  type SchemaTable,
} from "../../../scripts/lib/schema-drift";

interface TableSpec {
  sql?: string;
  columns?: SchemaColumn[];
  foreignKeys?: SchemaForeignKey[];
  indexes?: SchemaIndex[];
  strict?: number;
  wr?: number;
}

const column = (name: string, overrides: Partial<SchemaColumn> = {}): SchemaColumn => ({
  name,
  type: "TEXT",
  notNull: 0,
  dflt: null,
  pk: 0,
  ...overrides,
});

const table = (name: string, spec: TableSpec = {}): SchemaTable => ({
  name,
  sql: spec.sql ?? `CREATE TABLE ${name} (id TEXT PRIMARY KEY)`,
  columns: spec.columns ?? [column("id", { pk: 1 })],
  foreignKeys: spec.foreignKeys ?? [],
  indexes: spec.indexes ?? [],
  strict: spec.strict ?? 0,
  wr: spec.wr ?? 0,
});

const snapshot = (tables: SchemaTable[] = [], objects: SchemaObject[] = []): SchemaSnapshot => ({
  objects: [...tables.map((entry) => ({ type: "table", name: entry.name, sql: entry.sql })), ...objects],
  tables,
});

const keys = (differences: ReturnType<typeof compareSchemas>): string[] => differences.map((entry) => entry.key);

const fk = (overrides: Partial<SchemaForeignKey> = {}): SchemaForeignKey => ({
  from: "parent_id",
  table: "parent",
  to: "id",
  onDelete: "NO ACTION",
  onUpdate: "NO ACTION",
  ...overrides,
});

const childSql = (references: string, action = "NO ACTION", onUpdate = "NO ACTION"): string =>
  `CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT, FOREIGN KEY (parent_id) REFERENCES ${references}(id) ON DELETE ${action} ON UPDATE ${onUpdate})`;

describe("compareSchemas — formatting and literals", () => {
  it("should ignore comments, whitespace, keyword case and identifier quoting (case 1)", () => {
    const local = snapshot([table("users", {
      sql: 'CREATE TABLE "users" ( -- people\n  id TEXT PRIMARY KEY,\n  email TEXT NOT NULL DEFAULT \'x\'\n)',
      columns: [column("id", { pk: 1 }), column("email", { notNull: 1, dflt: "'x'" })],
    })]);
    const production = snapshot([table("users", {
      sql: 'create table users(\n  "id" text primary key, /* first */ [email] text not null default \'x\'\n)',
      columns: [column("id", { pk: 1 }), column("email", { notNull: 1, dflt: "'x'" })],
    })]);
    expect(compareSchemas(local, production)).toEqual([]);
  });

  it("should treat a single-quoted literal as data, not formatting (case 2)", () => {
    const local = snapshot([table("t", {
      sql: "CREATE TABLE t (status TEXT CHECK (status IN ('PENDING')))",
      columns: [column("status")],
    })]);
    const production = snapshot([table("t", {
      sql: "CREATE TABLE t (status TEXT CHECK (status IN ('pending')))",
      columns: [column("status")],
    })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:t:sql"]);
  });
});

describe("stripForeignKeys", () => {
  it("should remove table-level and column-level foreign-key clauses consistently (case 3)", () => {
    const tableLevel = "CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT, FOREIGN KEY (thread_id) REFERENCES ai_threads(id) ON DELETE CASCADE)";
    const columnLevel = "CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT REFERENCES ai_threads(id) ON DELETE CASCADE)";
    const withoutClauses = "CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT)";
    expect(stripForeignKeys(tableLevel)).toBe(stripForeignKeys(withoutClauses));
    expect(stripForeignKeys(columnLevel)).toBe(stripForeignKeys(withoutClauses));
  });

  it("should strip a CHAR(64) column-level REFERENCES with no space before it (A1)", () => {
    expect(stripForeignKeys("CREATE TABLE t (c CHAR(64) REFERENCES atlas_citations(citation_id))"))
      .toBe(stripForeignKeys("CREATE TABLE t (c CHAR(64))"));
  });

  it("should not fuse the column text when stripping REFERENCES before NOT NULL (A1)", () => {
    expect(stripForeignKeys("CREATE TABLE t (id TEXT PRIMARY KEY, x TEXT REFERENCES t(id) NOT NULL)"))
      .toBe(stripForeignKeys("CREATE TABLE t (id TEXT PRIMARY KEY, x TEXT NOT NULL)"));
  });
});

describe("compareSchemas — object presence", () => {
  it("should name a table on each side with the right direction (case 4)", () => {
    expect(keys(compareSchemas(snapshot([table("only_local")]), snapshot())))
      .toEqual(["object:table:only_local:only-in-migrations"]);
    expect(keys(compareSchemas(snapshot(), snapshot([table("only_prod")]))))
      .toEqual(["object:table:only_prod:only-in-production"]);
  });

  it("should name a trigger on each side and compare view text (case 4)", () => {
    const trigger: SchemaObject = { type: "trigger", name: "audit_trg", sql: "CREATE TRIGGER audit_trg AFTER INSERT ON t BEGIN SELECT 1; END" };
    expect(keys(compareSchemas(snapshot([], [trigger]), snapshot())))
      .toEqual(["object:trigger:audit_trg:only-in-migrations"]);
    expect(keys(compareSchemas(snapshot(), snapshot([], [trigger]))))
      .toEqual(["object:trigger:audit_trg:only-in-production"]);
    const viewLocal = snapshot([], [{ type: "view", name: "v", sql: "CREATE VIEW v AS SELECT 1" }]);
    const viewProduction = snapshot([], [{ type: "view", name: "v", sql: "CREATE VIEW v AS SELECT 2" }]);
    expect(keys(compareSchemas(viewLocal, viewProduction))).toEqual(["object:view:v:sql"]);
  });
});

describe("compareSchemas — columns", () => {
  it("should report missing, extra, type, NOT NULL, default and PK differences in one detail (case 5)", () => {
    const local = snapshot([table("t", {
      sql: "CREATE TABLE t (id TEXT PRIMARY KEY)",
      columns: [
        column("id", { pk: 1 }),
        column("name", { notNull: 1 }),
        column("created", { type: "DATETIME", dflt: "CURRENT_TIMESTAMP" }),
        column("amount", { type: "INTEGER" }),
        column("flag", { dflt: "'a'" }),
        column("legacy"),
        column("extra_local"),
      ],
    })]);
    const production = snapshot([table("t", {
      sql: "CREATE TABLE t (id TEXT PRIMARY KEY)",
      columns: [
        column("id", { pk: 1 }),
        column("name"),
        column("created", { type: "datetime", dflt: "current_timestamp" }),
        column("amount", { type: "REAL" }),
        column("flag", { dflt: "'b'" }),
        column("legacy", { pk: 1 }),
        column("extra_prod"),
      ],
    })]);
    const differences = compareSchemas(local, production);
    expect(keys(differences)).toEqual(["table:t:columns"]);
    const detail = differences[0].detail;
    expect(detail).toContain("missing in production: extra_local");
    expect(detail).toContain("only in production: extra_prod");
    expect(detail).toContain("column differs: name");
    expect(detail).toContain("column differs: amount");
    expect(detail).toContain("column differs: flag");
    expect(detail).toContain("column differs: legacy");
    expect(detail).toContain("column order differs");
    expect(detail).not.toContain("column differs: created");
  });

  it("should report a pure column-order difference (case 5)", () => {
    const local = snapshot([table("t", { columns: [column("a"), column("b")] })]);
    const production = snapshot([table("t", { columns: [column("b"), column("a")] })]);
    const differences = compareSchemas(local, production);
    expect(keys(differences)).toEqual(["table:t:columns"]);
    expect(differences[0].detail).toBe("column order differs");
  });
});

describe("compareSchemas — foreign keys", () => {
  it("should report a missing FK and no table-text difference (case 6)", () => {
    const local = snapshot([table("child", { sql: childSql("parent"), foreignKeys: [fk()] })]);
    const production = snapshot([table("child", { sql: "CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT)" })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:child:foreign_keys"]);
  });

  it("should report a different referenced table (case 6)", () => {
    const local = snapshot([table("child", { sql: childSql("parent"), foreignKeys: [fk()] })]);
    const production = snapshot([table("child", { sql: childSql("other_parent"), foreignKeys: [fk({ table: "other_parent" })] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:child:foreign_keys"]);
  });

  it("should report a different ON DELETE (case 6)", () => {
    const local = snapshot([table("child", { sql: childSql("parent", "CASCADE"), foreignKeys: [fk({ onDelete: "CASCADE" })] })]);
    const production = snapshot([table("child", { sql: childSql("parent"), foreignKeys: [fk()] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:child:foreign_keys"]);
  });

  it("should report a different ON UPDATE (case 6)", () => {
    const local = snapshot([table("child", { sql: childSql("parent", "NO ACTION", "CASCADE"), foreignKeys: [fk({ onUpdate: "CASCADE" })] })]);
    const production = snapshot([table("child", { sql: childSql("parent"), foreignKeys: [fk()] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:child:foreign_keys"]);
  });
});

describe("compareSchemas — indexes", () => {
  const index = (overrides: Partial<SchemaIndex> = {}): SchemaIndex => ({
    name: "idx_t_a",
    unique: 0,
    origin: "c",
    partial: 0,
    columns: ["a"],
    sql: "CREATE INDEX idx_t_a ON t(a)",
    ...overrides,
  });

  it("should report a missing explicit index (case 7)", () => {
    const local = snapshot([table("t", { columns: [column("a")], indexes: [index()] })]);
    const production = snapshot([table("t", { columns: [column("a")] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:t:indexes"]);
  });

  it("should report a changed column list (case 7)", () => {
    const local = snapshot([table("t", { columns: [column("a"), column("b")], indexes: [index({ columns: ["a", "b"], sql: "CREATE INDEX idx_t_a ON t(a,b)" })] })]);
    const production = snapshot([table("t", { columns: [column("a"), column("b")], indexes: [index()] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:t:indexes"]);
  });

  it("should report a changed partial-index WHERE (case 7)", () => {
    const local = snapshot([table("t", { columns: [column("a"), column("b")], indexes: [index({ partial: 1, sql: "CREATE INDEX idx_t_a ON t(a) WHERE b IS NULL" })] })]);
    const production = snapshot([table("t", { columns: [column("a"), column("b")], indexes: [index({ partial: 1, sql: "CREATE INDEX idx_t_a ON t(a) WHERE b IS NOT NULL" })] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:t:indexes"]);
  });

  it("should report a changed UNIQUE constraint (case 7)", () => {
    const local = snapshot([table("t", { columns: [column("a")], indexes: [index({ origin: "u", unique: 1, sql: null })] })]);
    const production = snapshot([table("t", { columns: [column("a")], indexes: [index({ origin: "u", unique: 0, sql: null })] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:t:indexes"]);
  });
});

describe("compareSchemas — table shape", () => {
  it("should report a CHECK change as table text (case 8)", () => {
    const local = snapshot([table("t", { sql: "CREATE TABLE t (status TEXT CHECK (status IN ('a')))", columns: [column("status")] })]);
    const production = snapshot([table("t", { sql: "CREATE TABLE t (status TEXT CHECK (status IN ('b')))", columns: [column("status")] })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:t:sql"]);
  });

  it("should report a STRICT change as table text (case 8)", () => {
    const local = snapshot([table("t", { strict: 1 })]);
    const production = snapshot([table("t", { strict: 0 })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:t:sql"]);
  });

  it("should report an FK-only change once, under foreign_keys (case 8)", () => {
    const local = snapshot([table("child", { sql: childSql("parent"), foreignKeys: [fk()] })]);
    const production = snapshot([table("child", { sql: "CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT)" })]);
    expect(keys(compareSchemas(local, production))).toEqual(["table:child:foreign_keys"]);
  });
});

describe("checkAcceptances", () => {
  it("should accept a listed difference, flag an unlisted one and a stale entry (case 9)", () => {
    const differences = [
      { key: "table:a:foreign_keys", detail: "1 local, 0 production" },
      { key: "table:b:sql", detail: "table text differs after foreign-key removal" },
    ];
    const accepted = [
      { key: "table:a:foreign_keys", reason: "known" },
      { key: "table:ghost:foreign_keys", reason: "known" },
    ];
    const result = checkAcceptances(differences, accepted);
    expect(keys(result.unaccepted)).toEqual(["table:b:sql"]);
    expect(result.stale.map((entry) => entry.key)).toEqual(["table:ghost:foreign_keys"]);
  });
});

describe("ACCEPTED_DIFFERENCES", () => {
  it("should hold unique, well-formed keys with non-empty reasons (case 10)", () => {
    const list = [...ACCEPTED_DIFFERENCES];
    const listKeys = list.map((entry) => entry.key);
    expect(new Set(listKeys).size).toBe(listKeys.length);
    for (const key of listKeys) expect(key).toMatch(/^(table|object|migration):[a-z0-9_:.-]+$/);
    for (const entry of list) expect(entry.reason.trim().length).toBeGreaterThan(0);
  });
});
