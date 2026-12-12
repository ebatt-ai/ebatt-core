/**
 * EBATT-711 Sprint 1: real-SQLite harness for the catalogue review records (plan §4 Phase 3).
 *
 * Reuses the product-registry harness (`createRegistryDb`, EBATT-687) and adds the three DDL slices
 * migration 0102's triggers compile against but that harness does not provide: 0083's
 * `controller_provision` ALTER, 0086's `memberships` and `dc_systems`. `dc_systems` is built as
 * 0063's `CREATE TABLE` + 0090's fourteen `ALTER TABLE dc_systems` statements + 0092 whole, so the
 * shape matches a migrated database (EBATT-725 plan §4 Phase 2). The existing shared harness is not
 * modified. The catalogue-review migration is located by its `_catalogue-reviews.sql` suffix (never
 * by number) and applied whole; EBATT-715's `_battery-review-status.sql` migration is applied after
 * it with its five `ALTER TABLE batteries` statements removed (createRegistryDb already ran them),
 * so its three battery triggers and the re-created products guards are in place. EBATT-725's
 * `_dc-systems-rating-basis.sql` migration is applied after 0103 (its `DROP TRIGGER` needs 0092's
 * trigger, its bodies name `catalogue_reviews`, which 0102 and 0103 have created).
 *
 * Test-only: not a `.test.ts`, so vitest does not collect it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createRegistryDb } from "../../../__tests__/products/sqlite-harness";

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

/** 0083's single ALTER; the file's UPDATE/INSERT statements name seeded ids and are not needed. */
function controllerProvisionAlter(): string {
  const match = read("0083_power-controllers.sql").match(
    /ALTER TABLE power_components ADD COLUMN controller_provision TEXT;/,
  );
  if (!match?.[0]) throw new Error("0083 controller_provision ALTER not found");
  return match[0];
}

/** The one `_catalogue-reviews.sql` migration, found by suffix (A9). */
function reviewMigration(): string {
  const files = readdirSync(dir).filter((file) => file.endsWith("_catalogue-reviews.sql"));
  if (files.length !== 1) {
    throw new Error(`expected exactly one _catalogue-reviews.sql migration, found ${files.length}`);
  }
  return read(files[0]);
}

/**
 * The one `_battery-review-status.sql` migration (suffix, never number) with its five
 * `ALTER TABLE batteries` statements removed: `createRegistryDb` already ran them, and applying an
 * ADD COLUMN twice would fail. Throws unless exactly five were removed.
 */
function batteryReviewMigrationWithoutAlters(): string {
  const files = readdirSync(dir).filter((file) => file.endsWith("_battery-review-status.sql"));
  if (files.length !== 1) {
    throw new Error(`expected exactly one _battery-review-status.sql migration, found ${files.length}`);
  }
  const source = read(files[0]);
  const alters = source.match(/ALTER TABLE batteries[^;]+;/g) ?? [];
  if (alters.length !== 5) {
    throw new Error(`expected exactly five ALTER TABLE batteries statements in ${files[0]}, found ${alters.length}`);
  }
  return source.replace(/ALTER TABLE batteries[^;]+;/g, "");
}

/**
 * 0090's fourteen `ALTER TABLE dc_systems` statements, without its `INSERT OR IGNORE` (it would
 * take manufacturer id 1, which `SEED` inserts) and its backfill `UPDATE` (no row to update here).
 * EBATT-725 plan §4 Phase 2 / FB-3: the count is asserted against the file, never assumed silently.
 */
function dcSystemsAlters(): string[] {
  const alters = read("0090_dc-systems-publisher-owned.sql").match(/ALTER TABLE dc_systems[^;]+;/g) ?? [];
  if (alters.length !== 14) {
    throw new Error(`expected exactly fourteen ALTER TABLE dc_systems statements in 0090, found ${alters.length}`);
  }
  return alters;
}

/** The one `_dc-systems-rating-basis.sql` migration (suffix, never number). */
function dcSystemsRatingBasisMigration(): string {
  const files = readdirSync(dir).filter((file) => file.endsWith("_dc-systems-rating-basis.sql"));
  if (files.length !== 1) {
    throw new Error(`expected exactly one _dc-systems-rating-basis.sql migration, found ${files.length}`);
  }
  return read(files[0]);
}

const SEED = `
INSERT INTO manufacturers (id, name, vendor_type) VALUES (1, 'Eltek', 'dc_system');
INSERT INTO users (id, email, email_domain, domain_type, tenant_id, role) VALUES
  ('u-op', 'op@example.test', 'example.test', 'business', 'ebatt', 'admin'),
  ('u-pb', 'pb@example.test', 'example.test', 'business', 'ebatt', 'admin'),
  ('u-user', 'member@example.test', 'example.test', 'business', 'ebatt', 'user');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  ('u-op', 'org_ebatt', 'admin', 'all', 1, 'operator'),
  ('u-pb', 'org_kereru', 'admin', 'all', 1, 'operator'),
  ('u-user', 'org_ebatt', 'member', 'own', 0, 'operator');
INSERT INTO power_components (id, component_type, manufacturer_id, model_number, name, source_citation, data_vintage) VALUES
  ('pc-a', 'subrack', 1, 'PC-A', 'Component A', 'fixture', 'ra-2026-11'),
  ('pc-b', 'subrack', 1, 'PC-B', 'Component B', 'fixture', 'ra-2026-11');
INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm) VALUES
  ('cab-a', 'Cabinet A', 'telecom', 600, 600, 400);
`;

export const ids = {
  op: "u-op",
  kereruAdmin: "u-pb",
  roleUser: "u-user",
  pcA: "pc-a",
  pcB: "pc-b",
  cabA: "cab-a",
} as const;

/**
 * Fails unless `fn` throws an error whose message contains `fragment` (the guard message asserted
 * by substring, per the spec's test cases). Throw-checking is per statement, not per batch.
 */
export function expectAbort(fn: () => void, fragment: string): void {
  let message: string | null = null;
  try {
    fn();
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  if (message === null) {
    throw new Error(`expected an abort containing "${fragment}", but the statement succeeded`);
  }
  if (!message.includes(fragment)) {
    throw new Error(`expected an abort containing "${fragment}", got: ${message}`);
  }
}

/** A fresh in-memory database with every parent table, the three extra slices and migration 0102. */
export function createReviewDb(): { db: SqliteDb; d1: D1Database; issued: string[] } {
  const { db, d1, issued } = createRegistryDb();
  db.exec(controllerProvisionAlter());
  db.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE memberships ("));
  db.exec(extractDdl("0063_dc-systems-catalog.sql", "CREATE TABLE dc_systems ("));
  for (const alter of dcSystemsAlters()) db.exec(alter);
  db.exec(read("0092_dc-systems-row-version.sql"));
  db.exec(reviewMigration());
  db.exec(batteryReviewMigrationWithoutAlters());
  db.exec(dcSystemsRatingBasisMigration());
  db.exec(SEED);
  return { db, d1, issued };
}

/** Rows as plain objects; `node:sqlite` accepts bind args on `all()` beyond the local type. */
export function rowsOf(db: SqliteDb, sql: string, ...args: unknown[]): Row[] {
  const statement = db.prepare(sql) as unknown as { all: (...values: unknown[]) => Row[] };
  return statement.all(...args).map((row) => ({ ...row }));
}

/**
 * EBATT-715 Sprint 2: a verified battery as the Sprint 3 reviewer action will leave it — one review
 * record, then the row and its product raised to the status the record attests (0103's raise guard
 * and the products guards both accept this order). The review INSERT literal lives here, in the
 * review module, where review-record-writers.test.ts rule 1 requires it.
 */
export function markBatteryVerified(db: SqliteDb, id: number): void {
  db.exec(
    `INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after,
       evidence_title, evidence_document_date, evidence_source_url, reviewer_user_id, reviewer_email, note)
     VALUES ('batteries', '${id}', 'review', 'unreviewed', 'verified',
       'EB715 fixture datasheet', '2026-10-01', 'https://example.test/eb715.pdf', 'u-op', 'op@example.test', 'fixture')`,
  );
  const reviewId = Number(rowsOf(db, "SELECT MAX(id) AS id FROM catalogue_reviews")[0].id);
  db.exec(`UPDATE batteries SET review_status = 'verified', last_review_id = ${reviewId} WHERE id = ${id}`);
  db.exec(`UPDATE products SET review_status = 'verified' WHERE spec_table = 'batteries' AND spec_id = '${id}'`);
}

/**
 * EBATT-725 Sprint 1: a verified `dc_systems` row as the Sprint 4 reviewer action will leave it — one
 * review record, then the row and its product raised (0105's raise guard with `CAST(NEW.id AS TEXT)`
 * and the 0102/0103 products guards both accept this order). The review INSERT literal lives here,
 * in the review module, where review-record-writers.test.ts rule 1 requires it. `spec_id` is the
 * decimal string, never a bound number: `node:sqlite` binds a number as REAL, and `CAST(1 AS REAL)
 * AS TEXT` is `'1.0'`, which the guard's `spec_id` comparison would not find.
 */
export function markDcSystemVerified(db: SqliteDb, id: number): void {
  db.exec(
    `INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after,
       evidence_title, evidence_document_date, evidence_source_url, reviewer_user_id, reviewer_email, note)
     VALUES ('dc_systems', '${id}', 'review', 'unreviewed', 'verified',
       'EB725 fixture datasheet', '2026-11-01', 'https://example.test/eb725.pdf', 'u-op', 'op@example.test', 'fixture')`,
  );
  const reviewId = Number(rowsOf(db, "SELECT MAX(id) AS id FROM catalogue_reviews")[0].id);
  db.exec(`UPDATE dc_systems SET review_status = 'verified', last_review_id = ${reviewId} WHERE id = ${id}`);
  db.exec(`UPDATE products SET review_status = 'verified' WHERE spec_table = 'dc_systems' AND spec_id = '${id}'`);
}
