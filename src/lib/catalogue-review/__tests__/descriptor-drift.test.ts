/**
 * EBATT-711 Sprint 2 (spec §5 Sprint 2, plan §18 Phase 5, amendment A7): the drift test.
 *
 * Pins the catalogue-review descriptors and vocabularies to the migrations that are live in
 * production: the lapse triggers' WHEN columns, the declared SQLite affinity of every descriptor
 * column and of every attested-set column, the eight RAISE texts and the seventeen trigger names of
 * migration 0102, EBATT-715's 0103 and EBATT-725's 0105, and the three shipped review-status
 * vocabularies. Reads only — no writes, no seeds of its own (the Sprint 1 harness seeds).
 *
 * EBATT-715 Sprint 3 (D4): batteries joined, so the review migrations are read as a list by suffix
 * (`_catalogue-reviews.sql`, `_battery-review-status.sql`, each exactly once). 0103 re-creates the
 * two products guards, so trigger-name uniqueness is asserted per file and the union across files is
 * asserted against `REVIEW_GUARD_TRIGGERS` — never weakened to go green.
 *
 * EBATT-725 Sprint 4 (D4): `_dc-systems-rating-basis.sql` is the third review migration. It also
 * re-creates `dc_systems_row_version`, which is not a review guard, so that one name is set aside
 * by `NON_GUARD_TRIGGERS` before the union comparison.
 *
 * A7: case 1 parses only the slice of the migration from `CREATE TRIGGER <table>_review_lapse` to the
 * first `BEGIN`. A whole-file regex would also match the raise guards' `review_status` /
 * `last_review_id` and the products guards' `spec_table` / `spec_id` and fail falsely.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CABINET_REVIEW_STATUSES } from "@/lib/cabinets/types";
import { COMPONENT_REVIEW_STATUSES } from "@/lib/components/types";
import { DC_SYSTEM_REVIEW_STATUSES } from "@/lib/dc-systems/types";
import type { ReviewableTable } from "../types";
import {
  REVIEWABLE_TABLES,
  REVIEW_GUARD_MESSAGES,
  REVIEW_GUARD_TRIGGERS,
  REVIEW_STATUSES,
} from "../types";
import { attestedColumnNames, attestedSets, isReviewableTable, REVIEW_DESCRIPTORS } from "../descriptors";
import { createReviewDb, rowsOf } from "./review-sqlite-harness";

type SqliteDb = ReturnType<typeof createReviewDb>["db"];

const MIGRATIONS_DIR = join(process.cwd(), "migrations");

/** The three review migrations, found by suffix (never by number), each exactly once. */
const REVIEW_MIGRATION_SUFFIXES = [
  "_catalogue-reviews.sql",
  "_battery-review-status.sql",
  "_dc-systems-rating-basis.sql",
] as const;
const reviewMigrations = REVIEW_MIGRATION_SUFFIXES.map((suffix) => {
  const files = readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith(suffix));
  if (files.length !== 1) {
    throw new Error(
      `expected exactly one ${suffix} migration, found ${files.length}: ${files.join(", ") || "(none)"}`,
    );
  }
  return { file: files[0], sql: readFileSync(join(MIGRATIONS_DIR, files[0]), "utf-8") };
});
/** All review-migration text, concatenated (case 4's guard-message check). */
const MIGRATION_SQL = reviewMigrations.map((migration) => migration.sql).join("\n");

/** Columns a review migration says lapse a review, from the trigger's WHEN clause only (A7). */
function lapseWhenColumns(table: ReviewableTable): string[] {
  const marker = `CREATE TRIGGER ${table}_review_lapse`;
  const migration = reviewMigrations.find((candidate) => candidate.sql.includes(marker));
  if (migration === undefined) throw new Error(`case 1: no review migration creates ${marker}`);
  const start = migration.sql.indexOf(marker);
  const end = migration.sql.indexOf("BEGIN", start);
  if (end < 0) throw new Error(`case 1: ${marker} has no BEGIN`);
  const clause = migration.sql.slice(start, end);
  const matches = [...clause.matchAll(/NEW\.(\w+)\s+IS NOT\s+OLD\.(\w+)/g)];
  for (const match of matches) {
    if (match[1] !== match[2]) {
      throw new Error(`case 1: ${marker} compares NEW.${match[1]} with OLD.${match[2]}`);
    }
  }
  return matches.map((match) => match[1]);
}

/** Descriptor columns whose change must not lapse a review (spec §4.3). */
const EXCLUDED_COLUMNS = [
  "description",
  "name",
  "created_at",
  "indicative_price",
  "currency",
  "source_citation",
  "data_vintage",
  "tenant_id",
  "sector",
  "sort_order",
  "review_status",
  "last_review_id",
] as const;

/**
 * Triggers a review migration creates that are not review guards. 0105 re-creates 0092's row-version
 * trigger (it must list every column added since), so the union comparison sets it aside by name.
 */
const NON_GUARD_TRIGGERS = ["dc_systems_row_version"] as const;

/** Declared affinity -> descriptor kind. Any other affinity fails loudly (never silently accepted). */
const KIND_BY_AFFINITY: Record<string, "number" | "text"> = {
  REAL: "number",
  INTEGER: "number",
  TEXT: "text",
};

function columnTypes(db: SqliteDb, table: string): Map<string, string> {
  const types = new Map<string, string>();
  for (const row of rowsOf(db, `PRAGMA table_info(${table})`)) {
    types.set(String(row.name), String(row.type).toUpperCase());
  }
  return types;
}

describe("catalogue review descriptors pin the review migrations", () => {
  let db: SqliteDb;

  beforeAll(() => {
    db = createReviewDb().db;
  });

  afterAll(() => {
    db.close();
  });

  describe.each([...REVIEWABLE_TABLES])("descriptor for %s", (table) => {
    it("case 1: its column set equals the lapse trigger's WHEN set in both directions", () => {
      const columns = lapseWhenColumns(table);
      expect(columns.length).toBeGreaterThan(0);
      // A repeated comparison would hide a column the descriptor claims while the trigger lacks it.
      expect(new Set(columns).size).toBe(columns.length);
      expect([...new Set(columns)].sort()).toEqual([...attestedColumnNames(table)].sort());
    });

    it("case 2: every column exists on its table and no excluded column is attested", () => {
      const types = columnTypes(db, table);
      const columns = attestedColumnNames(table);
      for (const column of columns) {
        expect(types.has(column), `${table}.${column} is not a column of ${table}`).toBe(true);
      }
      // Intersection test: some excluded columns exist on only one of the two tables (R3).
      const excluded = columns.filter((column) =>
        (EXCLUDED_COLUMNS as readonly string[]).includes(column),
      );
      expect(excluded).toEqual([]);
    });

    it("case 3: each kind matches the column's declared affinity", () => {
      const types = columnTypes(db, table);
      for (const { column, kind } of REVIEW_DESCRIPTORS[table].columns) {
        const declared = types.get(column);
        expect(declared, `${table}.${column} is not a column of ${table}`).toBeDefined();
        const expected = declared === undefined ? undefined : KIND_BY_AFFINITY[declared];
        if (expected === undefined) {
          throw new Error(
            `${table}.${column}: declared affinity ${declared} has no descriptor kind ` +
              "(REAL/INTEGER -> number, TEXT -> text)",
          );
        }
        expect(kind, `${table}.${column}: declared ${declared} but descriptor kind ${kind}`).toBe(
          expected,
        );
      }
    });
  });

  it("case 4: all eight guard messages occur verbatim and the trigger names equal REVIEW_GUARD_TRIGGERS", () => {
    for (const message of Object.values(REVIEW_GUARD_MESSAGES)) {
      expect(MIGRATION_SQL).toContain(message);
    }
    const counts = new Map<string, number>();
    for (const migration of reviewMigrations) {
      const names = [...migration.sql.matchAll(/CREATE\s+TRIGGER\s+(\w+)/gi)].map((match) => match[1]);
      // 0103 re-creates the two products guards, so uniqueness is per file, never across files.
      expect(new Set(names).size, `${migration.file} repeats a trigger name`).toBe(names.length);
      for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    // The only names two migrations may both create are the two products guards 0103 re-creates.
    const repeated = [...counts].filter(([, count]) => count > 1).map(([name]) => name).sort();
    expect(repeated).toEqual([
      "products_review_status_insert_guard",
      "products_review_status_update_guard",
    ]);
    // The row-version trigger is created by 0105 too, but it is not a review guard: assert it is
    // there (so the drift test still sees the migration it came from) and subtract it by name.
    expect(counts.has("dc_systems_row_version")).toBe(true);
    expect(reviewMigrations.some((migration) => migration.sql.includes("CREATE TRIGGER dc_systems_row_version"))).toBe(true);
    const guardNames = [...counts.keys()]
      .filter((name) => !(NON_GUARD_TRIGGERS as readonly string[]).includes(name))
      .sort();
    expect(guardNames).toEqual([...REVIEW_GUARD_TRIGGERS].sort());
  });

  it("case 5: REVIEW_STATUSES equals all three shipped vocabularies", () => {
    expect([...REVIEW_STATUSES]).toEqual([...COMPONENT_REVIEW_STATUSES]);
    expect([...REVIEW_STATUSES]).toEqual([...CABINET_REVIEW_STATUSES]);
    expect([...REVIEW_STATUSES]).toEqual([...DC_SYSTEM_REVIEW_STATUSES]);
  });

  it("case 6: one descriptor per reviewable table, keyed and labelled consistently", () => {
    expect(Object.keys(REVIEW_DESCRIPTORS).sort()).toEqual([...REVIEWABLE_TABLES].sort());
    for (const table of REVIEWABLE_TABLES) {
      const descriptor = REVIEW_DESCRIPTORS[table];
      expect(descriptor.table).toBe(table);
      expect(descriptor.label.trim().length).toBeGreaterThan(0);
      expect(descriptor.productIdPrefix.trim().length).toBeGreaterThan(0);
      expect(descriptor.productIdPrefix.startsWith("prd_")).toBe(true);
      const columns = descriptor.columns.map((column) => column.column);
      expect(new Set(columns).size).toBe(columns.length);
      for (const column of descriptor.columns) {
        expect(column.label.trim().length, `${table}.${column.column} has no label`).toBeGreaterThan(
          0,
        );
      }
      expect(isReviewableTable(table)).toBe(true);
    }
    for (const other of ["discharge_rates", ""]) {
      expect(isReviewableTable(other)).toBe(false);
    }
  });

  it("case 7: each attested set's columns exist with a numeric affinity and its parent column exists", () => {
    for (const table of REVIEWABLE_TABLES) {
      for (const set of attestedSets(table)) {
        const types = columnTypes(db, set.table);
        for (const column of set.columns) {
          const declared = types.get(column.column);
          expect(declared, `${set.table}.${column.column} is not a column of ${set.table}`).toBeDefined();
          expect(["REAL", "INTEGER"], `${set.table}.${column.column}: declared ${declared}`).toContain(declared);
          expect(column.kind, `${set.table}.${column.column} is not a number column`).toBe("number");
        }
        expect(types.has(set.parentColumn), `${set.table}.${set.parentColumn} is not a column`).toBe(true);
        expect(set.keyColumnCount).toBeGreaterThan(0);
        expect(set.keyColumnCount).toBeLessThanOrEqual(set.columns.length);
      }
    }
  });
});
