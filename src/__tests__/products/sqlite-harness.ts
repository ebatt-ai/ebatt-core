/**
 * EBATT-687 Sprint 5 (plan §15.6 Phase 5.4, review low L2): the shared real-SQLite harness for the
 * product registry tests. Test-only — not a `.test.ts`, so vitest does not collect it.
 *
 * `node:sqlite` through scripts/lib/local-d1-sqlite.ts, never a mock. The parents come from their
 * own migrations: users (0038a), organisations (0086), tenants (0004 + the 0086 ALTER + the
 * Kereru row), manufacturers (0003 + 0069 + 0086), batteries (0003 + 0043 + 0066 + the five
 * review/basis ALTERs of the `_battery-review-status.sql` migration + the two additive ALTERs of the
 * `_everexceed-opzs-seed.sql` migration + the 19 lithium columns of the `_lithium-catalogue-store.sql`
 * migration),
 * discharge_rates (0003), battery_documents (0066), atlas_promotions (0066), power_components
 * (0079 + 0084), cabinets (0008 + 0017 + 0061), pending_cabinets (0018) and 0097's DDL slice
 * before its backfill marker.
 *
 * The D1 adapter reports each statement's real row count (`meta.changes`): the component writers
 * gate the registry sync on it, so a flat `changes: 0` would make those tests pass vacuously.
 * `issued` records every prepared SQL string, which is how a test proves "no product statement".
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";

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

function firstMatch(file: string, pattern: RegExp): string {
  const match = read(file).match(pattern);
  if (!match?.[0]) throw new Error(`${pattern} not found in ${file}`);
  return match[0];
}

const USERS_DDL = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
const ORGANISATIONS_DDL = extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations (");
const ORGANISATIONS_SEED = firstMatch(
  "0086_organisations-memberships.sql",
  /INSERT INTO organisations \(id, slug, kind, name\) VALUES[\s\S]*?;/,
);
const TENANTS_DDL = extractDdl("0004_multi-tenancy.sql", "CREATE TABLE IF NOT EXISTS tenants (");
const TENANTS_SEED = firstMatch(
  "0004_multi-tenancy.sql",
  /INSERT INTO tenants \(id, name[\s\S]*?;/,
);
const TENANTS_ALTERS = read("0086_organisations-memberships.sql").match(
  /ALTER TABLE tenants[^;]+;/g,
) ?? [];
const TENANTS_OWNER = firstMatch(
  "0086_organisations-memberships.sql",
  /UPDATE tenants SET owner_org_id = 'org_ebatt' WHERE id = 'ebatt';/,
);
/** 0004's ten columns; 0082 cannot be replayed without 0081's columns (plan §15.6 Phase 5.4). */
const KERERU_ORG = `INSERT INTO organisations (id, slug, kind, name)
VALUES ('org_kereru','kereru','business','Kereru Power');`;
const KERERU_TENANT = `INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain, stripe_product_prefix, source_site)
VALUES ('kereru','Kereru Power','kereru.example','Kereru Power','reports@ebatt.ai','sales@kereru.example','https://kereru.example','kereru.example','Kereru','kereru.example');
UPDATE tenants SET owner_org_id = 'org_kereru' WHERE id = 'kereru';`;
const MANUFACTURERS_DDL = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const MANUFACTURERS_ALTERS = [
  firstMatch("0069_manufacturer-vendor-type.sql", /ALTER TABLE manufacturers[\s\S]+?;/),
  ...(read("0086_organisations-memberships.sql").match(/ALTER TABLE manufacturers[^;]+;/g) ?? []),
];
const BATTERIES_DDL = extractDdl("0003_battery-tables.sql", "CREATE TABLE batteries (");

/** Migration 0103 (found by suffix, never by number): the five review/basis ALTERs and the marked block. */
const batteryReviewFiles = readdirSync(dir).filter((file) => file.endsWith("_battery-review-status.sql"));
if (batteryReviewFiles.length !== 1) {
  throw new Error(`expected one *_battery-review-status.sql migration, found ${batteryReviewFiles.length}`);
}
const batteryReviewSql = read(batteryReviewFiles[0]);
const BATTERY_REVIEW_ALTERS = batteryReviewSql.match(/ALTER TABLE batteries[^;]+;/g) ?? [];
if (BATTERY_REVIEW_ALTERS.length !== 5) {
  throw new Error(`expected five battery review ALTERs, found ${BATTERY_REVIEW_ALTERS.length}`);
}
const BATTERY_BLOCK_BEGIN = "-- BEGIN battery-product-review-status";
const BATTERY_BLOCK_END = "-- END battery-product-review-status";
const BATTERY_BLOCK_START = batteryReviewSql.indexOf(BATTERY_BLOCK_BEGIN);
const BATTERY_BLOCK_STOP = batteryReviewSql.indexOf(BATTERY_BLOCK_END);
if (BATTERY_BLOCK_START < 0 || BATTERY_BLOCK_STOP < BATTERY_BLOCK_START) {
  throw new Error("migration 0103 battery-product-review-status markers not found");
}
/** 0103's brand + battery-product statements; `registry-writer.test.ts` W1b compares builders to this. */
export const BATTERY_REVIEW_BLOCK = batteryReviewSql.slice(
  BATTERY_BLOCK_START,
  BATTERY_BLOCK_STOP + BATTERY_BLOCK_END.length,
);

/** Migration 0107 (found by suffix, never by number): its two additive battery ALTERs. */
const opzsSeedFiles = readdirSync(dir).filter((file) => file.endsWith("_everexceed-opzs-seed.sql"));
if (opzsSeedFiles.length !== 1) {
  throw new Error(`expected one *_everexceed-opzs-seed.sql migration, found ${opzsSeedFiles.length}`);
}
const OPZS_BATTERY_ALTERS = read(opzsSeedFiles[0]).match(/ALTER TABLE batteries[^;]+;/g) ?? [];
if (OPZS_BATTERY_ALTERS.length !== 2) {
  throw new Error(`expected two EverExceed OPzS battery ALTERs, found ${OPZS_BATTERY_ALTERS.length}`);
}

/**
 * Migration 0130 (found by suffix, never by number): its 19 additive lithium module ALTERs.
 * `getBatteryById` selects the 19 columns through `LITHIUM_MODULE_SELECT` (EBATT-940 Sprint 4), so a
 * harness built without them throws "no such column: b.cells_in_series". The migration's table,
 * index and lapse trigger are deliberately not applied here: no harness consumer queries
 * `battery_module_tables`, and the trigger writes `catalogue_reviews`, which `createRegistryDb` does
 * not create (the review harness applies 0103's triggers after it builds that table).
 */
const lithiumStoreFiles = readdirSync(dir).filter((file) => file.endsWith("_lithium-catalogue-store.sql"));
if (lithiumStoreFiles.length !== 1) {
  throw new Error(`expected one *_lithium-catalogue-store.sql migration, found ${lithiumStoreFiles.length}`);
}
const LITHIUM_MODULE_ALTERS = read(lithiumStoreFiles[0]).match(/ALTER TABLE batteries ADD COLUMN [^;]+;/g) ?? [];
if (LITHIUM_MODULE_ALTERS.length !== 19) {
  throw new Error(`expected nineteen lithium module battery ALTERs, found ${LITHIUM_MODULE_ALTERS.length}`);
}

const BATTERIES_ALTERS = [
  ...(read("0043_battery-tenant-scoping.sql").match(/ALTER TABLE batteries[^;]+;/g) ?? []),
  ...(read("0066_atlas-promotion-foundation.sql").match(/ALTER TABLE batteries[^;]+;/g) ?? []),
  ...BATTERY_REVIEW_ALTERS,
  ...OPZS_BATTERY_ALTERS,
  ...LITHIUM_MODULE_ALTERS,
];
const DISCHARGE_DDL = extractDdl("0003_battery-tables.sql", "CREATE TABLE discharge_rates (");
const BATTERY_DOCUMENTS_DDL = extractDdl("0066_atlas-promotion-foundation.sql", "CREATE TABLE battery_documents (");
const PROMOTIONS_DDL = extractDdl("0066_atlas-promotion-foundation.sql", "CREATE TABLE atlas_promotions (");
const POWER_COMPONENTS_DDL = extractDdl("0079_power-components.sql", "CREATE TABLE power_components (");
const POWER_COMPONENTS_ALTERS = read("0084_power-component-ratings.sql").match(
  /ALTER TABLE power_components[^;]+;/g,
) ?? [];
const CABINETS_DDL = extractDdl("0008_cabinets.sql", "CREATE TABLE cabinets (");
const CABINETS_ALTERS = [
  ...(read("0017_cabinet-library-enhancement.sql").match(/ALTER TABLE cabinets[^;]+;/g) ?? []),
  ...(read("0061_rack-catalog-fields.sql").match(/ALTER TABLE cabinets[^;]+;/g) ?? []),
];
const PENDING_CABINETS_DDL = extractDdl("0018_cabinet-submissions.sql", "CREATE TABLE pending_cabinets (");

/** Migration 0097's DDL slice and its BEGIN/END backfill block. */
const registryFiles = readdirSync(dir).filter((f) => /^\d{4}_product-registry\.sql$/.test(f));
if (registryFiles.length !== 1) {
  throw new Error(`expected one product-registry migration, found ${registryFiles.length}`);
}
const registrySql = read(registryFiles[0]);
const REGISTRY_DDL_START = registrySql.indexOf("CREATE TABLE brands (");
const BACKFILL_BEGIN = "-- BEGIN product-registry-backfill";
const BACKFILL_END = "-- END product-registry-backfill";
const REGISTRY_BACKFILL_START = registrySql.indexOf(BACKFILL_BEGIN);
const REGISTRY_BACKFILL_END = registrySql.indexOf(BACKFILL_END);
if (REGISTRY_DDL_START < 0 || REGISTRY_BACKFILL_START <= REGISTRY_DDL_START || REGISTRY_BACKFILL_END < 0) {
  throw new Error("migration 0097 DDL/backfill markers not found");
}
const REGISTRY_DDL = registrySql.slice(REGISTRY_DDL_START, REGISTRY_BACKFILL_START);
export const REGISTRY_BLOCK = registrySql.slice(REGISTRY_BACKFILL_START, REGISTRY_BACKFILL_END + BACKFILL_END.length);

/** Migration 0104 (found by suffix, never by number): its marked dc_systems product statements. */
const stableIdFiles = readdirSync(dir).filter((file) => file.endsWith("_dc-systems-stable-ids.sql"));
if (stableIdFiles.length !== 1) {
  throw new Error(`expected one *_dc-systems-stable-ids.sql migration, found ${stableIdFiles.length}`);
}
const stableIdSql = read(stableIdFiles[0]);
const DC_SYSTEMS_BLOCK_BEGIN = "-- BEGIN dc-systems-product-registry";
const DC_SYSTEMS_BLOCK_END = "-- END dc-systems-product-registry";
const DC_SYSTEMS_BLOCK_START = stableIdSql.indexOf(DC_SYSTEMS_BLOCK_BEGIN);
const DC_SYSTEMS_BLOCK_STOP = stableIdSql.indexOf(DC_SYSTEMS_BLOCK_END);
if (DC_SYSTEMS_BLOCK_START < 0 || DC_SYSTEMS_BLOCK_STOP < DC_SYSTEMS_BLOCK_START) {
  throw new Error("migration 0104 dc-systems-product-registry markers not found");
}
/** 0104's replayed brand + dc_systems product statements; `registry-writer.test.ts` pins the builders. */
export const DC_SYSTEMS_REGISTRY_BLOCK = stableIdSql.slice(
  DC_SYSTEMS_BLOCK_START,
  DC_SYSTEMS_BLOCK_STOP + DC_SYSTEMS_BLOCK_END.length,
);

/**
 * Migration 0105 (found by suffix, never by number): its four `dc_systems` ALTERs and nothing else.
 * The file's review triggers are deliberately not applied — their bodies read `catalogue_reviews`
 * and `products`, which this harness does not build for that purpose (the review harness has its
 * own full-shape builder, EBATT-725 sprint 1).
 */
export function ratingBasisAlters(): string[] {
  const files = readdirSync(dir).filter((file) => file.endsWith("_dc-systems-rating-basis.sql"));
  if (files.length !== 1) {
    throw new Error(`expected one *_dc-systems-rating-basis.sql migration, found ${files.length}`);
  }
  const alters = read(files[0]).match(/ALTER TABLE dc_systems ADD COLUMN [^;]+;/g) ?? [];
  if (alters.length !== 4) {
    throw new Error(`expected four dc_systems rating-basis ALTERs, found ${alters.length}`);
  }
  return alters;
}

/**
 * Migration 0108 (found by suffix, never by number): its two additive `offers` ALTERs. The
 * `quote_responses` pair in the same file is not applied here — this harness builds no such table.
 */
export function offersIncotermOriginAlters(): string[] {
  const files = readdirSync(dir).filter((file) => file.endsWith("_quote-incoterm-origin.sql"));
  if (files.length !== 1) {
    throw new Error(`expected one *_quote-incoterm-origin.sql migration, found ${files.length}`);
  }
  const alters = read(files[0]).match(/ALTER TABLE offers ADD COLUMN [^;]+;/g) ?? [];
  if (alters.length !== 2) {
    throw new Error(`expected two offers incoterm/origin ALTERs, found ${alters.length}`);
  }
  return alters;
}

/**
 * The dc_systems table as 0063 + 0090 + 0092 + 0105's four ALTERs leave it, for a suite that needs
 * it on top of `createRegistryDb`. A helper rather than part of `createRegistryDb`: 0098, 0099 and
 * component-visibility create the table themselves, and an unconditional CREATE would break them
 * (EBATT-717 plan V11).
 */
export function applyDcSystemsSchema(db: SqliteDb): void {
  db.exec(read("0063_dc-systems-catalog.sql"));
  db.exec(read("0090_dc-systems-publisher-owned.sql"));
  db.exec(read("0092_dc-systems-row-version.sql"));
  // EBATT-725 sprint 2: the writers name the three basis columns, so the table must carry them.
  for (const alter of ratingBasisAlters()) db.exec(alter);
}

/** Migration 0099's DDL slice (everything before its backfill): products.status, offers, two indexes. */
const offersFiles = readdirSync(dir).filter((f) => /^\d{4}_offers\.sql$/.test(f));
if (offersFiles.length !== 1) throw new Error(`expected one offers migration, found ${offersFiles.length}`);
const offersSql = read(offersFiles[0]);
const OFFERS_BACKFILL_START = offersSql.indexOf("-- BEGIN offers-backfill");
if (OFFERS_BACKFILL_START < 0) throw new Error("migration 0099 backfill marker not found");
const OFFERS_DDL = offersSql.slice(0, OFFERS_BACKFILL_START);

/** Comment-stripped, whitespace-collapsed SQL — the form W1/W6 compare builders against 0097 in. */
export const collapse = (sql: string): string => sql.replace(/--[^\n]*/g, " ").replace(/\s+/g, " ").trim();

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (value === undefined ? null : value));

const EMPTY_META = { duration: 0, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 };

interface InternalStatement {
  __sql: string;
  __args: () => unknown[];
}

interface SqliteWriteResult {
  changes?: number | bigint;
  lastInsertRowid?: number | bigint;
}

/**
 * Minimal D1 adapter over node:sqlite: `prepare/bind/first/all/run/batch`. `batch` executes the
 * statements in order inside BEGIN IMMEDIATE / COMMIT and rolls back on error, so a real
 * `executePromotionBatch` (whose later statements read an earlier insert's row) behaves as on D1.
 * `run` returns the statement's own row count, required by the meta.changes-gated writers.
 */
function sqliteAdapter(handle: SqliteDb, issued: string[]): D1Database {
  const rowsOf = (sql: string, args: unknown[]): Row[] => {
    const widened = handle.prepare(sql) as unknown as { all: (...values: unknown[]) => Row[] };
    return widened.all(...args).map((row) => ({ ...row }));
  };
  const prepare = (sql: string) => {
    issued.push(sql);
    let args: unknown[] = [];
    const statement = {
      __sql: sql,
      __args: () => args,
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      first: async <T,>() => (rowsOf(sql, args)[0] ?? null) as T | null,
      all: async <T,>() => ({ results: rowsOf(sql, args) as T, success: true, meta: EMPTY_META }),
      run: async () => {
        const widened = handle.prepare(sql) as unknown as { run: (...values: unknown[]) => SqliteWriteResult };
        const info = widened.run(...args);
        return {
          success: true,
          meta: {
            ...EMPTY_META,
            changes: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
          },
        };
      },
      raw: async <T,>() => rowsOf(sql, args) as T[],
    };
    return statement as unknown as D1PreparedStatement;
  };
  const database = {
    prepare,
    batch: async (statements: D1PreparedStatement[]) => {
      handle.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((statement) => {
          const internal = statement as unknown as InternalStatement;
          return { results: rowsOf(internal.__sql, internal.__args()), success: true, meta: EMPTY_META };
        });
        handle.exec("COMMIT");
        return results;
      } catch (error) {
        try {
          handle.exec("ROLLBACK");
        } catch {
          // rollback failure is secondary to the original write error
        }
        throw error;
      }
    },
    dump: async () => new ArrayBuffer(0),
    exec: async () => ({ count: 0, duration: 0 }),
  };
  return database as unknown as D1Database;
}

/** Opens a fresh `:memory:` database with every parent table, the 0097 registry tables and a D1 adapter. */
export function createRegistryDb(
  { includeOffersDdl = true }: { includeOffersDdl?: boolean } = {},
): { db: SqliteDb; d1: D1Database; issued: string[] } {
  const db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(USERS_DDL);
  db.exec(ORGANISATIONS_DDL);
  db.exec(ORGANISATIONS_SEED);
  db.exec(KERERU_ORG);
  db.exec(TENANTS_DDL);
  db.exec(TENANTS_SEED);
  for (const alter of TENANTS_ALTERS) db.exec(alter);
  db.exec(TENANTS_OWNER);
  db.exec(KERERU_TENANT);
  db.exec(MANUFACTURERS_DDL);
  for (const alter of MANUFACTURERS_ALTERS) db.exec(alter);
  db.exec(BATTERIES_DDL);
  for (const alter of BATTERIES_ALTERS) db.exec(alter);
  db.exec(DISCHARGE_DDL);
  db.exec(BATTERY_DOCUMENTS_DDL);
  db.exec(PROMOTIONS_DDL);
  db.exec(POWER_COMPONENTS_DDL);
  for (const alter of POWER_COMPONENTS_ALTERS) db.exec(alter);
  db.exec(CABINETS_DDL);
  for (const alter of CABINETS_ALTERS) db.exec(alter);
  db.exec(PENDING_CABINETS_DDL);
  db.exec(REGISTRY_DDL);
  if (includeOffersDdl) {
    db.exec(OFFERS_DDL);
    // EBATT-805: 0108's two offers columns; without them every offer SELECT o.incoterm throws.
    for (const alter of offersIncotermOriginAlters()) db.exec(alter);
  }
  const issued: string[] = [];
  return { db, d1: sqliteAdapter(db, issued), issued };
}
