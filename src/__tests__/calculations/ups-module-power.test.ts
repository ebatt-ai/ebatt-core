/**
 * EBATT-943 Sprint 2 — the UPS-1 CP-table selector (SPEC §5 S2 cases 1-10).
 *
 * The selector `import "server-only"`, which throws outside a react-server
 * condition. The mock MUST precede the subject imports.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  UPS_TABLE_TEMPERATURE_C,
  formatUpsDuration,
  selectUpsConstantPowerEntry,
  type UpsLookupResult,
} from "@/lib/calculations/server/ups/module-power";
import type { BatteryModuleTableRow } from "@/lib/batteries/lithium-module-schemas";

const row = (over: Partial<BatteryModuleTableRow> = {}): BatteryModuleTableRow => ({
  kind: "CP",
  end_voltage_v: 46,
  duration_minutes: 120,
  value: 2400,
  temperature_c: 25,
  life_basis: "BOL",
  ...over,
});

function expectSelected(result: UpsLookupResult): BatteryModuleTableRow {
  if (!result.ok) {
    throw new Error(`expected a selected row, got refusal ${result.failure}: ${result.message}`);
  }
  return result.entry;
}

function expectRefused(result: UpsLookupResult, failure: string, message: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.failure).toBe(failure);
  expect(result.message).toBe(message);
}

describe("formatUpsDuration", () => {
  it("prints whole hours as hours and everything else as minutes", () => {
    expect(formatUpsDuration(120)).toBe("2 h");
    expect(formatUpsDuration(240)).toBe("4 h");
    expect(formatUpsDuration(90)).toBe("90 min");
    expect(formatUpsDuration(30)).toBe("30 min");
  });
});

describe("selectUpsConstantPowerEntry", () => {
  it("uses the table temperature constant of 25 °C", () => {
    expect(UPS_TABLE_TEMPERATURE_C).toBe(25);
  });

  it("case 1: returns the exact printed (120 min, 46 V) row", () => {
    const table = [row(), row({ end_voltage_v: 48, value: 2500 })];
    const selected = expectSelected(selectUpsConstantPowerEntry(table, 120, 46));
    expect(selected).toEqual(row());
    expect(selected.value).toBe(2400);
  });

  it("case 2: a 180-minute request over {120, 240} selects the 240-minute row", () => {
    const table = [row(), row({ duration_minutes: 240, value: 1300 })];
    const selected = expectSelected(selectUpsConstantPowerEntry(table, 180, 46));
    expect(selected.duration_minutes).toBe(240);
    expect(selected.value).toBe(1300);
  });

  it("case 3: a 47 V request over {46, 48} selects the 48 V row (conservative)", () => {
    const table = [row(), row({ end_voltage_v: 48, value: 2500 })];
    const selected = expectSelected(selectUpsConstantPowerEntry(table, 120, 47));
    expect(selected.end_voltage_v).toBe(48);
    expect(selected.value).toBe(2500);
  });

  it("case 4: a 50 V request above every column refuses", () => {
    const table = [row(), row({ end_voltage_v: 48, value: 2500 })];
    expectRefused(
      selectUpsConstantPowerEntry(table, 120, 50),
      "end-voltage-above-table",
      "no CP rating at an end voltage at or above 48 V",
    );
  });

  it("case 5: a 30-minute request on a 120-minute-shortest table refuses", () => {
    expectRefused(
      selectUpsConstantPowerEntry([row()], 30, 46),
      "duration-below-table",
      "no rating below 2 h",
    );
  });

  it("case 6: a 300-minute request on a 240-minute-longest table refuses", () => {
    const table = [row(), row({ duration_minutes: 240, value: 1300 })];
    expectRefused(
      selectUpsConstantPowerEntry(table, 300, 46),
      "duration-above-table",
      "no rating above 4 h",
    );
  });

  it("case 7: refuses an absent (240, 46) cell instead of falling back to 48 V", () => {
    const table = [
      row(),
      row({ end_voltage_v: 48, value: 2500 }),
      row({ duration_minutes: 240, end_voltage_v: 48, value: 1300 }),
    ];
    expectRefused(
      selectUpsConstantPowerEntry(table, 180, 46),
      "na-cell",
      "no CP rating at 4 h to 46 V (the datasheet prints N/A)",
    );
  });

  it("case 8: a request below the lowest column uses the lowest column (conservative)", () => {
    const table = [row(), row({ end_voltage_v: 48, value: 2500 })];
    const selected = expectSelected(selectUpsConstantPowerEntry(table, 120, 44));
    expect(selected.end_voltage_v).toBe(46);
    expect(selected.value).toBe(2400);
  });

  it("case 9: ignores CC rows, EOL rows and CP rows at 20 °C", () => {
    expectRefused(
      selectUpsConstantPowerEntry([row({ kind: "CC" })], 120, 46),
      "no-cp-table",
      "no CP table is stored for this product",
    );
    expectRefused(
      selectUpsConstantPowerEntry([row({ life_basis: "EOL" })], 120, 46),
      "no-bol-table",
      "no beginning-of-life CP table is stored for this product",
    );
    expectRefused(
      selectUpsConstantPowerEntry([row({ temperature_c: 20 })], 120, 46),
      "no-25c-table",
      "no 25 °C CP table is stored for this product",
    );
  });

  it("ignores CC, EOL and 20 °C rows when building the grid and duration set", () => {
    const table = [
      row(),
      row({ kind: "CC", end_voltage_v: 60 }),
      row({ life_basis: "EOL", end_voltage_v: 60 }),
      row({ temperature_c: 20, end_voltage_v: 60, duration_minutes: 240 }),
    ];
    // 60 V is not a 25 °C BOL column, so it must not widen the grid: 60 refuses against 46.
    expectRefused(
      selectUpsConstantPowerEntry(table, 120, 60),
      "end-voltage-above-table",
      "no CP rating at an end voltage at or above 46 V",
    );
    // The 240-minute row is not 25 °C BOL, so it must not widen the duration set: 180 minutes
    // refuses above the 120-minute longest 25 °C BOL duration.
    expectRefused(
      selectUpsConstantPowerEntry(table, 180, 46),
      "duration-above-table",
      "no rating above 2 h",
    );
  });

  it("case 10: an empty table and each missing basis refuse with their own message", () => {
    expectRefused(
      selectUpsConstantPowerEntry([], 120, 46),
      "no-cp-table",
      "no CP table is stored for this product",
    );
    expectRefused(
      selectUpsConstantPowerEntry([row({ life_basis: "EOL" })], 120, 46),
      "no-bol-table",
      "no beginning-of-life CP table is stored for this product",
    );
    expectRefused(
      selectUpsConstantPowerEntry([row({ temperature_c: 20 })], 120, 46),
      "no-25c-table",
      "no 25 °C CP table is stored for this product",
    );
  });
});
