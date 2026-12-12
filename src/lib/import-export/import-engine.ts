/**
 * Battery data import engine (EBATT-009).
 * Orchestrates: parse CSV -> validate rows -> resolve manufacturers -> upsert batteries/rates.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { parseCsv } from "./csv-parser";
import {
  batteryImportRowSchema,
  dischargeRateImportRowSchema,
  type BatteryImportRow,
  type ImportResult,
  type ImportRowError,
  type ImportOptions,
  REQUIRED_BATTERY_HEADERS,
  REQUIRED_DISCHARGE_HEADERS,
  missingRatingBasisHeaders,
} from "./schemas";
import { validateImportData } from "@/lib/validation/import-validator";
import { ENFORCING_DISCHARGE_RULE_IDS } from "@/lib/validation/rules/discharge-rules";
import {
  upsertManufacturer,
  upsertBattery,
  getBatteryByModelName,
} from "@/lib/batteries/queries";
import { replaceDischargeRates } from "@/lib/batteries/discharge-writer";


/**
 * One pre-validated battery row, with the caller-supplied line number used
 * for error reporting. CSV callers pass `rowNum = i + 2` (1-based, header offset).
 * JSON callers (e.g. Atlas) pass `rowNum = i + 1` (1-based, no header).
 */
export interface BatchedBatteryRow {
  rowNum: number;
  data: BatteryImportRow;
}

/**
 * Persist a batch of pre-validated battery rows to D1. Manufacturer-name → id
 * cache is per-call; manufacturer upsert is invoked the first time a name is
 * seen in `rows`. Each row's upsert error is collected into `errors` with the
 * caller-supplied `rowNum`; the batch does NOT abort on first error.
 *
 * All upserts are scoped to `tenantId` (batteries.tenant_id is NOT NULL since
 * migration 0043). Manufacturers are global reference data — `tenant_id` is
 * accepted by `upsertManufacturer` for API stability but not persisted.
 *
 * Called by importBatteries (CSV) only; the Atlas ingest path does not use it (A11).
 */
export async function importBatteryRows(
  db: D1Database,
  tenantId: string,
  rows: BatchedBatteryRow[],
): Promise<{
  imported: number;
  updated: number;
  errors: ImportRowError[];
}> {
  const errors: ImportRowError[] = [];
  let imported = 0;
  let updated = 0;
  const manufacturerCache = new Map<string, number>();

  for (const { rowNum, data } of rows) {
    try {
      let manufacturerId = manufacturerCache.get(data.manufacturer);
      if (manufacturerId === undefined) {
        manufacturerId = await upsertManufacturer(db, {
          tenant_id: tenantId,
          name: data.manufacturer,
        });
        manufacturerCache.set(data.manufacturer, manufacturerId);
      }

      const basis = data.capacity_rate_hours === undefined ? undefined : {
        capacity_rate_hours: data.capacity_rate_hours,
        end_cell_voltage: data.end_cell_voltage ?? null,
        capacity_ref_temp_c: data.capacity_ref_temp_c ?? null,
      };
      const result = await upsertBattery(db, {
        tenant_id: tenantId,
        manufacturer_id: manufacturerId,
        model_name: data.model_name,
        product_range: data.product_range,
        chemistry: data.chemistry,
        nominal_voltage: data.nominal_voltage,
        cell_count: data.cell_count,
        nominal_capacity_ah: data.nominal_capacity_ah,
        weight_kg: data.weight_kg,
        length_mm: data.length_mm,
        width_mm: data.width_mm,
        height_mm: data.height_mm,
        design_life_years: data.design_life_years,
        rating_basis: basis,
      });

      if (result.created) imported++;
      else updated++;
    } catch (err) {
      errors.push({
        row: rowNum,
        message: err instanceof Error ? err.message : "Unknown database error",
      });
    }
  }

  return { imported, updated, errors };
}

/**
 * Import batteries from CSV text.
 * @param tenantId - Tenant that owns the imported batteries (batteries.tenant_id).
 * @param options.skipValidation - Skip EBATT-033 validation rules (default: true for backward compat)
 */
export async function importBatteries(
  db: D1Database,
  csvText: string,
  tenantId: string,
  options?: ImportOptions,
): Promise<ImportResult> {
  const { headers, rows } = parseCsv(csvText);
  const errors: ImportRowError[] = [];

  const missing = REQUIRED_BATTERY_HEADERS.filter((h) => !headers.includes(h));
  const missingBasis = missing.length > 0 ? [] : missingRatingBasisHeaders(headers);
  if (missing.length > 0 || missingBasis.length > 0) {
    const message = missing.length > 0
      ? `Missing required headers: ${missing.join(", ")}`
      : `Rating basis columns come as a set; missing: ${missingBasis.join(", ")}`;
    return {
      type: "batteries", totalRows: rows.length, imported: 0, updated: 0, skipped: rows.length,
      errors: [{ row: 0, message }],
    };
  }

  // Run EBATT-033 validation rules (opt-in, enabled by default)
  let validationSummary: ImportResult["validationResult"];
  if (options?.skipValidation === false && rows.length > 0) {
    const valResult = await validateImportData(rows, "batteries", db);
    validationSummary = {
      valid: valResult.valid,
      totalRules: valResult.totalRules,
      passed: valResult.passed,
      failed: valResult.failed,
      warnings: valResult.warnings,
      issueCount: valResult.issues.length,
      executionTimeMs: valResult.executionTimeMs,
    };

    // Add critical/error validation issues as import errors
    for (const issue of valResult.issues) {
      if (issue.severity === "critical" || issue.severity === "error") {
        errors.push({
          // #947: `issue.row` is 1-based over the DATA rows, while the Zod and
          // D1 pushes below use `i + 2` — the physical CSV line. Reporting one
          // row under two different numbers is unreadable, so every
          // `errors[].row` in this result is a CSV line number. The discharge
          // back-map still reads the RAW `issue.row`; do not convert there.
          row: issue.row !== undefined ? issue.row + 1 : 0,
          field: issue.field,
          message: `[${issue.ruleId}] ${issue.message}`,
          value: issue.value !== undefined ? String(issue.value) : undefined,
        });
      }
    }
  }

  const batch: BatchedBatteryRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    const rowNum = i + 2;
    const raw = rows[i];

    const validation = batteryImportRowSchema.safeParse(raw);
    if (!validation.success) {
      for (const issue of validation.error.issues) {
        errors.push({
          row: rowNum,
          field: issue.path.join("."),
          message: issue.message,
          value: String(raw[issue.path[0] as string] ?? ""),
        });
      }
      continue;
    }
    batch.push({ rowNum, data: validation.data });
  }

  const helperResult = await importBatteryRows(db, tenantId, batch);
  errors.push(...helperResult.errors);

  return {
    type: "batteries",
    totalRows: rows.length,
    imported: helperResult.imported,
    updated: helperResult.updated,
    skipped: rows.length - helperResult.imported - helperResult.updated,
    errors,
    ...(validationSummary ? { validationResult: validationSummary } : {}),
  };
}

/**
 * Import discharge rates from CSV text.
 * Rates are grouped by model_name. For each battery, existing rates are
 * deleted and replaced with the new set (delete-and-replace strategy).
 * @param tenantId - Tenant whose batteries the rates attach to (model lookup is tenant-scoped).
 */
export async function importDischargeRates(
  db: D1Database,
  csvText: string,
  tenantId: string,
  options?: ImportOptions,
): Promise<ImportResult> {
  const { headers, rows } = parseCsv(csvText);
  const errors: ImportRowError[] = [];
  let imported = 0;

  const missing = REQUIRED_DISCHARGE_HEADERS.filter(
    (h) => !headers.includes(h),
  );
  if (missing.length > 0) {
    return {
      type: "discharge_rates",
      totalRows: rows.length,
      imported: 0,
      updated: 0,
      skipped: rows.length,
      errors: [
        {
          row: 0,
          message: `Missing required headers: ${missing.join(", ")}`,
        },
      ],
    };
  }

  // EBATT-408 §2.7: EBATT-033 issues were previously reported into `errors` and
  // then ignored, so an error-severity rule could not stop an insert. Reject at
  // MODEL-GROUP granularity: importDischargeRates has replace semantics
  // (the replace runs before the inserts), so dropping only the offending rows
  // would replace a battery's stored curve with a partial one —
  // strictly worse than rejecting that model's upload.
  //
  // Scoped to ENFORCING_DISCHARGE_RULE_IDS, NOT to every error-severity rule:
  // see docs/plans/EBATT-408-Sprint4-implementation-plan.md §3 (enforcing
  // DR-DUR-001 would reject 80 of the 88 catalogued models on re-import).
  const rejectedModels = new Set<string>();
  let rejectedAll = false;

  // Shared by the chemistry pre-pass below and the insert loop further down, so
  // a model is looked up at most once per import (SPEC §7). The type is derived
  // from the query so it cannot drift from that function's return shape.
  type BatteryLookup = Awaited<ReturnType<typeof getBatteryByModelName>>;
  const batteryCache = new Map<string, BatteryLookup>();

  // Run EBATT-033 validation rules (opt-in, enabled by default)
  let validationSummary: ImportResult["validationResult"];
  if (options?.skipValidation === false && rows.length > 0) {
    // EBATT-408 Sprint 5: the discharge-rates CSV contract carries no chemistry
    // column, so DR-EVP-001/DR-EVP-002 read "" and never fired (SPEC §2.4).
    // Resolve chemistry once per DISTINCT model and attach it to the rows handed
    // to validateImportData. Results land in batteryCache, which the insert loop
    // below reuses — the path must not query D1 twice per model.
    //
    // Deliberately inside the skipValidation === false branch: a caller that
    // runs with validation off sees zero added D1 traffic and zero behaviour
    // change.
    const chemistryByModel = new Map<string, string>();
    for (const raw of rows) {
      const modelName = String(raw.model_name ?? "").trim();
      if (!modelName || batteryCache.has(modelName)) continue;
      const battery = await getBatteryByModelName(db, tenantId, modelName);
      batteryCache.set(modelName, battery); // caches null too — one query max
      if (battery?.chemistry) chemistryByModel.set(modelName, battery.chemistry);
    }

    // 1:1 with `rows` and in the same order, so `issue.row` (1-based over this
    // array) still indexes `rows` in the back-mapping loop below. Only
    // OVERWRITE chemistry when the catalogue resolved one — never erase a
    // caller-supplied value with undefined.
    const rowsForValidation = rows.map((r) => {
      const chem = chemistryByModel.get(String(r.model_name ?? "").trim());
      return chem ? { ...r, chemistry: chem } : r;
    });

    const valResult = await validateImportData(
      rowsForValidation,
      "discharge_rates",
      db,
    );
    validationSummary = {
      valid: valResult.valid,
      totalRules: valResult.totalRules,
      passed: valResult.passed,
      failed: valResult.failed,
      warnings: valResult.warnings,
      issueCount: valResult.issues.length,
      executionTimeMs: valResult.executionTimeMs,
    };

    for (const issue of valResult.issues) {
      if (issue.severity === "critical" || issue.severity === "error") {
        errors.push({
          // #947: `issue.row` is 1-based over the DATA rows, while the Zod and
          // D1 pushes below use `i + 2` — the physical CSV line. Reporting one
          // row under two different numbers is unreadable, so every
          // `errors[].row` in this result is a CSV line number. The discharge
          // back-map still reads the RAW `issue.row`; do not convert there.
          row: issue.row !== undefined ? issue.row + 1 : 0,
          field: issue.field,
          message: `[${issue.ruleId}] ${issue.message}`,
          value: issue.value !== undefined ? String(issue.value) : undefined,
        });
      }
    }

    // Back-map each enforcing issue onto the model whose group it belongs to.
    // Every discharge rule emits `row: i + 1` where `i` indexes `rows`, so
    // `rows[issue.row - 1]` is the originating row. The `[RULE-ID] ...` message
    // is already in `errors` from the loop above — do not push a second copy.
    for (const issue of valResult.issues) {
      if (!ENFORCING_DISCHARGE_RULE_IDS.has(issue.ruleId)) continue;
      if (issue.severity !== "critical" && issue.severity !== "error") continue;

      const idx = (issue.row ?? 0) - 1;
      const raw = idx >= 0 && idx < rows.length ? rows[idx] : undefined;
      // ratesByModel is keyed on the trimmed model name (see
      // dischargeRateImportRowSchema), so the rejection set must trim too.
      const model = String(raw?.model_name ?? "").trim();

      if (model) {
        rejectedModels.add(model);
      } else {
        // Fail closed. REACHABLE: engine.ts synthesizes an issue with this
        // rule's id, severity "error" and NO `row` whenever a rule throws or
        // times out, so an exception inside DR-SYN-001/DR-EVP-001/DR-EVP-002
        // rejects the whole upload. (An earlier revision of this comment
        // claimed it was unreachable — it never was.) #947 requires that the
        // operator be told; the message is pushed after the loop, once.
        rejectedAll = true;
      }
    }

    // #947: without these, a rejected model's CLEAN rows disappear behind a
    // bare `continue` below with nothing said, and `skipped` is the only trace.
    // The offending row keeps its own `[RULE-ID]` message from the loop above —
    // this explains the rows that had no issue of their own.
    if (rejectedAll) {
      errors.push({
        row: 0,
        message:
          `Whole file rejected: a blocking validation rule failed without ` +
          `naming a row, so no model could be cleared for import. No rows ` +
          `were written and no existing discharge curve was changed.`,
      });
    } else {
      for (const model of rejectedModels) {
        errors.push({
          row: 0,
          field: "model_name",
          value: model,
          message:
            `Model '${model}' rejected as a group — see the [RULE-ID] errors ` +
            `above. Discharge rates replace a battery's whole curve, so one ` +
            `blocking row rejects all rows for that model. Nothing was ` +
            `written and the stored curve is unchanged.`,
        });
      }
    }
  }

  // Group validated rows by model_name for batch processing
  const ratesByModel = new Map<
    string,
    Array<{
      rowNum: number;
      end_voltage_vpc: number;
      duration_minutes: number;
      amps: number;
    }>
  >();

  for (let i = 0; i < rows.length; i++) {
    const rowNum = i + 2;
    const raw = rows[i];

    const validation = dischargeRateImportRowSchema.safeParse(raw);
    if (!validation.success) {
      for (const issue of validation.error.issues) {
        errors.push({
          row: rowNum,
          field: issue.path.join("."),
          message: issue.message,
          value: String(raw[issue.path[0] as string] ?? ""),
        });
      }
      continue;
    }

    const data = validation.data;
    const existing = ratesByModel.get(data.model_name) ?? [];
    existing.push({
      rowNum,
      end_voltage_vpc: data.end_voltage_vpc,
      duration_minutes: data.duration_minutes,
      amps: data.amps,
    });
    ratesByModel.set(data.model_name, existing);
  }

  // Process each battery's rates. batteryCache is declared above and may
  // already be populated by the chemistry pre-pass; a cached `null` is a hit,
  // so the "not found" path below is unchanged and is not re-queried.
  for (const [modelName, rates] of ratesByModel) {
    // EBATT-408: placement is load-bearing — this `continue` must precede both
    // getBatteryByModelName and the replace, or the stored curve is destroyed
    // before the guard has any effect. Rejected rows fall
    // out of `imported` and are already counted by `skipped` below.
    if (rejectedAll || rejectedModels.has(modelName)) continue;

    let battery = batteryCache.get(modelName);
    if (battery === undefined) {
      battery = await getBatteryByModelName(db, tenantId, modelName);
      batteryCache.set(modelName, battery);
    }

    if (!battery) {
      for (const rate of rates) {
        errors.push({
          row: rate.rowNum,
          field: "model_name",
          // #947: the lookup is tenant-scoped and production serves TWO active
          // tenants (ebatt / ethospower), so a bare "not found" is ambiguous —
          // the same file uploaded from the other host misses legitimately.
          message: `Battery '${modelName}' not found in the '${tenantId}' catalogue`,
          value: modelName,
        });
      }
      continue;
    }

    try {
      await replaceDischargeRates(db, battery.id, rates);
      imported += rates.length;
    } catch (err) {
      for (const rate of rates) {
        errors.push({
          row: rate.rowNum,
          message:
            err instanceof Error ? err.message : "Unknown database error",
        });
      }
    }
  }

  return {
    type: "discharge_rates",
    totalRows: rows.length,
    imported,
    updated: 0,
    skipped: rows.length - imported,
    errors,
    ...(validationSummary ? { validationResult: validationSummary } : {}),
  };
}
