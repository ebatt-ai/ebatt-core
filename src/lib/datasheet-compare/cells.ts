/**
 * EBATT-718 Sprint 1 (mt-dv MT_DV_S11, DV-9), SPEC §2.4 and §4.2: the cell-by-cell comparison of a
 * stored battery's discharge table with the machine-read discharge rates. Pure: it reads its
 * arguments and writes nothing. A cell only the reading lists is reported, never dropped.
 */
import type { ExtractedDischargeRateInput } from "@/lib/import-export/extraction-schemas";
import { judge } from "./fields";
import { KEY_VOLTAGE_DECIMALS, type CellComparison, type StoredDischargeRate } from "./types";

/** Discharge cells match on the end voltage rounded to millivolts and the duration in minutes. */
export function cellKey(endVoltageVpc: number, durationMinutes: number): string {
  return `${endVoltageVpc.toFixed(KEY_VOLTAGE_DECIMALS)}|${durationMinutes}`;
}

/** Stored cells in stored order, then cells only the reading lists, in its order. */
export function compareCells(
  stored: readonly StoredDischargeRate[],
  read: readonly ExtractedDischargeRateInput[],
): { cells: CellComparison[]; warnings: string[] } {
  const warnings: string[] = [];
  const byKey = new Map<string, ExtractedDischargeRateInput>();
  for (const rate of read) {
    const key = cellKey(rate.end_voltage_vpc, rate.duration_minutes);
    if (!byKey.has(key)) byKey.set(key, rate);
    else
      warnings.push(
        `The machine reading lists ${rate.end_voltage_vpc} V per cell for ${rate.duration_minutes} min more than once; its first value is compared`,
      );
  }
  const cells: CellComparison[] = stored.map((rate): CellComparison => {
    const key = cellKey(rate.endVoltageVpc, rate.durationMinutes);
    const match = byKey.get(key);
    byKey.delete(key);
    return {
      endVoltageVpc: rate.endVoltageVpc,
      durationMinutes: rate.durationMinutes,
      storedAmps: rate.amps,
      extractedAmps: match?.amps ?? null,
      page: match?.source_page ?? null,
      verdict: match === undefined ? "missing" : judge("relative", rate.amps, match.amps),
    };
  });
  for (const rate of byKey.values()) {
    cells.push({
      endVoltageVpc: rate.end_voltage_vpc,
      durationMinutes: rate.duration_minutes,
      storedAmps: null,
      extractedAmps: rate.amps,
      verdict: "extracted_only",
      page: rate.source_page ?? null,
    });
  }
  return { cells, warnings };
}
