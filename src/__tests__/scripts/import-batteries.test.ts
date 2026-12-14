import * as XLSX from "xlsx";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  generateSql,
  parseBatteryWorkbook,
  type BatteryRecord,
  type DischargeEntry,
} from "../../../scripts/import-batteries";

const RANGE_HEADER = ["Model", "Range", "Ah", "Volts", "Kg", "L", "W", "H", "Design life", 60, 480];
const LFP_HEADER = ["Model", "Ah", "Volts", "Kg", "L", "W", "H", "Design life", 60, 480];

/** xlsx bytes for the given sheets, written with the xlsx API itself. */
function workbookBytes(sheets: Record<string, unknown[][]>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Uint8Array;
}

const BYTES = workbookBytes({
  "1.85 Volts per 2V cell": [
    RANGE_HEADER,
    ["T12V100", "EE T Range", 100, 12, 30.5, 330.4, 171.2, 220, 12, 85, 12.5],
    ["MR2-200", "EE Modular", 200, null, 14, 173, 111, 330, 15, 180, 0],
  ],
  "1.80 Volts per 2V cell": [RANGE_HEADER, ["T12V100", null, null, null, null, null, null, null, null, 88, 13]],
  "LiFePo4 Data": [LFP_HEADER, ["TS-LFP100", 100, 3.2, 11, 330, 172, 215, 10, 95, 12]],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("import-batteries parser on SheetJS 0.20.3 (EBATT-747)", () => {
  it("should read the sheet names and register each battery once", () => {
    const { sheetNames, batteries } = parseBatteryWorkbook(BYTES);

    expect(sheetNames).toEqual(["1.85 Volts per 2V cell", "1.80 Volts per 2V cell", "LiFePo4 Data"]);
    expect([...batteries.keys()].sort()).toEqual(["MR2-200", "T12V100", "TS-LFP100"]);

    expect(batteries.get("T12V100")).toEqual({
      model: "T12V100",
      range: "EE T Range",
      ah: 100,
      volts: 12,
      kg: 30.5,
      lengthMm: 330,
      widthMm: 171,
      heightMm: 220,
      designLife: 12,
      chemistry: "VRLA",
      cellCount: 6,
    });

    expect(batteries.get("MR2-200")?.volts).toBe(2);
    expect(batteries.get("MR2-200")?.cellCount).toBe(1);

    expect(batteries.get("TS-LFP100")?.range).toBe("LiFePO4");
    expect(batteries.get("TS-LFP100")?.chemistry).toBe("LiFePO4");
    expect(batteries.get("TS-LFP100")?.volts).toBe(3.2);
    expect(batteries.get("TS-LFP100")?.cellCount).toBe(1);
  });

  it("should collect discharge points per sheet and skip zero currents", () => {
    const { dischargeEntries } = parseBatteryWorkbook(BYTES);

    expect(dischargeEntries).toEqual([
      { model: "T12V100", endVoltageVpc: 1.85, durationMinutes: 60, amps: 85 },
      { model: "T12V100", endVoltageVpc: 1.85, durationMinutes: 480, amps: 12.5 },
      { model: "MR2-200", endVoltageVpc: 1.85, durationMinutes: 60, amps: 180 },
      { model: "T12V100", endVoltageVpc: 1.8, durationMinutes: 60, amps: 88 },
      { model: "T12V100", endVoltageVpc: 1.8, durationMinutes: 480, amps: 13 },
      { model: "TS-LFP100", endVoltageVpc: 0, durationMinutes: 60, amps: 95 },
      { model: "TS-LFP100", endVoltageVpc: 0, durationMinutes: 480, amps: 12 },
    ]);
  });

  it("should warn on an inferred voltage and on each missing sheet", () => {
    const { warnings } = parseBatteryWorkbook(BYTES);

    expect(warnings).toEqual([
      "MR2-200: voltage inferred as 2V from model name",
      'Sheet "1.75 Volts per 2V cell" not found',
      'Sheet "1.67 Volts per 2V cell" not found',
    ]);
  });

  it("should generate the manufacturer, battery and discharge statements", () => {
    const { batteries, dischargeEntries } = parseBatteryWorkbook(BYTES);

    const statements = generateSql(batteries, dischargeEntries);

    expect(statements).toHaveLength(11);
    expect(statements[0].startsWith("INSERT INTO manufacturers")).toBe(true);
    expect(statements[2].endsWith(
      "VALUES (2, 1, 'T12V100', 'EE T Range', 'VRLA', 12, 6, 100, 30.5, 330, 171, 220, 12);",
    )).toBe(true);
    expect(statements[statements.length - 1]).toBe(
      "INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (3, 0, 480, 12);",
    );
  });

  it("should not run the CLI when the module is imported", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(
      (code?: string | number | null): never => {
        throw new Error(`process.exit(${code})`);
      },
    );

    vi.resetModules();
    await import("../../../scripts/import-batteries");

    expect(logSpy.mock.calls.map((call) => call[0])).not.toContain("Reading xlsx:");
    expect(exitSpy).not.toHaveBeenCalled();
  });
});

describe("import-batteries DR-SYN-001 (EBATT-764, #833)", () => {
  const RECORD: BatteryRecord = {
    model: "",
    range: "EE Modular",
    ah: 100,
    volts: 2,
    kg: 8.5,
    lengthMm: 171,
    widthMm: 111,
    heightMm: 330,
    designLife: 20,
    chemistry: "VRLA",
    cellCount: 1,
  };
  // DERIVED delivers 100 Ah at every duration (C/t); MEASURED delivers 85, 94, 104, 112 Ah.
  const DERIVED: Array<[number, number]> = [[60, 100], [120, 50], [240, 25], [480, 12.5]];
  const MEASURED: Array<[number, number]> = [[60, 85], [120, 47], [240, 26], [480, 14]];

  function entries(model: string, points: Array<[number, number]>): DischargeEntry[] {
    return points.map(([durationMinutes, amps]) => ({ model, endVoltageVpc: 1.8, durationMinutes, amps }));
  }

  it("should leave out a derived model's discharge rows, keep its battery row and report it", () => {
    const batteries = new Map<string, BatteryRecord>([
      ["DER-2V100", { ...RECORD, model: "DER-2V100" }],
      ["MEA-2V100", { ...RECORD, model: "MEA-2V100" }],
    ]);
    const rejected: string[] = [];

    const statements = generateSql(
      batteries,
      [...entries("DER-2V100", DERIVED), ...entries("MEA-2V100", MEASURED)],
      rejected,
    );

    // Models sort to ids 1 (DER-2V100) and 2 (MEA-2V100).
    expect(statements.some((s) => s.startsWith("INSERT INTO batteries") && s.includes("'DER-2V100'"))).toBe(true);
    const rateRows = (id: number): string[] =>
      statements.filter((s) => s.startsWith(`INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (${id},`));
    expect(rateRows(1)).toHaveLength(0);
    expect(rateRows(2)).toHaveLength(4);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].startsWith("DER-2V100: ")).toBe(true);
    expect(rejected[0]).toContain("DR-SYN-001");
  });
});

describe("import-batteries catalogue rate quality (EBATT-994)", () => {
  const RECORD: BatteryRecord = {
    model: "",
    range: "EE Modular",
    ah: 100,
    volts: 2,
    kg: 8.5,
    lengthMm: 171,
    widthMm: 111,
    heightMm: 330,
    designLife: 20,
    chemistry: "VRLA",
    cellCount: 1,
  };

  function entries(model: string, points: Array<[number, number]>): DischargeEntry[] {
    return points.map(([durationMinutes, amps]) => ({ model, endVoltageVpc: 1.8, durationMinutes, amps }));
  }

  it("should leave out a watts model's discharge rows, keep its battery row and report the cause", () => {
    const batteries = new Map<string, BatteryRecord>([["WATTS-2V100", { ...RECORD, model: "WATTS-2V100" }]]);
    const rejected: string[] = [];

    // 180 A at 60 min delivers 180 Ah from a 100 Ah battery (1.8x): the EBATT-408 defect.
    const statements = generateSql(batteries, entries("WATTS-2V100", [[60, 180]]), rejected);

    expect(statements.some((s) => s.startsWith("INSERT INTO batteries") && s.includes("'WATTS-2V100'"))).toBe(true);
    const rateRows = statements.filter((s) => s.startsWith("INSERT INTO discharge_rates"));
    expect(rateRows).toHaveLength(0);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toContain("WATTS-2V100");
    expect(rejected[0]).toContain("180.0 Ah");
    expect(rejected[0]).toContain("100 Ah");
    expect(rejected[0]).toContain("watts per cell");
  });

  it("should accept a datasheet-shaped 1.15x series", () => {
    const batteries = new Map<string, BatteryRecord>([["WATTS-2V100", { ...RECORD, model: "WATTS-2V100" }]]);
    const rejected: string[] = [];

    const statements = generateSql(batteries, entries("WATTS-2V100", [[600, 11.5]]), rejected);

    const rateRows = statements.filter((s) => s.startsWith("INSERT INTO discharge_rates"));
    expect(rateRows).toHaveLength(1);
    expect(rateRows[0]).toContain("VALUES (1, 1.8, 600, 11.5)");
    expect(rejected).toHaveLength(0);
  });

  it("should accept a NiCd series the predicate does not judge", () => {
    const batteries = new Map<string, BatteryRecord>([
      ["NICD-2V100", { ...RECORD, model: "NICD-2V100", chemistry: "NiCd" }],
    ]);
    const rejected: string[] = [];

    const statements = generateSql(batteries, entries("NICD-2V100", [[600, 20]]), rejected);

    const rateRows = statements.filter((s) => s.startsWith("INSERT INTO discharge_rates"));
    expect(rateRows).toHaveLength(1);
    expect(rejected).toHaveLength(0);
  });
});
