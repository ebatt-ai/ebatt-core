/**
 * EBATT-688 (MT-P2-S2) Sprint 1: migration 0098 creates the empty `org_overlays` table
 * (ADR-046 decision 4; docs/multi-tenancy/02-DOMAIN-MODEL.md:46; plan mt-p2 rev 1 D1).
 *
 * Real SQLite (Node `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the two
 * foreign keys, the composite primary key and the index only show their real behaviour in a real
 * engine. The parent tables and the 0097 registry tables come from `createRegistryDb()`; this test
 * adds only the Eltek manufacturer and the one `power_components` row the registry backfill needs
 * (Operator amendment 1: the harness seeds neither).
 *
 * Proves: O1 additive-only DDL (one CREATE TABLE, one CREATE INDEX, no DROP/ALTER/CHECK);
 * O2 the eight columns in order with 0/1 INTEGER flags; O3 the table is empty after the migration;
 * O4 both foreign keys are live and the defaults are 0; O5 the composite PK rejects a duplicate
 * pair; O6 the product index exists and `PRAGMA foreign_key_check` is empty.
 *
 * Does NOT prove: production state — the migration is additive and empty; the operator applies it
 * to remote D1 and records `SELECT COUNT(*) FROM org_overlays` = 0 (SPEC §9).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ORG_OVERLAY_FLAGS } from "@/lib/products/overlays";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createRegistryDb, REGISTRY_BLOCK } from "../products/sqlite-harness";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

const MIGRATION = "0098_org-overlays.sql";
const sql = read(MIGRATION);
/** Comment-stripped, whitespace-collapsed SQL for the additive-only assertion (O1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const COMPONENT = "eltek-flatpack-s-48-1800-he";
const PRODUCT = `prd_pc_${COMPONENT}`;
const COLUMNS = ["org_id", "product_id", ...ORG_OVERLAY_FLAGS, "created_at", "updated_at"];

/** The `CREATE TABLE …` block starting at `marker`, through its `);` / `) STRICT;` terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

/**
 * `createRegistryDb()` builds every parent the 0097 backfill reads except `dc_systems` (0097's
 * own test builds that one too), so the block needs the real 0063 DDL and 0090's 14 columns.
 */
const DC_SYSTEMS_DDL = extractDdl("0063_dc-systems-catalog.sql", "CREATE TABLE dc_systems (");
const DC_SYSTEMS_PUBLISHER = read("0090_dc-systems-publisher-owned.sql");

let db: SqliteDb;

const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const count = (query: string): number => Number(rows(query)[0]?.n);

/** Amendment 1: the harness seeds no manufacturer and no power_components row. */
function seedComponent(): void {
  db.exec(`INSERT OR IGNORE INTO manufacturers (name, vendor_type) VALUES ('Eltek', 'dc_system');`);
  db.exec(`INSERT INTO power_components (id, component_type, sector, tenant_id, manufacturer_id,
      model_number, name, source_citation, review_status, data_vintage)
    VALUES ('${COMPONENT}', 'rectifier_module', 'dc_power', NULL,
      (SELECT id FROM manufacturers WHERE name = 'Eltek'), '241122.125',
      'Flatpack S 48/1800 HE rectifier module', 'RA-688 fixture', 'unreviewed', 'public-2026-10');`);
}

beforeEach(() => {
  const created = createRegistryDb();
  db = created.db;
  db.exec(DC_SYSTEMS_DDL);
  db.exec(DC_SYSTEMS_PUBLISHER);
  seedComponent();
  db.exec(REGISTRY_BLOCK);
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("migration 0098: organisation overlays (EBATT-688)", () => {
  it("should exist as an additive-only migration with one table and one index (O1)", () => {
    expect(MIGRATION).toMatch(/^\d{4}_org-overlays\.sql$/);
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/ALTER TABLE/i);
    expect(flat).not.toMatch(/CHECK\s*\(/i);
    expect(flat.match(/CREATE TABLE /g) ?? []).toHaveLength(1);
    expect(flat.match(/CREATE INDEX /g) ?? []).toHaveLength(1);
    expect(flat).toContain("CREATE TABLE org_overlays (");
    expect(flat).toContain("PRIMARY KEY (org_id, product_id)");
  });

  it("declares the eight columns in order with 0/1 INTEGER flags (O2)", () => {
    const info = rows("PRAGMA table_info(org_overlays)");
    expect(info.map((row) => String(row.name))).toEqual(COLUMNS);

    const byName = new Map(info.map((row) => [String(row.name), row]));
    expect(String(byName.get("org_id")?.type)).toBe("TEXT");
    expect(String(byName.get("product_id")?.type)).toBe("TEXT");
    expect(String(byName.get("created_at")?.type)).toBe("TEXT");
    expect(String(byName.get("updated_at")?.type)).toBe("TEXT");
    for (const column of ["org_id", "product_id"]) {
      expect(Number(byName.get(column)?.notnull)).toBe(1);
    }
    // The four flag names are the TS vocabulary ORG_OVERLAY_FLAGS (imported, not restated).
    for (const flag of ORG_OVERLAY_FLAGS) {
      const column = byName.get(flag);
      expect(String(column?.type)).toBe("INTEGER");
      expect(Number(column?.notnull)).toBe(1);
      expect(column?.dflt_value).toBe("0");
    }
    // Composite PK, in declaration order.
    expect(Number(byName.get("org_id")?.pk)).toBe(1);
    expect(Number(byName.get("product_id")?.pk)).toBe(2);
  });

  it("leaves the table empty after the migration (O3)", () => {
    expect(count("SELECT COUNT(*) AS n FROM org_overlays")).toBe(0);
  });

  it("enforces both foreign keys and defaults every flag to 0 (O4)", () => {
    expect(count(`SELECT COUNT(*) AS n FROM products WHERE id = '${PRODUCT}'`)).toBe(1);

    expect(() =>
      db.exec(`INSERT INTO org_overlays (org_id, product_id)
        VALUES ('org_kereru', 'prd_does_not_exist');`),
    ).toThrow(/FOREIGN KEY/i);
    expect(() =>
      db.exec(`INSERT INTO org_overlays (org_id, product_id)
        VALUES ('org_does_not_exist', '${PRODUCT}');`),
    ).toThrow(/FOREIGN KEY/i);

    db.exec(`INSERT INTO org_overlays (org_id, product_id)
      VALUES ('org_kereru', '${PRODUCT}');`);
    expect(
      rows(`SELECT enabled, recommended, default_for_category, hidden FROM org_overlays
             WHERE org_id = 'org_kereru' AND product_id = '${PRODUCT}'`),
    ).toEqual([{ enabled: 0, recommended: 0, default_for_category: 0, hidden: 0 }]);
  });

  it("enforces the composite primary key on (org_id, product_id) (O5)", () => {
    expect(count(`SELECT COUNT(*) AS n FROM products WHERE id = '${PRODUCT}'`)).toBe(1);
    db.exec(`INSERT INTO org_overlays (org_id, product_id)
      VALUES ('org_kereru', '${PRODUCT}');`);
    expect(() =>
      db.exec(`INSERT INTO org_overlays (org_id, product_id)
        VALUES ('org_kereru', '${PRODUCT}');`),
    ).toThrow(/UNIQUE|PRIMARY KEY/i);

    db.exec(`INSERT INTO org_overlays (org_id, product_id)
      VALUES ('org_ebatt', '${PRODUCT}');`);
    expect(count("SELECT COUNT(*) AS n FROM org_overlays")).toBe(2);
  });

  it("declares idx_org_overlays_product and leaves foreign keys consistent (O6)", () => {
    const indexes = rows("PRAGMA index_list(org_overlays)").map((row) => String(row.name));
    expect(indexes).toContain("idx_org_overlays_product");
    expect(indexes).toContain("sqlite_autoindex_org_overlays_1");
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);
  });
});
