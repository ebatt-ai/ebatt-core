/**
 * §8.A EBATT-987: the schema-drift comparator on local SQLite only. A matching pair passes, one
 * REFERENCES removed is named, a stale accepted entry fails, and the real migrations build runs.
 * No wrangler, no preview host, no network: production is exercised only by the nightly workflow
 * and the operator's workflow_dispatch (SPEC A4).
 */
import { readdirSync } from "node:fs";
import { openSqlite, type SqliteDb } from "./lib/local-d1-sqlite";
import { createProbe } from "./lib/probe-kit";
import { checkAcceptances, compareSchemas, type SchemaSnapshot } from "./lib/schema-drift";
import { buildLocalSchema, readSnapshot } from "./lib/schema-drift-snapshot";

type Row = Record<string, unknown>;
const probe = createProbe("EBATT-987 prod-schema-drift");
const query = (db: SqliteDb) => (sql: string): Row[] => db.prepare(sql).all().map((row) => ({ ...row }));

const PARENT = "CREATE TABLE parent (id TEXT PRIMARY KEY);";
const CHILD_FK = "CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parent(id) ON DELETE CASCADE);";
const CHILD_NO_FK = "CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT);";

function schema(...ddl: string[]): SchemaSnapshot {
  const db = openSqlite(":memory:");
  for (const statement of ddl) db.exec(statement);
  return readSnapshot(query(db));
}

async function main(): Promise<void> {
  await probe.leg("5650a", async () => {
    // RA-5650a: two identical fixture schemas compare with zero differences.
    const differences = compareSchemas(schema(PARENT, CHILD_FK), schema(PARENT, CHILD_FK));
    return differences.length === 0 ? null : `expected no differences, got ${differences.map((d) => d.key).join(", ")}`;
  });

  await probe.leg("5650b", async () => {
    // RA-5650b: the child table with its REFERENCES removed is named table:child:foreign_keys.
    const differences = compareSchemas(schema(PARENT, CHILD_FK), schema(PARENT, CHILD_NO_FK));
    const keys = differences.map((d) => d.key).join(", ");
    return differences.length === 1 && differences[0].key === "table:child:foreign_keys"
      ? null
      : `expected only table:child:foreign_keys, got [${keys}]`;
  });

  await probe.leg("5650c", async () => {
    // RA-5650c: an accepted entry with no matching difference is reported stale.
    const differences = compareSchemas(schema(PARENT, CHILD_FK), schema(PARENT, CHILD_NO_FK));
    const accepted = [
      { key: "table:child:foreign_keys", reason: "probe fixture" },
      { key: "table:ghost:foreign_keys", reason: "probe fixture" },
    ];
    const { unaccepted, stale } = checkAcceptances(differences, accepted);
    return unaccepted.length === 0 && stale.length === 1 && stale[0].key === "table:ghost:foreign_keys"
      ? null
      : `expected only the ghost entry stale, got stale=[${stale.map((s) => s.key).join(", ")}] unaccepted=[${unaccepted.map((u) => u.key).join(", ")}]`;
  });

  await probe.leg("5650d", async () => {
    // RA-5650d: the real migrations build produces >= 100 tables including these three.
    const files = readdirSync("migrations").filter((name) => name.endsWith(".sql"));
    const built = buildLocalSchema("migrations", new Set(files));
    const snapshot = readSnapshot(query(built.db));
    const names = new Set(snapshot.tables.map((table) => table.name));
    return snapshot.tables.length >= 100 && names.has("users") && names.has("quote_requests") && names.has("battery_current_maps")
      ? null
      : `migrations build too small: ${snapshot.tables.length} tables`;
  });

  probe.finish();
}

void main();
