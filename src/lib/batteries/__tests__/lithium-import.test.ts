/**
 * EBATT-940 Sprint 3 (SPEC §5 Sprint 3 cases 1–7): the CSV parser, product grouping, catalogue
 * resolution, read query and SQL renderer, driven by the fictional `RA940` fixture. Pure: nothing
 * here touches D1 or wrangler, and no real datasheet name appears.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LITHIUM_MODULE_COLUMNS, type LithiumModuleFill } from "@/lib/batteries/lithium-module-schemas";
import {
  parseLithiumCsv,
  productKey,
  renderLithiumImportSql,
  resolveLithiumWrites,
  selectBatteryIdsSql,
} from "../../../../scripts/lib/lithium-import";

const FIXTURE = readFileSync(
  join(process.cwd(), "src/lib/batteries/__tests__/fixtures/lithium-module-fictional.csv"),
  "utf8",
);

const FILL: LithiumModuleFill = {
  cells_in_series: 16,
  module_low_voltage_disconnect_v: 43.2,
  charge_voltage_v: 58.4,
  bms_discharge_cutoff_a: 100,
  short_time_peak_w: 4800,
  short_time_peak_w_seconds: 10,
  short_time_peak_a: 230,
  short_time_peak_a_seconds: 10,
  charge_current_limit_a: 80,
  charge_temp_min_c: 0,
  charge_temp_max_c: 45,
  discharge_temp_min_c: -10,
  discharge_temp_max_c: 55,
  cycle_life_cycles: 6000,
  cycle_life_rate_c: 0.5,
  cycle_life_temp_c: 25,
  cycle_life_depth_pct: 80,
  cycle_life_end_soh_pct: 80,
  calendar_life_years: 10,
};

const EXPECTED_COLUMNS = [
  "cells_in_series",
  "module_low_voltage_disconnect_v",
  "charge_voltage_v",
  "bms_discharge_cutoff_a",
  "short_time_peak_w",
  "short_time_peak_w_seconds",
  "short_time_peak_a",
  "short_time_peak_a_seconds",
  "charge_current_limit_a",
  "charge_temp_min_c",
  "charge_temp_max_c",
  "discharge_temp_min_c",
  "discharge_temp_max_c",
  "cycle_life_cycles",
  "cycle_life_rate_c",
  "cycle_life_temp_c",
  "cycle_life_depth_pct",
  "cycle_life_end_soh_pct",
  "calendar_life_years",
] as const;

const KEY = productKey("RA940 Labs", "RA940-LFP-230");

function fixtureProduct() {
  return parseLithiumCsv(FIXTURE)[0];
}

function writesFor(chemistry = "LiFePO4", id = 9403001) {
  const product = fixtureProduct();
  return resolveLithiumWrites([product], new Map([[KEY, { id, chemistry }]]));
}

describe("lithium module CSV import (EBATT-940 Sprint 3)", () => {
  it("parses the fixture to one product with the printed fill and both kept table rows", () => {
    const products = parseLithiumCsv(FIXTURE);
    expect(products).toHaveLength(1);
    const [product] = products;
    expect(product.manufacturer).toBe("RA940 Labs");
    expect(product.modelName).toBe("RA940-LFP-230");
    expect(product.fill).toEqual(FILL);
    expect(product.tables).toEqual([
      { kind: "CP", end_voltage_v: 46, duration_minutes: 120, value: 2400, temperature_c: 25, life_basis: "BOL" },
      { kind: "CC", end_voltage_v: 44, duration_minutes: 120, value: 120, temperature_c: 10, life_basis: "EOL" },
    ]);
    expect(product.tables.some((row) => row.kind === "CP" && row.duration_minutes === 60)).toBe(false);
  });

  it("refuses a missing header, an unknown record type, and a row that sets the other record's columns", () => {
    const noHeader = FIXTURE.replace("cells_in_series,", "");
    expect(() => parseLithiumCsv(noHeader)).toThrow(/missing CSV header\(s\): cells_in_series/);
    expect(() => parseLithiumCsv(FIXTURE.replace("module,RA940", "battery,RA940"))).toThrow(/record_type must be module or table/);
    const moduleWithKind = FIXTURE.replace("RA940-LFP-230,,,,,,,16", "RA940-LFP-230,CC,,,,,,16");
    expect(() => parseLithiumCsv(moduleWithKind)).toThrow(/module row sets table column\(s\): kind/);
    const tableWithFill = FIXTURE.replace(
      "table,RA940 Labs,RA940-LFP-230,CP,46,120,2400,25,BOL",
      "table,RA940 Labs,RA940-LFP-230,CP,46,120,2400,25,BOL,16",
    );
    expect(() => parseLithiumCsv(tableWithFill)).toThrow(/table row sets fill column\(s\): cells_in_series/);
  });

  it("refuses two module rows for one product and a product with only table rows", () => {
    const duplicateModule = `${FIXTURE}\nmodule,RA940 Labs,RA940-LFP-230,,,,,,,16,43.2,58.4,100,4800,10,230,10,80,0,45,-10,55,6000,0.5,25,80,80,10`;
    expect(() => parseLithiumCsv(duplicateModule)).toThrow(/second module row/);
    const header = FIXTURE.split("\n")[0];
    const tablesOnly = `${header}\ntable,RA940 Labs,RA940-OTHER,CP,46,120,2400,25,BOL`;
    expect(() => parseLithiumCsv(tablesOnly)).toThrow(/RA940 Labs \/ RA940-OTHER: no module row/);
  });

  it("resolves the fixture product to its battery id and refuses an unknown or non-LiFePO4 battery", () => {
    const writes = writesFor();
    expect(writes).toHaveLength(1);
    expect(writes[0].batteryId).toBe(9403001);
    expect(() => resolveLithiumWrites([fixtureProduct()], new Map())).toThrow(
      /RA940 Labs \/ RA940-LFP-230: no matching battery in the catalogue/,
    );
    expect(() => writesFor("VRLA", 2)).toThrow(/RA940 Labs \/ RA940-LFP-230: chemistry is VRLA, expected LiFePO4/);
  });

  it("quotes and escapes the product names in the read query and lists each product once", () => {
    const product = fixtureProduct();
    const sql = selectBatteryIdsSql([product, product]);
    expect(sql).toContain("m.name = 'RA940 Labs'");
    expect(sql).toContain("b.model_name = 'RA940-LFP-230'");
    expect(sql.split("m.name = ")).toHaveLength(2);
    const quoted = selectBatteryIdsSql([{ ...product, manufacturer: "O'Brien Labs", modelName: "O'Brien-230" }]);
    expect(quoted).toContain("m.name = 'O''Brien Labs'");
    expect(quoted).toContain("b.model_name = 'O''Brien-230'");
    expect(selectBatteryIdsSql([])).toContain("WHERE 0 ");
  });

  it("renders the writer's statements deterministically in order, naming no product", () => {
    const first = renderLithiumImportSql(writesFor());
    expect(renderLithiumImportSql(writesFor())).toBe(first);
    const expectedUpdate = `UPDATE batteries SET ${EXPECTED_COLUMNS.map((column) => `${column} = ${String(FILL[column])}`).join(", ")}, updated_at = unixepoch() WHERE id = 9403001;`;
    const statements = first.split("\n").filter((line) => line.endsWith(";"));
    expect(EXPECTED_COLUMNS).toEqual(LITHIUM_MODULE_COLUMNS);
    expect(statements[0]).toBe(expectedUpdate);
    expect(statements[1]).toBe("DELETE FROM battery_module_tables WHERE battery_id = 9403001;");
    expect(statements[2]).toContain("INSERT INTO battery_module_tables");
    expect(statements).toHaveLength(4);
    expect(first).not.toContain("RA940");
  });

  it("refuses an inverted window, a lone short-time pair, a partial life group and a duplicate table key", () => {
    expect(() => parseLithiumCsv(FIXTURE.replace(",80,0,45,-10,55,", ",80,50,45,-10,55,"))).toThrow(
      /RA940 Labs \/ RA940-LFP-230: charge_temp_min_c must not exceed charge_temp_max_c/,
    );
    expect(() => parseLithiumCsv(FIXTURE.replace(",4800,10,230,10,", ",4800,,230,10,"))).toThrow(
      /RA940 Labs \/ RA940-LFP-230: short_time_peak_w and short_time_peak_w_seconds must be set together/,
    );
    expect(() => parseLithiumCsv(FIXTURE.replace(",6000,0.5,25,80,80,10", ",6000,0.5,25,80,,10"))).toThrow(
      /RA940 Labs \/ RA940-LFP-230: a cycle-life claim needs cycles, rate, temperature, depth and end state of health together/,
    );
    const duplicate = `${FIXTURE}\ntable,RA940 Labs,RA940-LFP-230,CP,46,120,2400,25,BOL`;
    expect(() => parseLithiumCsv(duplicate)).toThrow(
      /RA940 Labs \/ RA940-LFP-230: duplicate module table row/,
    );
  });

  it("names the product and the field for a table row whose kind or life basis is not a known value", () => {
    expect(() => parseLithiumCsv(FIXTURE.replace(",CP,46,", ",XX,46,"))).toThrow(
      /RA940 Labs \/ RA940-LFP-230: kind Invalid option: expected one of "CC"\|"CP"\|"energy"/,
    );
    expect(() => parseLithiumCsv(FIXTURE.replace(",25,BOL", ",25,XYZ"))).toThrow(
      /RA940 Labs \/ RA940-LFP-230: life_basis Invalid option: expected one of "BOL"\|"EOL"/,
    );
  });
});
