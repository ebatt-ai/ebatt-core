/**
 * EBATT-987: read a SQLite schema snapshot and build one from the migrations production records as
 * applied. `readSnapshot` takes any `(sql) => rows` function, so the same seven SELECTs serve the
 * local `node:sqlite` database and the read-only `wrangler d1 execute DB --remote` path. The
 * comparison itself is pure and lives in `schema-drift.ts`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "./local-d1-sqlite";
import type {
  SchemaColumn, SchemaForeignKey, SchemaIndex, SchemaObject, SchemaSnapshot, SchemaTable,
} from "./schema-drift";

type Row = Record<string, unknown>;

const SYSTEM = "m.name NOT GLOB 'sqlite_*' AND m.name NOT GLOB '_cf_*' AND m.name <> 'd1_migrations'";

/** Every statement starts with SELECT, so `runWranglerRead` can refuse anything else. */
export const SNAPSHOT_QUERIES = {
  objects: `SELECT m.type, m.name, m.sql FROM sqlite_master m WHERE m.type IN ('table','view','trigger') AND ${SYSTEM} ORDER BY m.type, m.name`,
  columns: `SELECT m.name AS table_name, p.cid, p.name, p.type, p."notnull" AS not_null, p.dflt_value, p.pk FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND ${SYSTEM} ORDER BY m.name, p.cid`,
  foreignKeys: `SELECT m.name AS table_name, p."from" AS from_col, p."table" AS ref_table, p."to" AS to_col, p.on_update, p.on_delete FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) p WHERE m.type = 'table' AND ${SYSTEM} ORDER BY m.name, p.id, p.seq`,
  indexes: `SELECT m.name AS table_name, p.seq, p.name, p."unique" AS is_unique, p.origin, p.partial FROM sqlite_master m JOIN pragma_index_list(m.name) p WHERE m.type = 'table' AND ${SYSTEM} ORDER BY m.name, p.seq`,
  indexColumns: `SELECT i.name AS index_name, p.seqno, p.name AS column_name FROM sqlite_master i JOIN pragma_index_info(i.name) p WHERE i.type = 'index' ORDER BY i.name, p.seqno`,
  indexSql: `SELECT i.name, i.sql FROM sqlite_master i WHERE i.type = 'index' AND i.sql IS NOT NULL`,
  tableList: `SELECT m.name, m.strict, m.wr FROM pragma_table_list m WHERE m.schema = 'main' AND ${SYSTEM}`,
};

function group<T>(rows: Row[], key: string, map: (row: Row) => T): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) grouped.set(String(row[key]), [...(grouped.get(String(row[key])) ?? []), map(row)]);
  return grouped;
}

export function readSnapshot(query: (sql: string) => Row[]): SchemaSnapshot {
  const objects: SchemaObject[] = query(SNAPSHOT_QUERIES.objects).map((row) => ({ type: String(row.type), name: String(row.name), sql: row.sql === null ? null : String(row.sql) }));
  const columns = group(query(SNAPSHOT_QUERIES.columns), "table_name", (row): SchemaColumn => ({ name: String(row.name), type: String(row.type), notNull: Number(row.not_null), dflt: row.dflt_value === null ? null : String(row.dflt_value), pk: Number(row.pk) }));
  const foreignKeys = group(query(SNAPSHOT_QUERIES.foreignKeys), "table_name", (row): SchemaForeignKey => ({ from: String(row.from_col), table: String(row.ref_table), to: String(row.to_col), onDelete: String(row.on_delete), onUpdate: String(row.on_update) }));
  const indexColumns = group(query(SNAPSHOT_QUERIES.indexColumns), "index_name", (row) => String(row.column_name));
  const indexSql = new Map(query(SNAPSHOT_QUERIES.indexSql).map((row) => [String(row.name), String(row.sql)]));
  const tableList = new Map(query(SNAPSHOT_QUERIES.tableList).map((row) => [String(row.name), row]));
  const indexes = group(query(SNAPSHOT_QUERIES.indexes), "table_name", (row): SchemaIndex => ({ name: String(row.name), unique: Number(row.is_unique), origin: String(row.origin), partial: Number(row.partial), columns: indexColumns.get(String(row.name)) ?? [], sql: indexSql.get(String(row.name)) ?? null }));
  const tables = objects.filter((object) => object.type === "table").map((object): SchemaTable => ({ name: object.name, sql: object.sql ?? "", columns: columns.get(object.name) ?? [], foreignKeys: foreignKeys.get(object.name) ?? [], indexes: indexes.get(object.name) ?? [], strict: Number(tableList.get(object.name)?.strict ?? 0), wr: Number(tableList.get(object.name)?.wr ?? 0) }));
  return { objects, tables };
}

export function buildLocalSchema(
  migrationsDir: string,
  productionApplied: ReadonlySet<string>,
): { db: SqliteDb; pending: string[]; unknown: string[]; applied: string[] } {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  const known = new Set(files);
  const applied = files.filter((name) => productionApplied.has(name));
  const pending = files.filter((name) => !productionApplied.has(name));
  const unknown = [...productionApplied].filter((name) => !known.has(name)).sort();
  const db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = OFF");
  for (const name of applied) db.exec(readFileSync(join(migrationsDir, name), "utf8"));
  return { db, pending, unknown, applied };
}
