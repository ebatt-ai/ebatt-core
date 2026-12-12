import "server-only";

import type { BatteryModuleTableRow } from "@/lib/batteries/lithium-module-schemas";

/** OD-U1: the only table temperature the method uses. */
export const UPS_TABLE_TEMPERATURE_C = 25;

export type UpsLookupFailure =
  | "no-cp-table"
  | "no-bol-table"
  | "no-25c-table"
  | "duration-below-table"
  | "duration-above-table"
  | "end-voltage-above-table"
  | "na-cell";

export type UpsLookupResult =
  | { ok: true; entry: BatteryModuleTableRow }
  | { ok: false; failure: UpsLookupFailure; message: string };

/** "120" minutes -> "2 h"; "90" -> "90 min". Used verbatim in refusal messages. */
export function formatUpsDuration(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

export function selectUpsConstantPowerEntry(
  rows: readonly BatteryModuleTableRow[],
  durationMinutes: number,
  endVoltageV: number,
): UpsLookupResult {
  const cp = rows.filter((row) => row.kind === "CP");
  if (cp.length === 0) {
    return { ok: false, failure: "no-cp-table", message: "no CP table is stored for this product" };
  }
  const bol = cp.filter((row) => row.life_basis === "BOL");
  if (bol.length === 0) {
    return { ok: false, failure: "no-bol-table", message: "no beginning-of-life CP table is stored for this product" };
  }
  const table = bol.filter((row) => row.temperature_c === UPS_TABLE_TEMPERATURE_C);
  if (table.length === 0) {
    return { ok: false, failure: "no-25c-table", message: "no 25 °C CP table is stored for this product" };
  }

  const durations = [...new Set(table.map((row) => row.duration_minutes))].sort((a, b) => a - b);
  const shortest = durations[0];
  const longest = durations[durations.length - 1];
  if (durationMinutes < shortest) {
    return { ok: false, failure: "duration-below-table", message: `no rating below ${formatUpsDuration(shortest)}` };
  }
  if (durationMinutes > longest) {
    return { ok: false, failure: "duration-above-table", message: `no rating above ${formatUpsDuration(longest)}` };
  }
  const duration = durations.find((value) => value >= durationMinutes);
  if (duration === undefined) {
    return { ok: false, failure: "duration-above-table", message: `no rating above ${formatUpsDuration(longest)}` };
  }

  // The printed voltage grid is the union across the whole 25 °C BOL CP table: an "N/A"
  // cell at one duration must still be visible as a column, or the method would silently
  // skip from 46 V to 48 V instead of refusing the unprinted cell.
  const voltages = [...new Set(table.map((row) => row.end_voltage_v))].sort((a, b) => a - b);
  const highest = voltages[voltages.length - 1];
  if (endVoltageV > highest) {
    return { ok: false, failure: "end-voltage-above-table", message: `no CP rating at an end voltage at or above ${highest} V` };
  }
  // Lowest printed end voltage >= the request is conservative: a cell printed "to 46 V" is the
  // power delivered until the module reaches 46 V, so a UPS cutting off at 47 V cannot use the
  // 47 -> 46 V stretch and the 46 V value would overstate the module. A request below the lowest
  // column uses the lowest column (the table assumes the module stops earlier than the load
  // allows). The resolved cell must still be printed; an N/A cell refuses below and is never crossed.
  const endVoltage = voltages.find((value) => value >= endVoltageV) ?? highest;

  const entry = table.find(
    (row) => row.duration_minutes === duration && row.end_voltage_v === endVoltage,
  );
  if (entry === undefined) {
    return {
      ok: false,
      failure: "na-cell",
      message: `no CP rating at ${formatUpsDuration(duration)} to ${endVoltage} V (the datasheet prints N/A)`,
    };
  }
  return { ok: true, entry };
}
