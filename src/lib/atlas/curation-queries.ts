/**
 * EBATT-315 Sprint 4 — D1 queries for the reviewer-entered Atlas product
 * curation overlay (spec completion + discharge-rate table). Raw parameterized
 * SQL over the two tables migration 0066 created, against the Sprint-3 Zod
 * contracts (curation-schemas.ts); mirrors manufacturer-curation-queries.ts.
 * ebatt-owned overlay — atlas never writes it. Two JS↔SQLite conversions:
 * chemistry_confirmed boolean↔INTEGER 0/1, optional numerics undefined↔NULL.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { ATLAS_EXTRACTION_ENTERED_BY } from "./curation-schemas";
import type {
  CurationRow,
  CurationUpsert,
  MappedChemistry,
  ProductDischargeRate,
} from "./curation-schemas";
import type { ProductCurationPrefillEntry } from "./kb-ingest-schema";
import type { AtlasProductSpecSource } from "./promotion-readiness";

/** Raw atlas_product_curation row as D1 returns it (SQL NULL → JS null; 0/1 ints). */
interface RawCurationRow {
  atlas_product_id: string;
  cell_count: number | null;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  weight_kg: number | null;
  design_life_years: number | null;
  product_range: string | null;
  corrected_nominal_voltage: number | null;
  corrected_capacity_ah: number | null;
  chemistry_mapped: string | null;
  chemistry_confirmed: number;
  notes: string | null;
  updated_by: string;
  updated_at: string;
}

/**
 * Read the curation overlay for one atlas product; null when un-curated. Maps the
 * raw row to CurationRow (chemistry_confirmed 0/1→boolean, NULL numerics→undefined).
 */
export async function getCuration(
  db: D1Database,
  productId: string,
): Promise<CurationRow | null> {
  const raw = await db
    .prepare(
      `SELECT atlas_product_id, cell_count, length_mm, width_mm, height_mm,
              weight_kg, design_life_years, product_range,
              corrected_nominal_voltage, corrected_capacity_ah, chemistry_mapped,
              chemistry_confirmed, notes, updated_by, updated_at
       FROM atlas_product_curation
       WHERE atlas_product_id = ?`,
    )
    .bind(productId)
    .first<RawCurationRow>();
  if (!raw) return null;

  return {
    atlas_product_id: raw.atlas_product_id,
    cell_count: raw.cell_count ?? undefined,
    length_mm: raw.length_mm ?? undefined,
    width_mm: raw.width_mm ?? undefined,
    height_mm: raw.height_mm ?? undefined,
    weight_kg: raw.weight_kg ?? undefined,
    design_life_years: raw.design_life_years ?? undefined,
    product_range: raw.product_range ?? undefined,
    corrected_nominal_voltage: raw.corrected_nominal_voltage ?? undefined,
    corrected_capacity_ah: raw.corrected_capacity_ah ?? undefined,
    chemistry_mapped:
      (raw.chemistry_mapped as MappedChemistry | null) ?? undefined,
    chemistry_confirmed: raw.chemistry_confirmed === 1,
    notes: raw.notes ?? undefined,
    updated_by: raw.updated_by,
    updated_at: raw.updated_at,
  };
}

/**
 * Insert or update one product's curation. ON CONFLICT(atlas_product_id) DO UPDATE
 * overwrites every field; updated_by/updated_at advance each write. Optionals bind
 * NULL when undefined; chemistry_confirmed binds 1/0. All values bound.
 */
export async function upsertCuration(
  db: D1Database,
  productId: string,
  values: CurationUpsert,
  userId: string,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO atlas_product_curation
         (atlas_product_id, cell_count, length_mm, width_mm, height_mm,
          weight_kg, design_life_years, product_range, corrected_nominal_voltage,
          corrected_capacity_ah, chemistry_mapped, chemistry_confirmed, notes,
          updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(atlas_product_id) DO UPDATE SET
         cell_count = excluded.cell_count, length_mm = excluded.length_mm,
         width_mm = excluded.width_mm, height_mm = excluded.height_mm,
         weight_kg = excluded.weight_kg,
         design_life_years = excluded.design_life_years,
         product_range = excluded.product_range,
         corrected_nominal_voltage = excluded.corrected_nominal_voltage,
         corrected_capacity_ah = excluded.corrected_capacity_ah,
         chemistry_mapped = excluded.chemistry_mapped,
         chemistry_confirmed = excluded.chemistry_confirmed,
         notes = excluded.notes, updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(
      productId,
      values.cell_count ?? null,
      values.length_mm ?? null,
      values.width_mm ?? null,
      values.height_mm ?? null,
      values.weight_kg ?? null,
      values.design_life_years ?? null,
      values.product_range ?? null,
      values.corrected_nominal_voltage ?? null,
      values.corrected_capacity_ah ?? null,
      values.chemistry_mapped ?? null,
      values.chemistry_confirmed ? 1 : 0,
      values.notes ?? null,
      userId,
      now,
    )
    .run();
}

/**
 * Read the atlas-product spec source used to derive readiness (EBATT-316); null
 * when the product id is unknown — this drives the curation route's 404. Selects
 * only the four AtlasProductSpecSource fields, so a non-null row means existence.
 */
export async function getAtlasProduct(
  db: D1Database,
  productId: string,
): Promise<AtlasProductSpecSource | null> {
  const row = await db
    .prepare(
      `SELECT chemistry, model_number, voltage_nominal, capacity_ah
       FROM atlas_products WHERE product_id = ?`,
    )
    .bind(productId)
    .first<AtlasProductSpecSource>();
  return row ?? null;
}

/**
 * List one product's discharge rates, ordered by (end_voltage_vpc,
 * duration_minutes). Returns only the three ProductDischargeRate fields (provenance
 * is audit-only); empty array when none entered.
 */
export async function getProductDischargeRates(
  db: D1Database,
  productId: string,
): Promise<ProductDischargeRate[]> {
  const res = await db
    .prepare(
      `SELECT end_voltage_vpc, duration_minutes, amps
       FROM atlas_product_discharge_rates
       WHERE atlas_product_id = ?
       ORDER BY end_voltage_vpc, duration_minutes`,
    )
    .bind(productId)
    .all<ProductDischargeRate>();
  return res.results ?? [];
}

/**
 * Replace one product's entire discharge-rate set atomically: a DELETE plus one
 * INSERT per rate in a single db.batch() (implicit transaction), so a failed rate
 * never leaves a partial set. Empty rates clears the set. Stamps entered_by=userId,
 * entered_at=now. Duplicate (end_voltage_vpc, duration_minutes) pairs within one
 * call violate the composite PK — dedup is the caller's (EBATT-316) concern.
 */
export async function replaceProductDischargeRates(
  db: D1Database,
  productId: string,
  rates: ProductDischargeRate[],
  userId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const statements = [
    db
      .prepare(
        `DELETE FROM atlas_product_discharge_rates WHERE atlas_product_id = ?`,
      )
      .bind(productId),
    ...rates.map((r) =>
      db
        .prepare(
          `INSERT INTO atlas_product_discharge_rates
             (atlas_product_id, end_voltage_vpc, duration_minutes, amps,
              entered_by, entered_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          productId,
          r.end_voltage_vpc,
          r.duration_minutes,
          r.amps,
          userId,
          now,
        ),
    ),
  ];
  await db.batch(statements);
}

/**
 * EBATT-492 clobber guard (programme Constraint 8) — does this product hold any
 * discharge row a REVIEWER entered? True means the machine path must treat the whole
 * product as a no-op. LIMIT 1: the guard is existential, not a count.
 *
 * Deliberately NOT folded into getProductDischargeRates, whose three-column shape is
 * the shared ProductDischargeRate contract used by the curated PUT route (DP-10).
 */
export async function hasReviewerEnteredDischargeRates(
  db: D1Database,
  productId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS found
       FROM atlas_product_discharge_rates
       WHERE atlas_product_id = ? AND entered_by <> ?
       LIMIT 1`,
    )
    .bind(productId, ATLAS_EXTRACTION_ENTERED_BY)
    .first<{ found: number }>();
  return row != null;
}

/**
 * EBATT-493 ownership guard — has a REVIEWER written this product's curation row?
 * True means the machine pre-fill path must treat the whole product as a no-op.
 *
 * A reviewer who has touched a row owns it PERMANENTLY: only an absent row, or a row
 * the machine itself wrote (updated_by = 'atlas-extraction'), may be written by the
 * machine. LIMIT 1 because the guard is existential, not a count.
 *
 * Mirrors hasReviewerEnteredDischargeRates above; deliberately NOT folded into
 * getCuration, whose 15-column shape is the CurationRow contract the curated PUT
 * route consumes.
 */
export async function hasReviewerOwnedCuration(
  db: D1Database,
  productId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS found
       FROM atlas_product_curation
       WHERE atlas_product_id = ? AND updated_by <> ?
       LIMIT 1`,
    )
    .bind(productId, ATLAS_EXTRACTION_ENTERED_BY)
    .first<{ found: number }>();
  return row != null;
}

/**
 * Half-up round to INTEGER for the three INTEGER dimension columns. Math.round is
 * half-up for POSITIVE values only — the wire schema's .min(1) (EBATT-493 plan D1)
 * guarantees positivity, so this is the documented half-up rule and not an accident.
 * Never applied to weight_kg (REAL) or to the already-.int() fields.
 */
const mm = (v: number | undefined): number | null =>
  v === undefined ? null : Math.round(v);

/**
 * EBATT-493 — write ONE product's machine-extracted curation pre-fill. Returns
 * "skipped" when a reviewer owns the row, "written" otherwise.
 *
 * This is deliberately NOT upsertCuration. upsertCuration (:84-130) is a whole-row
 * ON CONFLICT DO UPDATE that overwrites EVERY column including chemistry_confirmed,
 * notes and both corrected_* — reusing it from a machine path is the F-1 regression
 * that already happened once (docs/ops/2026-09-07-atlas-verification.md).
 *
 * Two independent protections, deliberately redundant:
 *   1. the hasReviewerOwnedCuration guard below, which refuses the whole product; and
 *   2. the COLUMN LIST itself — the five reviewer-owned columns appear in neither the
 *      INSERT list nor the DO UPDATE SET list, so even a bypassed guard cannot reach
 *      them. See the comments on the SQL.
 *
 * NOT ATOMIC, knowingly: the guard read and the write are separate statements, exactly
 * as at kb-writer.ts:174-203. A reviewer writing between them is a theoretical lost
 * update. This is the same accepted property EBATT-492 shipped under; the durable
 * ownership marker is updated_by <> 'atlas-extraction'. Do not "fix" it with a
 * transaction.
 */
export async function prefillCurationFromMachine(
  db: D1Database,
  entry: ProductCurationPrefillEntry,
): Promise<"written" | "skipped"> {
  if (await hasReviewerOwnedCuration(db, entry.atlas_product_id)) {
    return "skipped";
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      // INSERT column list — exactly 10: atlas_product_id + the 7 machine columns +
      // updated_by + updated_at. All 7 machine columns appear even when the entry
      // omits them (bound NULL), because COALESCE(excluded.<col>, …) in the UPDATE
      // arm requires excluded.<col> to exist.
      //
      // chemistry_confirmed is ABSENT from this list so its NOT NULL DEFAULT 0
      // applies on insert — machine data is unconfirmed by definition.
      // chemistry_mapped, notes, corrected_nominal_voltage and corrected_capacity_ah
      // are likewise absent; SQLite fills NULL.
      `INSERT INTO atlas_product_curation
         (atlas_product_id, cell_count, length_mm, width_mm, height_mm,
          weight_kg, design_life_years, product_range, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(atlas_product_id) DO UPDATE SET
         cell_count        = COALESCE(excluded.cell_count,        atlas_product_curation.cell_count),
         length_mm         = COALESCE(excluded.length_mm,         atlas_product_curation.length_mm),
         width_mm          = COALESCE(excluded.width_mm,          atlas_product_curation.width_mm),
         height_mm         = COALESCE(excluded.height_mm,         atlas_product_curation.height_mm),
         weight_kg         = COALESCE(excluded.weight_kg,         atlas_product_curation.weight_kg),
         design_life_years = COALESCE(excluded.design_life_years, atlas_product_curation.design_life_years),
         product_range     = COALESCE(excluded.product_range,     atlas_product_curation.product_range),
         updated_by        = excluded.updated_by,
         updated_at        = excluded.updated_at`,
      // ^ LOAD-BEARING OMISSION, do not "complete" this SET list. chemistry_confirmed
      // MUST NOT appear here, nor may chemistry_mapped, notes, or either corrected_*.
      // Adding any one of them silently restores the F-1 regression: a machine dump
      // would erase a reviewer's confirmation and corrections. This omission IS the
      // safety property of EBATT-493, and it is asserted by a unit test against the
      // captured SQL text (kb-ingest-route.test.ts) precisely because a comment alone
      // would not survive a later "completeness" edit.
      //
      // COALESCE means an OMITTED field never clears a known value — a re-extraction
      // that lost width_mm leaves the stored width_mm intact.
      //
      // updated_by = excluded.updated_by is safe on the UPDATE arm ONLY because the
      // guard above has already proved the existing row is machine-owned or absent.
    )
    .bind(
      entry.atlas_product_id,
      entry.cell_count ?? null, // ?? null — D1 .bind(undefined) throws D1_TYPE_ERROR
      mm(entry.length_mm),
      mm(entry.width_mm),
      mm(entry.height_mm),
      entry.weight_kg ?? null, // REAL: bound as given, never rounded
      entry.design_life_years ?? null,
      entry.product_range ?? null,
      ATLAS_EXTRACTION_ENTERED_BY,
      now,
    )
    .run();

  return "written";
}
