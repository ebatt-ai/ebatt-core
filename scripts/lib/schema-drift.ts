/**
 * EBATT-987: pure comparison of two SQLite schema snapshots. No I/O, no database handle, no
 * `node:sqlite` import. The [schema-drift-snapshot](../schema-drift-snapshot.ts) module builds a
 * `SchemaSnapshot` from a database, and `compareSchemas` turns two of them into stable, named
 * differences. The accepted-difference list lives in `schema-drift-accepted.ts`.
 */

export interface SchemaObject {
  type: string; // 'table' | 'view' | 'trigger'
  name: string;
  sql: string | null;
}

export interface SchemaColumn {
  name: string;
  type: string;
  notNull: number; // PRAGMA table_info.notnull
  dflt: string | null; // PRAGMA table_info.dflt_value
  pk: number; // PRAGMA table_info.pk
}

export interface SchemaForeignKey {
  from: string;
  table: string; // referenced table
  to: string; // referenced column
  onDelete: string;
  onUpdate: string;
}

export interface SchemaIndex {
  name: string;
  unique: number;
  origin: string; // 'c' | 'u' | 'pk'
  partial: number;
  columns: string[];
  sql: string | null; // only for origin 'c'
}

export interface SchemaTable {
  name: string;
  sql: string;
  columns: SchemaColumn[];
  foreignKeys: SchemaForeignKey[];
  indexes: SchemaIndex[];
  strict: number; // PRAGMA table_list.strict
  wr: number; // PRAGMA table_list.wr
}

export interface SchemaSnapshot {
  objects: SchemaObject[];
  tables: SchemaTable[];
}

export interface SchemaDifference {
  key: string; // stable: object:<type>:<name>:<kind> | table:<name>:<category>
  detail: string;
}

export interface Acceptance {
  key: string;
  reason: string;
}

/** Removes line and block comments without touching a single-quoted literal. */
function stripComments(sql: string): string {
  let out = "";
  let quoted = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (!quoted && ch === "/" && sql[i + 1] === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** SQL with comments, whitespace, keyword/identifier case and identifier quoting normalized.
 *  A single-quoted literal is preserved exactly; its case is data, not formatting. */
export function normalizeSql(sql: string): string {
  const literals: string[] = [];
  let text = stripComments(sql).replace(/'(?:''|[^'])*'/g, (literal) => {
    literals.push(literal);
    return `\uE000${literals.length - 1}\uE001`;
  });
  text = text
    .toLowerCase()
    .replace(/"([^"]*)"/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*([(),;])\s*/g, "$1");
  return text.replace(/\uE000(\d+)\uE001/g, (_, index: string) => literals[Number(index)]);
}

/** Table SQL with every table-level and column-level foreign key clause removed. After this,
 *  two table texts differ only by things PRAGMA table_info/index_list cannot express. */
export function stripForeignKeys(sql: string): string {
  const stripped = normalizeSql(sql)
    .replace(
      /,\s*(?:constraint\s+[a-z0-9_]+\s+)?foreign\s+key\s*\([^)]*\)\s*references\s+[a-z0-9_]+(?:\s*\([^)]*\))?(?:\s*on\s+(?:delete|update)\s+(?:set\s+null|set\s+default|cascade|restrict|no\s+action))*/g,
      " ",
    )
    .replace(
      /\s*\breferences\s+[a-z0-9_]+(?:\s*\([^)]*\))?(?:\s*on\s+(?:delete|update)\s+(?:set\s+null|set\s+default|cascade|restrict|no\s+action))*/g,
      " ",
    )
    .replace(/,\s*,/g, ",")
    .replace(/,\s*\)/g, ")");
  return normalizeSql(stripped);
}

export function compareSchemas(local: SchemaSnapshot, production: SchemaSnapshot): SchemaDifference[] {
  const differences: SchemaDifference[] = [];
  const localObjects = new Map(local.objects.map((object) => [objectKey(object), object]));
  const productionObjects = new Map(production.objects.map((object) => [objectKey(object), object]));

  for (const [key, object] of localObjects) {
    if (!productionObjects.has(key)) differences.push({ key: `object:${key}:only-in-migrations`, detail: object.name });
  }
  for (const [key, object] of productionObjects) {
    if (!localObjects.has(key)) differences.push({ key: `object:${key}:only-in-production`, detail: object.name });
  }
  for (const [key, object] of localObjects) {
    const other = productionObjects.get(key);
    if (other && object.type !== "table" && normalizeSql(object.sql ?? "") !== normalizeSql(other.sql ?? "")) {
      differences.push({ key: `object:${key}:sql`, detail: object.name });
    }
  }

  const productionTables = new Map(production.tables.map((table) => [table.name, table]));
  for (const table of local.tables) {
    const other = productionTables.get(table.name);
    if (!other) continue; // the object-level difference already names a table on one side
    const columns = columnDifferences(table, other);
    if (columns.length > 0) differences.push({ key: `table:${table.name}:columns`, detail: columns.join("; ") });
    if (foreignKeySignature(table) !== foreignKeySignature(other)) {
      differences.push({ key: `table:${table.name}:foreign_keys`, detail: `${table.foreignKeys.length} local, ${other.foreignKeys.length} production` });
    }
    if (indexSignature(table) !== indexSignature(other)) {
      differences.push({ key: `table:${table.name}:indexes`, detail: `${table.indexes.length} local, ${other.indexes.length} production` });
    }
    if (tableShape(table) !== tableShape(other)) {
      differences.push({ key: `table:${table.name}:sql`, detail: "table text differs after foreign-key removal" });
    }
  }
  return differences.sort((a, b) => a.key.localeCompare(b.key));
}

const objectKey = (object: SchemaObject): string => `${object.type}:${object.name}`;

function columnSignature(column: SchemaColumn): string {
  return [column.name, column.type.toLowerCase().trim().replace(/\s+/g, " "), column.notNull,
    column.dflt === null ? "" : normalizeSql(column.dflt), column.pk].join("|");
}

function columnDifferences(local: SchemaTable, production: SchemaTable): string[] {
  const out: string[] = [];
  const localColumns = new Map(local.columns.map((column) => [column.name, column]));
  const productionColumns = new Map(production.columns.map((column) => [column.name, column]));
  for (const [name, column] of localColumns) {
    const other = productionColumns.get(name);
    if (!other) out.push(`missing in production: ${name}`);
    else if (columnSignature(column) !== columnSignature(other)) out.push(`column differs: ${name}`);
  }
  for (const name of productionColumns.keys()) if (!localColumns.has(name)) out.push(`only in production: ${name}`);
  if (local.columns.map((column) => column.name).join("|") !== production.columns.map((column) => column.name).join("|")) {
    out.push("column order differs");
  }
  return out;
}

function foreignKeySignature(table: SchemaTable): string {
  return table.foreignKeys
    .map((fk) => `${fk.from}->${fk.table}(${fk.to}) on delete ${fk.onDelete} on update ${fk.onUpdate}`)
    .sort()
    .join("|");
}

function indexSignature(table: SchemaTable): string {
  return table.indexes
    .map((index) => index.origin === "c"
      ? `created:${index.name}:${normalizeSql(index.sql ?? "")}`
      : `${index.origin}:${index.unique}:${index.columns.join(",")}`)
    .sort()
    .join("|");
}

function tableShape(table: SchemaTable): string {
  return `${stripForeignKeys(table.sql)}|strict=${table.strict}|wr=${table.wr}`;
}

export function checkAcceptances(
  differences: readonly SchemaDifference[],
  accepted: readonly Acceptance[],
): { unaccepted: SchemaDifference[]; stale: Acceptance[] } {
  const differenceKeys = new Set(differences.map((difference) => difference.key));
  const acceptedKeys = new Set(accepted.map((entry) => entry.key));
  return {
    unaccepted: differences.filter((difference) => !acceptedKeys.has(difference.key)),
    stale: accepted.filter((entry) => !differenceKeys.has(entry.key)),
  };
}
