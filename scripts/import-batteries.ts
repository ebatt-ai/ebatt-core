/**
 * Battery data import script for EBATT-022.
 * Reads EverExceed battery data from xlsx and generates D1-compatible SQL.
 *
 * Usage: npx tsx scripts/import-batteries.ts [path-to-xlsx]
 * Output: scripts/output/battery-seed.sql (+ batch files if needed)
 *
 * Data source: ebatt-specs/battery-data-tables/battery-data-tables.xlsx
 * - 5 sheets: 1.85V, 1.80V, 1.75V, 1.67V per 2V cell + LiFePO4
 * - 98 unique battery models from EverExceed
 * - ~2800 discharge rate data points
 *
 * EBATT-764 (#833): a model whose series DR-SYN-001 classifies as derived (C/t fill-in) gets no
 * discharge_rates rows; the script lists those models on stderr and exits 1.
 */

import * as XLSX from "xlsx";
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import {
  syntheticSeriesRejection,
  catalogueRateQualityRejection,
  type DischargeRateWrite,
} from "../src/lib/batteries/discharge-writer";

// --- Constants ---

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// xlsx lives in the sibling ebatt-specs repo
const XLSX_PATH =
  process.argv[2] ||
  resolve(
    __dirname,
    "../../ebatt-specs/battery-data-tables/battery-data-tables.xlsx",
  );
const OUTPUT_DIR = resolve(__dirname, "output");
const OUTPUT_FILE = resolve(OUTPUT_DIR, "battery-seed.sql");
const BATCH_SIZE = 500; // D1 supports up to 500 statements per execute batch

const MANUFACTURER = {
  name: "EverExceed",
  country: "China",
  websiteUrl: "https://www.everexceed.com",
};

/** Map sheet names to end_voltage_vpc values */
const SHEET_VOLTAGE_MAP: Record<string, number> = {
  "1.85 Volts per 2V cell": 1.85,
  "1.80 Volts per 2V cell": 1.8,
  "1.75 Volts per 2V cell": 1.75,
  "1.67 Volts per 2V cell": 1.67,
  "LiFePo4 Data": 0.0,
};

/** Sheets where column index 1 contains product range */
const SHEETS_WITH_RANGE = new Set([
  "1.85 Volts per 2V cell",
  "1.80 Volts per 2V cell",
]);

/**
 * Model naming conventions for voltage inference when xlsx cell is empty:
 * - T12V* or ST-12* → 12V
 * - ST-6* → 6V
 * - MR2-* or SR* → 2V (single cell)
 * - OPzV-* → 2V
 * - TS-LFP* → 3.2V (LiFePO4)
 */
function inferVoltageFromModel(model: string): number | null {
  if (model.startsWith("T12V") || model.startsWith("ST-12")) return 12;
  if (model.startsWith("ST-6")) return 6;
  if (model.startsWith("MR2-") || model.startsWith("SR")) return 2;
  if (model.startsWith("OPzV")) return 2;
  if (model.startsWith("TS-LFP")) return 3.2;
  return null;
}

/**
 * Infer product range from model naming pattern.
 */
function inferRangeFromModel(model: string): string | null {
  if (model.startsWith("T12V") || model.startsWith("T6V")) return "EE T Range";
  if (model.startsWith("ST-")) return "EE Standard";
  if (model.startsWith("MR2-")) return "EE Modular";
  if (model.startsWith("SR")) return "EE Standard";
  if (model.startsWith("OPzV")) return "OPzV";
  if (model.startsWith("TS-LFP")) return "LiFePO4";
  return null;
}

function cellVoltage(chemistry: string): number {
  return chemistry === "LiFePO4" ? 3.2 : 2.0;
}

// --- Types ---

export interface BatteryRecord {
  model: string;
  range: string | null;
  ah: number;
  volts: number;
  kg: number | null;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  designLife: number | null;
  chemistry: string;
  cellCount: number;
}

export interface DischargeEntry {
  model: string;
  endVoltageVpc: number;
  durationMinutes: number;
  amps: number;
}

// --- Parsing ---

function parseSheet(
  wb: XLSX.WorkBook,
  sheetName: string,
  batteries: Map<string, BatteryRecord>,
  dischargeEntries: DischargeEntry[],
  warnings: string[],
): void {
  const ws = wb.Sheets[sheetName];
  if (!ws) {
    warnings.push(`Sheet "${sheetName}" not found`);
    return;
  }

  const data: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1 });
  if (data.length < 2) {
    warnings.push(`Sheet "${sheetName}" has no data rows`);
    return;
  }

  const headers = data[0].map((h) =>
    typeof h === "string" ? h.trim() : h,
  );
  const hasRange = SHEETS_WITH_RANGE.has(sheetName);
  const endVoltageVpc = SHEET_VOLTAGE_MAP[sheetName];
  const isLiFePO4 = sheetName.includes("LiFePo4");

  // Determine discharge column start index and duration values
  const dischargeStartCol = hasRange ? 9 : 8;
  const durations: number[] = [];
  for (let c = dischargeStartCol; c < headers.length; c++) {
    const val = headers[c];
    if (typeof val === "number" && val > 0) {
      durations.push(val);
    }
  }

  for (let rowIdx = 1; rowIdx < data.length; rowIdx++) {
    const row = data[rowIdx];
    if (!row || !row[0] || String(row[0]).trim() === "") continue;

    const model = String(row[0]).trim();
    const colOffset = hasRange ? 0 : -1;

    const rawRange = hasRange ? row[1] : null;
    const rawAh = row[2 + colOffset];
    const rawVolts = row[3 + colOffset];
    const rawKg = row[4 + colOffset];
    const rawL = row[5 + colOffset];
    const rawW = row[6 + colOffset];
    const rawH = row[7 + colOffset];
    const rawDesign = row[8 + colOffset];

    // Parse numeric values
    const ah = typeof rawAh === "number" ? rawAh : null;
    const volts = typeof rawVolts === "number" ? rawVolts : null;
    const kg = typeof rawKg === "number" ? rawKg : null;
    const lengthMm = typeof rawL === "number" ? Math.round(rawL) : null;
    const widthMm = typeof rawW === "number" ? Math.round(rawW) : null;
    const heightMm = typeof rawH === "number" ? Math.round(rawH) : null;
    const designLife = typeof rawDesign === "number" ? rawDesign : null;
    const range = typeof rawRange === "string" ? rawRange.trim() : null;

    // Register battery if not already known
    if (!batteries.has(model)) {
      if (ah === null || lengthMm === null || widthMm === null || heightMm === null) {
        // Stub row — only model name, no data. Will be filled by another sheet.
        if (ah !== null) {
          warnings.push(
            `${sheetName} row ${rowIdx + 1}: ${model} missing dimensions, skipping battery registration`,
          );
        }
      } else {
        let finalVolts = volts;
        if (finalVolts === null) {
          finalVolts = inferVoltageFromModel(model);
          if (finalVolts !== null) {
            warnings.push(
              `${model}: voltage inferred as ${finalVolts}V from model name`,
            );
          } else {
            warnings.push(
              `${model}: NULL voltage, cannot infer — skipping`,
            );
            continue;
          }
        }

        const chemistry = isLiFePO4 ? "LiFePO4" : "VRLA";
        const cellV = cellVoltage(chemistry);
        const cellCount = Math.round(finalVolts / cellV);

        batteries.set(model, {
          model,
          range: range || inferRangeFromModel(model),
          ah,
          volts: finalVolts,
          kg,
          lengthMm,
          widthMm,
          heightMm,
          designLife,
          chemistry,
          cellCount,
        });
      }
    } else {
      // Cross-reference: fill in missing range from this sheet
      const existing = batteries.get(model)!;
      if (!existing.range && range) {
        existing.range = range;
      }
    }

    // Parse discharge rates
    for (let di = 0; di < durations.length; di++) {
      const col = dischargeStartCol + di;
      const amps = row[col];
      if (typeof amps === "number" && amps > 0) {
        dischargeEntries.push({
          model,
          endVoltageVpc: endVoltageVpc,
          durationMinutes: durations[di],
          amps,
        });
      }
    }
  }
}

/** Sheets in parse order: the two with a product-range column first, so range data is populated. */
export const ORDERED_SHEETS = [
  "1.85 Volts per 2V cell",
  "1.80 Volts per 2V cell",
  "1.75 Volts per 2V cell",
  "1.67 Volts per 2V cell",
  "LiFePo4 Data",
] as const;

/** What one workbook yields: its sheet names, every battery, every discharge point, the parse warnings. */
export interface ParsedBatteryWorkbook {
  sheetNames: string[];
  batteries: Map<string, BatteryRecord>;
  dischargeEntries: DischargeEntry[];
  warnings: string[];
}

/**
 * Parses EverExceed workbook bytes. Takes bytes, not a path: the ESM build of
 * SheetJS 0.20 (xlsx.mjs, what tsx loads) has no file-system access unless
 * set_fs() is called, so XLSX.readFile would throw "Cannot access file".
 */
export function parseBatteryWorkbook(data: Uint8Array): ParsedBatteryWorkbook {
  const wb = XLSX.read(data);
  const batteries = new Map<string, BatteryRecord>();
  const dischargeEntries: DischargeEntry[] = [];
  const warnings: string[] = [];
  for (const sheetName of ORDERED_SHEETS) {
    parseSheet(wb, sheetName, batteries, dischargeEntries, warnings);
  }
  return { sheetNames: wb.SheetNames, batteries, dischargeEntries, warnings };
}

// --- SQL Generation ---

function escapeSql(val: string): string {
  return val.replace(/'/g, "''");
}

function sqlValue(val: string | number | null): string {
  if (val === null) return "NULL";
  if (typeof val === "number") return String(val);
  return `'${escapeSql(val)}'`;
}

/** One model's rates, deduplicated by (endVoltageVpc, durationMinutes) keeping the first occurrence. */
function uniqueRates(rates: DischargeEntry[]): DischargeRateWrite[] {
  const kept: DischargeRateWrite[] = [];
  const seen = new Set<string>();
  for (const r of rates) {
    const key = `${r.endVoltageVpc}:${r.durationMinutes}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ end_voltage_vpc: r.endVoltageVpc, duration_minutes: r.durationMinutes, amps: r.amps });
  }
  return kept;
}

export function generateSql(
  batteries: Map<string, BatteryRecord>,
  dischargeEntries: DischargeEntry[],
  /** Out-parameter: one `"{model}: DR-SYN-001: …"` line per model whose rows were left out (#833). */
  rejected: string[] = [],
): string[] {
  const statements: string[] = [];

  // Manufacturer
  statements.push(
    `INSERT INTO manufacturers (name, country, website_url) VALUES (${sqlValue(MANUFACTURER.name)}, ${sqlValue(MANUFACTURER.country)}, ${sqlValue(MANUFACTURER.websiteUrl)});`,
  );

  // Batteries — sort by model name for deterministic output
  const sortedModels = Array.from(batteries.keys()).sort();
  const modelToId = new Map<string, number>();

  for (let i = 0; i < sortedModels.length; i++) {
    const model = sortedModels[i];
    const b = batteries.get(model)!;
    const batteryId = i + 1;
    modelToId.set(model, batteryId);

    statements.push(
      `INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years) VALUES (${batteryId}, 1, ${sqlValue(b.model)}, ${sqlValue(b.range)}, ${sqlValue(b.chemistry)}, ${b.volts}, ${b.cellCount}, ${b.ah}, ${sqlValue(b.kg !== null ? b.kg : null)}, ${b.lengthMm}, ${b.widthMm}, ${b.heightMm}, ${sqlValue(b.designLife)});`,
    );
  }

  // Discharge rates — group by battery for readability
  const ratesByModel = new Map<string, DischargeEntry[]>();
  for (const entry of dischargeEntries) {
    if (!ratesByModel.has(entry.model)) {
      ratesByModel.set(entry.model, []);
    }
    ratesByModel.get(entry.model)!.push(entry);
  }

  for (const model of sortedModels) {
    const batteryId = modelToId.get(model);
    if (!batteryId) continue;

    const kept = uniqueRates(ratesByModel.get(model) || []);
    const rejection = syntheticSeriesRejection(kept);
    if (rejection) {
      rejected.push(`${model}: ${rejection}`);
      continue;
    }
    // EBATT-994: refuse a series whose rows imply >1.2x the battery's rated capacity (the
    // EBATT-408 watts-as-amps defect). The `b` binding above is scoped to the battery loop.
    const battery = batteries.get(model);
    const quality = battery
      ? catalogueRateQualityRejection(
          { model_name: model, chemistry: battery.chemistry, nominal_capacity_ah: battery.ah },
          kept,
        )
      : null;
    if (quality) {
      rejected.push(quality);
      continue;
    }
    for (const r of kept) {
      statements.push(
        `INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (${batteryId}, ${r.end_voltage_vpc}, ${r.duration_minutes}, ${r.amps});`,
      );
    }
  }

  return statements;
}

// --- Main ---

function main(): void {
  console.log("Reading xlsx:", XLSX_PATH);

  if (!existsSync(XLSX_PATH)) {
    console.error("ERROR: xlsx file not found at", XLSX_PATH);
    process.exit(1);
  }

  const { sheetNames, batteries, dischargeEntries, warnings } = parseBatteryWorkbook(
    readFileSync(XLSX_PATH),
  );
  console.log("Sheets:", sheetNames.join(", "));

  // Report
  console.log(`\nParsed: ${batteries.size} unique batteries, ${dischargeEntries.length} discharge entries`);

  if (warnings.length > 0) {
    console.log(`\nWarnings (${warnings.length}):`);
    for (const w of warnings) {
      console.log(`  - ${w}`);
    }
  }

  // Check for batteries that were referenced in discharge data but never registered
  const unregistered = new Set<string>();
  for (const entry of dischargeEntries) {
    if (!batteries.has(entry.model)) {
      unregistered.add(entry.model);
    }
  }
  if (unregistered.size > 0) {
    console.log(`\nUnregistered models with discharge data (skipping): ${Array.from(unregistered).join(", ")}`);
  }

  // Filter discharge entries to only registered batteries
  const filteredDischarge = dischargeEntries.filter((e) =>
    batteries.has(e.model),
  );

  // Generate SQL
  const rejected: string[] = [];
  const statements = generateSql(batteries, filteredDischarge, rejected);
  console.log(`\nGenerated ${statements.length} SQL statements`);

  // Write output
  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  // Always write the combined file
  writeFileSync(OUTPUT_FILE, statements.join("\n") + "\n");
  console.log(`Combined file: ${OUTPUT_FILE}`);

  // Also split into batch files for D1 execute
  if (statements.length > BATCH_SIZE) {
    const batchCount = Math.ceil(statements.length / BATCH_SIZE);
    console.log(`Also splitting into ${batchCount} batch files (${BATCH_SIZE} statements each)`);

    for (let b = 0; b < batchCount; b++) {
      const start = b * BATCH_SIZE;
      const end = Math.min(start + BATCH_SIZE, statements.length);
      const batchFile = resolve(OUTPUT_DIR, `battery-seed-${String(b + 1).padStart(3, "0")}.sql`);
      writeFileSync(batchFile, statements.slice(start, end).join("\n") + "\n");
      console.log(`  Batch ${b + 1}: ${batchFile} (${end - start} statements)`);
    }
  }

  // Summary
  const chemCounts: Record<string, number> = {};
  const voltCounts: Record<string, number> = {};
  for (const [, b] of batteries) {
    chemCounts[b.chemistry] = (chemCounts[b.chemistry] || 0) + 1;
    voltCounts[String(b.volts)] = (voltCounts[String(b.volts)] || 0) + 1;
  }

  console.log("\n--- Summary ---");
  console.log("Batteries:", batteries.size);
  console.log("Discharge rates:", filteredDischarge.length);
  console.log("Chemistry:", JSON.stringify(chemCounts));
  console.log("Voltages:", JSON.stringify(voltCounts));
  console.log("Manufacturer:", MANUFACTURER.name);

  if (rejected.length > 0) {
    console.error(
      `\nRejected discharge series (${rejected.length}); no discharge_rates rows were generated for these models:`,
    );
    for (const entry of rejected) {
      console.error(`  - ${entry}`);
    }
    process.exitCode = 1;
  }
}

// Guarded so the unit test can import the parser without reading a workbook or writing SQL.
if (process.argv[1] && __filename === resolve(process.argv[1])) {
  main();
}
