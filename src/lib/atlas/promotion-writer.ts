/**
 * EBATT-317 Sprint 3 — atomic catalog writer for Atlas→core-catalog promotion.
 *
 * `executePromotionBatch` assembles ONE `db.batch()` prepared-statement array that
 * writes a promoted Atlas product into the core catalog — a `batteries` upsert, a
 * full `discharge_rates` replace, `battery_documents` INSERT-OR-IGNORE rows, and one
 * `atlas_promotions` audit row — then reads the resulting `battery_id` back by
 * natural key AFTER the batch. It is PURE statement assembly + execution: there are
 * NO reads inside the batch. EBATT-715 Sprint 4: the one read (the existing battery id)
 * runs BEFORE the batch, and the discharge-table lapse statements run before the DELETE
 * because the set comparison reads the stored table. Every dependent statement resolves `battery_id` via a
 * natural-key subselect `(SELECT id FROM batteries WHERE manufacturer_id = ? AND
 * model_name = ?)`, so the whole write is atomic even on a fresh insert — the
 * `batteries` row does not exist until statement 0 of the same batch runs, and D1's
 * implicit-transaction batch executes statements sequentially so later statements see
 * statement 0's effect (batch precedent: doc-register/issue-promote.ts:148).
 *
 * Why not `upsertBattery()`: it is read-then-write and tenant-scoped, so it cannot
 * live inside a `db.batch()`. The batch uses `INSERT ... ON CONFLICT(manufacturer_id,
 * model_name) DO UPDATE` against the REAL global UNIQUE (migration 0003:32). The DO
 * UPDATE deliberately NEVER touches `deactivated_at`, `source_extraction_id`,
 * `created_at`, `tenant_id`, `id`, `manufacturer_id`, or `model_name` — a re-promote
 * refreshes the spec columns but preserves lifecycle/provenance state.
 *
 * Manufacturer-level documents (`battery_id === null`) reuse the batch-composable
 * `insertDocumentIgnore` factory verbatim (NULL literal is correct); battery-scoped
 * documents (`battery_id !== null`) use a writer-local INSERT OR IGNORE whose
 * `battery_id` comes from the subselect (the row's own `battery_id` value is a
 * placeholder the subselect overrides), because the factory binds `battery_id` as a
 * literal that cannot carry a fresh-insert id atomically (plan R1).
 *
 * DARK module (EBATT-317 Sprint 3): the only importer is its own test; the first
 * production consumer is the Sprint 5 `promote-product` route. Zero routes, zero
 * migrations, zero user-facing surface this sprint. `insertPromotion` is NOT
 * batch-composable (it calls `.run()`), so the `atlas_promotions` INSERT is inlined
 * here as its own bound statement.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { BatteryDocumentRow } from "@/lib/batteries/document-schemas";
import type { PromotionRow } from "@/lib/atlas/promotion-queries";
import { insertDocumentIgnore } from "@/lib/batteries/document-queries";
import { dischargeLapseStatements } from "@/lib/batteries/discharge-writer";
import { buildBatteryRegistryStatements } from "@/lib/products/registry-writer";

/** Natural-key subselect resolving `batteries.id`; binds (manufacturerId, modelName). */
const BATTERY_ID_SUBSELECT =
  "(SELECT id FROM batteries WHERE manufacturer_id = ? AND model_name = ?)";

/**
 * Input for one atomic promotion write (SPEC.md §4 verbatim). `manufacturerId` is
 * resolved OUTSIDE the batch via `upsertManufacturer`; `tenantId` is ALWAYS pinned to
 * `DEFAULT_TENANT_ID` by the route. `documents` are fully pre-built rows (ids already
 * generated). `promotion` omits `battery_id` — the writer supplies it via subselect.
 */
export interface PromotionWriteInput {
  tenantId: string;
  manufacturerId: number;
  modelName: string;
  chemistry: "VRLA" | "LiFePO4" | "NiCd" | "VLA";
  nominalVoltage: number;
  cellCount: number;
  nominalCapacityAh: number;
  weightKg: number | null;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  designLifeYears: number | null;
  productRange: string | null;
  sourceAtlasProductId: string;
  dischargeRates: Array<{
    end_voltage_vpc: number;
    duration_minutes: number;
    amps: number;
  }>;
  documents: BatteryDocumentRow[];
  promotion: Omit<PromotionRow, "battery_id">;
}

/** batteries upsert: sets all spec columns + `source_atlas_product_id`; DO UPDATE
 *  refreshes specs + `updated_at`, but NEVER `deactivated_at`/`source_extraction_id`/
 *  `created_at`/`tenant_id`/`id`/natural key. */
function buildBatteryUpsert(
  db: D1Database,
  input: PromotionWriteInput,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO batteries
         (manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
          cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm,
          design_life_years, tenant_id, source_atlas_product_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(manufacturer_id, model_name) DO UPDATE SET
         product_range = excluded.product_range,
         chemistry = excluded.chemistry,
         nominal_voltage = excluded.nominal_voltage,
         cell_count = excluded.cell_count,
         nominal_capacity_ah = excluded.nominal_capacity_ah,
         weight_kg = excluded.weight_kg,
         length_mm = excluded.length_mm,
         width_mm = excluded.width_mm,
         height_mm = excluded.height_mm,
         design_life_years = excluded.design_life_years,
         source_atlas_product_id = excluded.source_atlas_product_id,
         updated_at = unixepoch()`,
    )
    .bind(
      input.manufacturerId,
      input.modelName,
      input.productRange ?? null,
      input.chemistry,
      input.nominalVoltage,
      input.cellCount,
      input.nominalCapacityAh,
      input.weightKg ?? null,
      input.lengthMm,
      input.widthMm,
      input.heightMm,
      input.designLifeYears ?? null,
      input.tenantId,
      input.sourceAtlasProductId,
    );
}

/** discharge_rates full replace: DELETE by resolved battery_id, then one INSERT per
 *  rate (both via the natural-key subselect). Empty rate set => DELETE only. */
function buildDischargeStatements(
  db: D1Database,
  input: PromotionWriteInput,
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `DELETE FROM discharge_rates WHERE battery_id = ${BATTERY_ID_SUBSELECT}`,
      )
      .bind(input.manufacturerId, input.modelName),
  ];
  for (const rate of input.dischargeRates) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps)
           VALUES (${BATTERY_ID_SUBSELECT}, ?, ?, ?)`,
        )
        .bind(
          input.manufacturerId,
          input.modelName,
          rate.end_voltage_vpc,
          rate.duration_minutes,
          rate.amps,
        ),
    );
  }
  return stmts;
}

/** One battery-scoped `battery_documents` INSERT OR IGNORE (18 cols) whose
 *  `battery_id` resolves via the natural-key subselect; the row's own `battery_id`
 *  value is a placeholder the subselect overrides. Same `?? null` nullable
 *  convention as `insertDocumentIgnore`. */
function buildBatteryScopedDocument(
  db: D1Database,
  input: PromotionWriteInput,
  row: BatteryDocumentRow,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO battery_documents
         (id, manufacturer_id, battery_id, document_type, cert_standard, title,
          issuer, issued_date, expires_date, source_url, atlas_certificate_id,
          atlas_citation_id, r2_key, sha256, size_bytes, mime_type, tenant_id,
          created_at)
       VALUES (?, ?, ${BATTERY_ID_SUBSELECT}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.manufacturer_id,
      input.manufacturerId,
      input.modelName,
      row.document_type,
      row.cert_standard ?? null,
      row.title ?? null,
      row.issuer ?? null,
      row.issued_date ?? null,
      row.expires_date ?? null,
      row.source_url,
      row.atlas_certificate_id ?? null,
      row.atlas_citation_id ?? null,
      row.r2_key ?? null,
      row.sha256 ?? null,
      row.size_bytes ?? null,
      row.mime_type ?? null,
      row.tenant_id,
      row.created_at,
    );
}

/** battery_documents statements: factory for manufacturer-level (`battery_id === null`)
 *  rows, subselect-resolved writer-local statement for battery-scoped rows. */
function buildDocumentStatements(
  db: D1Database,
  input: PromotionWriteInput,
): D1PreparedStatement[] {
  return input.documents.map((row) =>
    row.battery_id === null
      ? insertDocumentIgnore(db, row)
      : buildBatteryScopedDocument(db, input, row),
  );
}

/** Inline `atlas_promotions` audit INSERT (`insertPromotion` is not batch-composable).
 *  `battery_id` via subselect; the input omits it. Append-only — never an upsert. */
function buildPromotionInsert(
  db: D1Database,
  input: PromotionWriteInput,
): D1PreparedStatement {
  const p = input.promotion;
  return db
    .prepare(
      `INSERT INTO atlas_promotions
         (id, atlas_product_id, atlas_manufacturer_id, battery_id, promoted_by,
          promoted_by_email, promoted_at, chemistry_mapped, discharge_rows_copied,
          documents_mirrored, documents_linked, stage_flip_result, prior_values_json, notes)
       VALUES (?, ?, ?, ${BATTERY_ID_SUBSELECT}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      p.id,
      p.atlas_product_id,
      p.atlas_manufacturer_id,
      input.manufacturerId,
      input.modelName,
      p.promoted_by,
      p.promoted_by_email,
      p.promoted_at,
      p.chemistry_mapped,
      p.discharge_rows_copied,
      p.documents_mirrored,
      p.documents_linked,
      p.stage_flip_result ?? null,
      p.prior_values_json ?? null,
      p.notes ?? null,
    );
}

/**
 * Atomically write one promoted product into the core catalog and return its
 * `batteryId`. Assembles the ordered statement array
 * `[batteriesUpsert, ...dischargeLapse, dischargeDelete, ...dischargeInserts, ...documentInserts,
 * brand, product, ...documentMirrors, promotionInsert]`, runs it as ONE `db.batch()`
 * (implicit transaction), then reads `battery_id` back by natural key — NOT via
 * `last_row_id`, which is 0/stale on an ON CONFLICT UPDATE. The registry statements
 * come after the typed writes so the battery and its documents exist when the product
 * and mirrors reference them (EBATT-687; SPEC §4.7/§4.8).
 */
export async function executePromotionBatch(
  db: D1Database,
  input: PromotionWriteInput,
): Promise<{ batteryId: number }> {
  const existing = await db
    .prepare("SELECT id FROM batteries WHERE manufacturer_id = ? AND model_name = ?")
    .bind(input.manufacturerId, input.modelName)
    .first<{ id: number }>();

  const statements: D1PreparedStatement[] = [
    buildBatteryUpsert(db, input),
    ...(existing ? dischargeLapseStatements(db, existing.id, input.dischargeRates) : []),
    ...buildDischargeStatements(db, input),
    ...buildDocumentStatements(db, input),
    ...buildBatteryRegistryStatements(db, input.manufacturerId, input.modelName, input.documents.map((d) => d.id)),
    buildPromotionInsert(db, input),
  ];
  await db.batch(statements);

  const row = await db
    .prepare("SELECT id FROM batteries WHERE manufacturer_id = ? AND model_name = ?")
    .bind(input.manufacturerId, input.modelName)
    .first<{ id: number }>();
  if (row === null) {
    throw new Error(
      `promotion-writer: battery not found after batch for manufacturer_id=${input.manufacturerId}, model_name=${input.modelName}`,
    );
  }
  return { batteryId: row.id };
}
