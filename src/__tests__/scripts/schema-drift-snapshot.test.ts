/**
 * EBATT-987 Sprint 2: the snapshot reader, the local migrations build and the command's check
 * over injectable query functions. Real `node:sqlite` in-memory databases, no wrangler and no
 * network: `runWranglerRead` is only called with statements its read-only guard refuses.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runCheck, runWranglerRead } from "../../../scripts/check-schema-drift";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import {
  buildLocalSchema,
  readSnapshot,
  SNAPSHOT_QUERIES,
} from "../../../scripts/lib/schema-drift-snapshot";

type Row = Record<string, unknown>;

const rowsOf = (db: SqliteDb) => (sql: string): Row[] =>
  db.prepare(sql).all().map((row) => ({ ...row }));

const handles: SqliteDb[] = [];
const dirs: string[] = [];

function fixtureDb(...ddl: string[]): SqliteDb {
  const db = openSqlite(":memory:");
  handles.push(db);
  for (const statement of ddl) db.exec(statement);
  return db;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "schema-drift-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (handles.length > 0) handles.pop()?.close();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const PARENT = "CREATE TABLE parent (id TEXT PRIMARY KEY)";
const CHILD_FK =
  "CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT, FOREIGN KEY (parent_id) REFERENCES parent(id) ON DELETE CASCADE)";
const CHILD_NO_FK = "CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT)";

describe("readSnapshot (case 1)", () => {
  it("should return objects, columns, the FK action, index SQL, a partial index and STRICT", () => {
    const db = fixtureDb(
      PARENT,
      `CREATE TABLE child (
        id TEXT PRIMARY KEY,
        parent_id TEXT NOT NULL DEFAULT 'x',
        FOREIGN KEY (parent_id) REFERENCES parent(id) ON DELETE CASCADE
      )`,
      "CREATE INDEX idx_child_parent ON child(parent_id)",
      "CREATE UNIQUE INDEX idx_child_partial ON child(parent_id) WHERE parent_id IS NOT NULL",
      "CREATE TRIGGER child_audit AFTER INSERT ON child BEGIN SELECT 1; END",
      "CREATE TABLE strict_t (id TEXT PRIMARY KEY) STRICT",
    );
    const snapshot = readSnapshot(rowsOf(db));

    const names = snapshot.objects.map((object) => object.name);
    expect(names).toEqual(expect.arrayContaining(["parent", "child", "strict_t", "child_audit"]));
    expect(names.filter((name) => name.startsWith("sqlite_"))).toEqual([]);

    const child = snapshot.tables.find((table) => table.name === "child");
    expect(child?.foreignKeys).toEqual([
      { from: "parent_id", table: "parent", to: "id", onDelete: "CASCADE", onUpdate: "NO ACTION" },
    ]);
    const parentId = child?.columns.find((column) => column.name === "parent_id");
    expect(parentId).toMatchObject({ type: "TEXT", notNull: 1, dflt: "'x'" });

    const created = child?.indexes.find((index) => index.name === "idx_child_parent");
    expect(created?.origin).toBe("c");
    expect(created?.sql).toContain("CREATE INDEX idx_child_parent");
    const partial = child?.indexes.find((index) => index.name === "idx_child_partial");
    expect(partial).toMatchObject({ partial: 1, unique: 1 });

    expect(snapshot.tables.find((table) => table.name === "strict_t")?.strict).toBe(1);
    expect(snapshot.objects.find((object) => object.name === "child_audit")?.type).toBe("trigger");
  });
});

describe("buildLocalSchema (case 2)", () => {
  it("should apply only the migrations production recorded and report pending and unknown names", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "0001_a.sql"), "CREATE TABLE a (id TEXT PRIMARY KEY);\n");
    writeFileSync(join(dir, "0002_b.sql"), "CREATE TABLE b (id TEXT PRIMARY KEY);\n");
    writeFileSync(join(dir, "0003_c.sql"), "CREATE TABLE c (id TEXT PRIMARY KEY);\n");

    const built = buildLocalSchema(dir, new Set(["0001_a.sql", "0002_b.sql", "9999_missing.sql"]));
    try {
      const snapshot = readSnapshot(rowsOf(built.db));
      expect(built.applied).toEqual(["0001_a.sql", "0002_b.sql"]);
      expect(built.pending).toEqual(["0003_c.sql"]);
      expect(built.unknown).toEqual(["9999_missing.sql"]);
      const names = snapshot.tables.map((table) => table.name);
      expect(names).toEqual(["a", "b"]);
      expect(names).not.toContain("c");
    } finally {
      built.db.close();
    }
  });
});

describe("runCheck (cases 3 and 4)", () => {
  it("should name an unaccepted foreign-key difference", () => {
    const local = fixtureDb(PARENT, CHILD_FK);
    const production = fixtureDb(PARENT, CHILD_NO_FK);
    const result = runCheck({
      migrationsDir: tempDir(),
      applied: [],
      localQuery: rowsOf(local),
      productionQuery: rowsOf(production),
      accepted: [],
    });
    expect(result.unaccepted.map((difference) => difference.key)).toEqual(["table:child:foreign_keys"]);
  });

  it("should accept a listed difference and report a listed key with no difference as stale", () => {
    const local = fixtureDb(PARENT, CHILD_FK);
    const production = fixtureDb(PARENT, CHILD_NO_FK);
    const base = {
      migrationsDir: tempDir(),
      applied: [],
      localQuery: rowsOf(local),
      productionQuery: rowsOf(production),
    };

    const withGhost = runCheck({
      ...base,
      accepted: [
        { key: "table:child:foreign_keys", reason: "fixture" },
        { key: "table:ghost:foreign_keys", reason: "fixture" },
      ],
    });
    expect(withGhost.unaccepted).toEqual([]);
    expect(withGhost.stale.map((entry) => entry.key)).toEqual(["table:ghost:foreign_keys"]);

    const acceptedOnly = runCheck({
      ...base,
      accepted: [{ key: "table:child:foreign_keys", reason: "fixture" }],
    });
    expect(acceptedOnly.unaccepted).toEqual([]);
    expect(acceptedOnly.stale).toEqual([]);
  });
});

describe("the read-only guard (case 5)", () => {
  it("should refuse a write and a second statement before wrangler starts", () => {
    expect(() => runWranglerRead("UPDATE users SET role = 'admin'")).toThrow(/refusing/);
    expect(() => runWranglerRead("SELECT 1; SELECT 2")).toThrow(/refusing/);
  });

  it("should keep every snapshot query a single SELECT", () => {
    for (const statement of Object.values(SNAPSHOT_QUERIES)) {
      expect(statement).toMatch(/^\s*SELECT\b/i);
      expect(statement).not.toContain(";");
    }
  });
});

describe("an applied migration absent from the checkout (A2, case 6)", () => {
  it("should become an unaccepted migration difference and pass when accepted", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "0001_a.sql"), "CREATE TABLE a (id TEXT PRIMARY KEY);\n");
    const production = fixtureDb("CREATE TABLE a (id TEXT PRIMARY KEY)");
    const input = {
      migrationsDir: dir,
      applied: ["0001_a.sql", "9999_missing.sql"],
      productionQuery: rowsOf(production),
    };

    const result = runCheck({ ...input, accepted: [] });
    expect(result.unknown).toEqual(["9999_missing.sql"]);
    expect(result.unaccepted.map((difference) => difference.key)).toEqual([
      "migration:9999_missing.sql:only-in-production",
    ]);

    const accepted = runCheck({
      ...input,
      accepted: [{ key: "migration:9999_missing.sql:only-in-production", reason: "fixture" }],
    });
    expect(accepted.unaccepted).toEqual([]);
    expect(accepted.stale).toEqual([]);
  });
});
