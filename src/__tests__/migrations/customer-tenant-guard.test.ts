/**
 * EBATT-960 Sprint 3: no migration may seed a tenant outside the platform allow-list. The customer
 * rows left `migrations/0082`, `0086` and `0095` in this sprint and live only in the export-excluded
 * operator seed (`scripts/ops/tenants/`). The guard checks the tenant id of every VALUES tuple, not
 * only the first, and strips `--` comments first so a comment cannot hide or plant a row.
 *
 * The allow-list is deliberate: a future platform tenant must be reviewed, and a customer insert
 * fails whether or not it uses the known name. The test source names no customer token.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = join(process.cwd(), "migrations");
const PLATFORM_TENANTS = new Set(["ebatt", "ethospower"]);
const TENANT_INSERT = /INSERT(?:\s+OR\s+[A-Z]+)?\s+INTO\s+tenants\b[\s\S]*?;/gi;
const FIRST_VALUE = /\(\s*'([^']+)'/g;

const stripComments = (sql: string): string => sql.replace(/--[^\n]*/g, "");

/** Every tenant id seeded by an `INSERT INTO tenants … VALUES …` statement in `sql`. */
function seededIds(sql: string): string[] {
  const ids: string[] = [];
  for (const statement of stripComments(sql).match(TENANT_INSERT) ?? []) {
    for (const match of statement.matchAll(FIRST_VALUE)) ids.push(match[1]);
  }
  return ids;
}

const migrationFiles = readdirSync(MIGRATIONS_DIR)
  .filter((file) => file.endsWith(".sql"))
  .sort();
const seeded = migrationFiles.flatMap((file) =>
  seededIds(readFileSync(join(MIGRATIONS_DIR, file), "utf-8")),
);

describe("migration tenant allow-list (EBATT-960)", () => {
  it("finds the platform seeds, so the scan is not vacuous", () => {
    expect(seeded).toContain("ebatt");
    expect(seeded).toContain("ethospower");
  });

  it("seeds only allow-listed tenant ids", () => {
    const foreign = seeded.filter((id) => !PLATFORM_TENANTS.has(id));
    expect(foreign, `migrations seed non-platform tenants: ${foreign.join(", ")}`).toEqual([]);
  });

  it("flags a planted non-platform tenant, including a second tuple in one statement", () => {
    const planted = `INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'),
      ('acme-widgets', 'Acme');`;
    expect(seededIds(planted)).toEqual(["ebatt", "acme-widgets"]);
  });
});
