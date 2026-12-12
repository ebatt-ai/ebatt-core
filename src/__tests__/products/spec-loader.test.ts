/**
 * EBATT-687 Sprint 3 (spec §4.5, plan §13.6–§13.7): the typed spec loader.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), parents built from
 * their own migrations, `PRAGMA foreign_keys = ON`, and an adapter that counts statements so S7/S8
 * prove the integer guard returns before any query. Battery ALTERs are 0043 + 0066 + 0103's five
 * review/basis ALTERs: 0010's battery ALTER references `datasheet_extractions` (Sprint 2 precedent).
 *
 * Proves: S1–S8 — cabinets, components (money stripped), batteries, dc_systems (called directly per
 * amendment A1), pointer-less and deleted-row nulls, and the unsafe-integer guard. Does NOT prove
 * runtime behaviour: the §8.A probe ships in Sprint 4 (plan §13.9).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProductView } from "@/lib/products/types";
import { loadTypedSpec, SPEC_INTERNAL_COLUMNS, SPEC_MONEY_COLUMNS } from "@/lib/products/spec-loader";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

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

const alters = (file: string, table: string): string[] =>
  read(file).match(new RegExp(`ALTER TABLE ${table}[^;]+;`, "g")) ?? [];

/** 0038a's real `users` table: `organisations.personal_user_id` references it. */
const USERS_DDL = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
/** 0086's real `organisations` table: the FK target of dc_systems.publisher_org_id (0090). */
const ORGANISATIONS_DDL = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations (");
/** 0003's real `manufacturers` (STRICT) + 0069 vendor_type + 0086 org_id. */
const MANUFACTURERS_DDL = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const MANUFACTURERS_ALTERS = [
  ...alters("0069_manufacturer-vendor-type.sql", "manufacturers"),
  ...alters("0086_organisations-memberships.sql", "manufacturers"),
];
/** Migration 0103 (found by suffix, never by number): its five review/basis battery ALTERs. */
function batteryReviewAlters(): string[] {
  const files = readdirSync(dir).filter((file) => file.endsWith("_battery-review-status.sql"));
  if (files.length !== 1) {
    throw new Error(`expected one *_battery-review-status.sql migration, found ${files.length}`);
  }
  const found = alters(files[0], "batteries");
  if (found.length !== 5) throw new Error(`expected five battery review ALTERs in ${files[0]}, found ${found.length}`);
  return found;
}
/** 0003's real `batteries` (STRICT) + 0043 tenant_id + 0066 atlas/deactivated + 0103 review/basis. */
const BATTERIES_DDL = extractDdl("0003_battery-tables.sql", "CREATE TABLE batteries (");
const BATTERIES_ALTERS = [
  ...alters("0043_battery-tenant-scoping.sql", "batteries"),
  ...alters("0066_atlas-promotion-foundation.sql", "batteries"),
  ...batteryReviewAlters(),
];
const POWER_COMPONENTS_DDL = extractDdl("0079_power-components.sql", "CREATE TABLE power_components (");
const CABINETS_DDL = extractDdl("0008_cabinets.sql", "CREATE TABLE cabinets (");
const CABINETS_ALTERS = [
  ...alters("0017_cabinet-library-enhancement.sql", "cabinets"),
  ...alters("0061_rack-catalog-fields.sql", "cabinets"),
];
/** Migration 0102's internal review pointer (EBATT-711): present on both typed tables after 0102. */
const REVIEW_POINTER_ALTERS = [
  ...alters("0102_catalogue-reviews.sql", "power_components"),
  ...alters("0102_catalogue-reviews.sql", "cabinets"),
];
const DC_SYSTEMS_DDL = extractDdl("0063_dc-systems-catalog.sql", "CREATE TABLE dc_systems (");
const DC_SYSTEMS_ALTERS = alters("0090_dc-systems-publisher-owned.sql", "dc_systems");

function productView(over: Pick<ProductView, "id" | "spec_table" | "spec_id"> & Partial<ProductView>): ProductView {
  return {
    brand_id: null, brand_name: null, model_number: null, category: "cabinet", name: over.id,
    visibility: "public", owner_org_id: null, trust_tier: "T1", review_status: null,
    data_vintage: null, source_citation: null, status: "active", ...over,
  };
}

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (value === undefined ? null : value));

let db: SqliteDb;
let d1: D1Database;
let statementCount: number;

/** Minimal D1 adapter with a statement counter (S7/S8 assert it stays 0). */
function sqliteAdapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      first: async <T,>() => {
        statementCount += 1;
        return (widened.all(...args)[0] ?? null) as T | null;
      },
      all: async <T,>() => {
        statementCount += 1;
        return { results: widened.all(...args) as T, success: true, meta: {} };
      },
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

beforeEach(() => {
  statementCount = 0;
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(USERS_DDL);
  db.exec(ORGANISATIONS_DDL);
  db.exec(MANUFACTURERS_DDL);
  for (const alter of MANUFACTURERS_ALTERS) db.exec(alter);
  db.exec("INSERT INTO manufacturers (id, name) VALUES (6870000, 'Fixture Manufacturer');");
  db.exec(BATTERIES_DDL);
  for (const alter of BATTERIES_ALTERS) db.exec(alter);
  db.exec(POWER_COMPONENTS_DDL);
  db.exec(CABINETS_DDL);
  for (const alter of CABINETS_ALTERS) db.exec(alter);
  for (const alter of REVIEW_POINTER_ALTERS) db.exec(alter);
  db.exec(DC_SYSTEMS_DDL);
  for (const alter of DC_SYSTEMS_ALTERS) db.exec(alter);
  db.exec(`INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage,
      cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id, deactivated_at) VALUES
    (6870001, 6870000, 'Fixture Battery', 'VRLA', 12, 6, 100, 330, 171, 220, 'ebatt', NULL);`);
  db.exec(`INSERT INTO power_components (id, component_type, manufacturer_id, model_number, name,
      indicative_price, currency, source_citation, data_vintage) VALUES
    ('pc-fixture', 'rectifier_module', 6870000, 'PC-1', 'Fixture Component', 123.45, 'AUD', 'fixture', '2026-01');`);
  db.exec(`INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm) VALUES
    ('cab-fixture', 'Fixture Cabinet', 'telecom', 600, 600, 400);`);
  db.exec(`INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage) VALUES
    (1, 48, 100, 200, 800, 600, 400, 'Charger enclosure', 700, 500, 350, 'Battery enclosure',
      230, 2, 32, 'Fixture Vendor', 'AU', '-33.86,151.21', 12345.67, 'AUD', '2026-01');`);
  d1 = sqliteAdapter(db);
});

afterEach(() => {
  db.close();
});

describe("EBATT-687 typed spec loader", () => {
  it("S1: cabinet product resolves the typed cabinet row", async () => {
    const spec = await loadTypedSpec(d1, productView({ id: "prd_cab", spec_table: "cabinets", spec_id: "cab-fixture" }));
    expect(spec?.id).toBe("cab-fixture");
    expect(spec?.name).toBe("Fixture Cabinet");
    expect(spec).not.toHaveProperty("last_review_id");
  });

  it("S2: component product strips money columns and joins the manufacturer", async () => {
    const spec = await loadTypedSpec(
      d1, productView({ id: "prd_pc", spec_table: "power_components", spec_id: "pc-fixture" }),
    );
    expect(spec).not.toBeNull();
    for (const column of [...SPEC_MONEY_COLUMNS, ...SPEC_INTERNAL_COLUMNS]) {
      expect(spec).not.toHaveProperty(column);
    }
    expect(spec?.manufacturer_name).toBe("Fixture Manufacturer");
    expect(spec?.model_number).toBe("PC-1");
  });

  it("S3: battery product binds an integer id and joins the manufacturer", async () => {
    const spec = await loadTypedSpec(d1, productView({ id: "prd_bat", spec_table: "batteries", spec_id: "6870001" }));
    expect(spec?.id).toBe(6870001);
    expect(spec?.model_name).toBe("Fixture Battery");
    expect(spec?.manufacturer_name).toBe("Fixture Manufacturer");
    for (const column of SPEC_MONEY_COLUMNS) expect(spec).not.toHaveProperty(column);
    // EBATT-715 A10: the 0103 columns reach a battery product's spec, except the internal pointer.
    expect(spec?.review_status).toBe("unreviewed");
    expect(spec).not.toHaveProperty("last_review_id");
    for (const column of ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"]) {
      expect(spec).toHaveProperty(column);
      expect(spec?.[column]).toBeNull();
    }
  });

  it("S4 (A1): the dc_systems branch strips all three money columns when called directly", async () => {
    const spec = await loadTypedSpec(d1, productView({ id: "prd_dcs", spec_table: "dc_systems", spec_id: "1" }));
    expect(spec).not.toBeNull();
    for (const column of ["total_price", "currency_type", "price_minor"]) expect(spec).not.toHaveProperty(column);
    expect(spec?.vendor_description).toBe("Fixture Vendor");
  });

  it("S5: a pointer-less product resolves to null without a query", async () => {
    expect(await loadTypedSpec(d1, productView({ id: "prd_none", spec_table: null, spec_id: null }))).toBeNull();
    expect(statementCount).toBe(0);
  });

  it("S6: a deleted typed row resolves to null while its registry row survives", async () => {
    expect(await loadTypedSpec(d1, productView({ id: "prd_gone", spec_table: "cabinets", spec_id: "cab-gone" }))).toBeNull();
    expect(statementCount).toBe(1);
  });

  it("S7: a non-numeric integer id returns null before any query", async () => {
    expect(await loadTypedSpec(d1, productView({ id: "prd_abc", spec_table: "batteries", spec_id: "abc" }))).toBeNull();
    expect(statementCount).toBe(0);
  });

  it("S8: an unsafe integer id returns null before any query", async () => {
    expect(
      await loadTypedSpec(d1, productView({ id: "prd_big", spec_table: "dc_systems", spec_id: "9007199254740992" })),
    ).toBeNull();
    expect(statementCount).toBe(0);
  });
});
