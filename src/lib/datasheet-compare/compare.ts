/**
 * EBATT-718 Sprint 2 (mt-dv MT_DV_S11, DV-9), SPEC §4.3: the assembly of the prepared comparison.
 * Pure assembly: it reads its arguments, orders and counts the results, and writes nothing. A
 * machine reading is an aid, never evidence.
 */
import type { ExtractedBatteryInput, ExtractedDatasheet, ExtractedDischargeRateInput } from "@/lib/import-export/extraction-schemas";
import { compareCells } from "./cells";
import { compareFields, normaliseText } from "./fields";
import { MACHINE_READ_LABEL, NO_DIFFERENCES_TEXT, type BatteryComparison, type CellComparison, type CellVerdict, type CompareVerdict, type ComparisonCounts, type FieldComparison, type StoredBattery } from "./types";

/** SPEC §2.4 / §4.3: differences before absences before agreement. Sort is stable inside a group. */
const FIELD_ORDER: readonly CompareVerdict[] = ["differs", "missing", "equal"];
const CELL_ORDER: readonly CellVerdict[] = ["differs", "extracted_only", "missing", "equal"];

export type PickOutcome =
  | { kind: "picked"; battery: ExtractedBatteryInput; rates: ExtractedDischargeRateInput[] }
  | { kind: "no_single_match"; models: string[] };

/** The reading's one model named `model` under the text rule (spec §2.1); otherwise its model list. */
export function pickExtractedModel(datasheet: ExtractedDatasheet, model: string): PickOutcome {
  const target = normaliseText(model);
  const matches = datasheet.batteries.filter((battery) => normaliseText(battery.model_name) === target);
  if (matches.length !== 1) return { kind: "no_single_match", models: [...new Set(datasheet.batteries.map((b) => b.model_name))] };
  return { kind: "picked", battery: matches[0], rates: datasheet.dischargeRates.filter((rate) => normaliseText(rate.model_name) === target) };
}

/** SPEC §2.4: the summary never claims verification. */
export function summarise(fields: ComparisonCounts, cells: ComparisonCounts): string {
  const differences = fields.differs + cells.differs + cells.extractedOnly;
  const unread = fields.missing + cells.missing;
  const head = differences === 0 ? NO_DIFFERENCES_TEXT : `${differences} ${differences === 1 ? "difference" : "differences"} found by the machine reading`;
  return unread === 0 ? head : `${head}; ${unread} ${unread === 1 ? "value" : "values"} it did not read`;
}

/** A counter over a list's verdicts; fields have no extracted-only verdict, so they never count one. */
function count(items: ReadonlyArray<{ verdict: string }>, verdict: string): number {
  return items.filter((item) => item.verdict === verdict).length;
}

/** Assembles, orders (spec §4.1 comments) and counts; `stored` and `datasheet` are not mutated. */
export function compareBatteryWithReading(
  stored: StoredBattery,
  datasheet: ExtractedDatasheet,
  picked: Extract<PickOutcome, { kind: "picked" }>,
  extraction: { id: number; status: string; filename: string; confidence: number | null; pageCount: number | null },
): BatteryComparison {
  const fields = compareFields(stored, picked.battery, datasheet.manufacturer.name);
  const { cells, warnings: cellWarnings } = compareCells(stored.dischargeRates, picked.rates);
  const orderedFields: FieldComparison[] = [...fields].sort((a, b) => FIELD_ORDER.indexOf(a.verdict) - FIELD_ORDER.indexOf(b.verdict));
  const orderedCells: CellComparison[] = [...cells].sort((a, b) => {
    const rank = CELL_ORDER.indexOf(a.verdict) - CELL_ORDER.indexOf(b.verdict);
    if (rank !== 0) return rank;
    return a.endVoltageVpc === b.endVoltageVpc ? a.durationMinutes - b.durationMinutes : a.endVoltageVpc - b.endVoltageVpc;
  });
  const fieldCounts: ComparisonCounts = { differs: count(fields, "differs"), missing: count(fields, "missing"), extractedOnly: 0, equal: count(fields, "equal") };
  const cellCounts: ComparisonCounts = { differs: count(cells, "differs"), missing: count(cells, "missing"), extractedOnly: count(cells, "extracted_only"), equal: count(cells, "equal") };
  return {
    batteryId: stored.id,
    batteryName: stored.name,
    extractionId: extraction.id,
    extraction: { status: extraction.status, filename: extraction.filename, confidence: extraction.confidence, pageCount: extraction.pageCount },
    extractedModel: picked.battery.model_name,
    label: MACHINE_READ_LABEL,
    summary: summarise(fieldCounts, cellCounts),
    fields: orderedFields,
    cells: orderedCells,
    counts: { fields: fieldCounts, cells: cellCounts },
    warnings: [...datasheet.warnings, ...cellWarnings],
  };
}
