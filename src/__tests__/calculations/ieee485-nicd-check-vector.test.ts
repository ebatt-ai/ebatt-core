/**
 * EBATT-946 Sprint 4 — the owner IEEE 1115 check vector (RA-946e).
 *
 * The fixture is owner-supplied at the held deploy gate
 * (`src/__tests__/calculations/fixtures/ieee485-nicd-check-vector.json`) and is NEVER
 * fabricated by the pipeline. The shape suite below always runs, so a malformed
 * fixture is rejected with the field named. The engine assertion is skipped while
 * the fixture is absent (reported as skipped, never passed).
 *
 * The request mirrors the probe's in-process leg: the vector states current, but the
 * engine's `convertLoadToDCCurrent` reads `power`, so `power = currentA × systemVoltage / 1000`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a react-server
// condition. MUST precede every subject import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type { LoadStep } from "@/lib/calculations/shared/types";

/** SPEC §4.5's owner check-vector schema. */
interface NicadCheckVector {
  source: string;
  cellsInSeries: number;
  systemVoltage: number;
  temperatureC: number;
  designMargin: number;
  agingFactor: number;
  endOfDischargeVoltageVpc: number;
  anchorMinutes: number;
  ktFractions: Record<string, number>;
  measuredRange: { minMinutes: number; maxMinutes: number };
  loads: Array<{ currentA: number; startTime: number; endTime: number }>;
  expectedUncorrectedAh: number;
  tolerancePct: number;
}

const FIXTURE_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-nicd-check-vector.json",
);
const EXISTS = existsSync(FIXTURE_PATH);

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(`check vector: ${message}`);
}

/**
 * Validates the owner fixture's shape. Throws, naming the field, on a missing or
 * ill-typed value, and refuses a tolerance other than the 0.5 % ADR-081 records.
 */
function parseCheckVector(raw: unknown): NicadCheckVector {
  if (!isRecord(raw)) fail("expected a JSON object");

  const numericFields = [
    "cellsInSeries",
    "systemVoltage",
    "temperatureC",
    "designMargin",
    "agingFactor",
    "endOfDischargeVoltageVpc",
    "anchorMinutes",
    "expectedUncorrectedAh",
    "tolerancePct",
  ];
  for (const field of numericFields) {
    if (typeof raw[field] !== "number" || !Number.isFinite(raw[field])) {
      fail(`${field} is missing or not a finite number`);
    }
  }

  if (!Array.isArray(raw.loads) || raw.loads.length === 0) {
    fail("loads is missing or not a non-empty array");
  }
  for (const [index, load] of raw.loads.entries()) {
    if (
      !isRecord(load) ||
      ["currentA", "startTime", "endTime"].some((field) => typeof load[field] !== "number")
    ) {
      fail(`loads[${index}] is missing currentA/startTime/endTime`);
    }
  }

  if (!isRecord(raw.ktFractions) || Object.keys(raw.ktFractions).length === 0) {
    fail("ktFractions is missing, empty or not an object");
  }
  for (const [minutes, fraction] of Object.entries(raw.ktFractions)) {
    if (typeof fraction !== "number" || !Number.isFinite(fraction)) {
      fail(`ktFractions[${minutes}] is not a finite number`);
    }
  }

  if (
    !isRecord(raw.measuredRange) ||
    typeof raw.measuredRange.minMinutes !== "number" ||
    typeof raw.measuredRange.maxMinutes !== "number"
  ) {
    fail("measuredRange is missing minMinutes/maxMinutes");
  }

  if (raw.tolerancePct !== 0.5) {
    fail(
      `tolerancePct ${String(raw.tolerancePct)} — a tolerance other than 0.5 % requires an ADR-081 amendment`,
    );
  }

  return raw as unknown as NicadCheckVector;
}

/** A valid minimal vector; each rejection case deletes or mutates one field. */
function validVector(): UnknownRecord {
  return {
    source: "shape-suite literal, not the owner fixture",
    cellsInSeries: 90,
    systemVoltage: 108,
    temperatureC: 20,
    designMargin: 1,
    agingFactor: 1,
    endOfDischargeVoltageVpc: 1.14,
    anchorMinutes: 300,
    ktFractions: { "60": 0.5, "180": 0.936, "300": 1 },
    measuredRange: { minMinutes: 60, maxMinutes: 300 },
    loads: [{ currentA: 97.5, startTime: 0, endTime: 60 }],
    expectedUncorrectedAh: 162.74,
    tolerancePct: 0.5,
  };
}

describe("owner IEEE 1115 check-vector fixture shape", () => {
  it("accepts a valid minimal vector unchanged", () => {
    const vector = validVector();
    expect(parseCheckVector(vector)).toEqual(vector);
  });

  it("rejects a vector without loads", () => {
    const vector = validVector();
    delete vector.loads;
    expect(() => parseCheckVector(vector)).toThrow(/loads/);
  });

  it("rejects a vector without ktFractions", () => {
    const vector = validVector();
    delete vector.ktFractions;
    expect(() => parseCheckVector(vector)).toThrow(/ktFractions/);
  });

  it("rejects a vector without expectedUncorrectedAh", () => {
    const vector = validVector();
    delete vector.expectedUncorrectedAh;
    expect(() => parseCheckVector(vector)).toThrow(/expectedUncorrectedAh/);
  });

  it("rejects loads or ktFractions of the wrong container type", () => {
    const noLoads = validVector();
    noLoads.loads = "not an array";
    expect(() => parseCheckVector(noLoads)).toThrow(/loads/);

    const noFractions = validVector();
    noFractions.ktFractions = [1, 2, 3];
    expect(() => parseCheckVector(noFractions)).toThrow(/ktFractions/);
  });

  it("rejects a tolerance other than 0.5 % and names ADR-081", () => {
    const vector = validVector();
    vector.tolerancePct = 0.49;
    expect(() => parseCheckVector(vector)).toThrow(/ADR-081/);
  });
});

describe.skipIf(!EXISTS)("owner IEEE 1115 check vector (RA-946e)", () => {
  it("reproduces 90 cells and 162.74 Ah uncorrected within 0.5 %", () => {
    const vector = parseCheckVector(JSON.parse(readFileSync(FIXTURE_PATH, "utf8")));

    const curve: DatasheetCurve = {
      endVoltageVpc: vector.endOfDischargeVoltageVpc,
      anchorMinutes: vector.anchorMinutes,
      fractions: Object.fromEntries(
        Object.entries(vector.ktFractions).map(([minutes, fraction]) => [
          Number(minutes),
          fraction,
        ]),
      ),
      measuredRange: vector.measuredRange,
      pointCount: Object.keys(vector.ktFractions).length,
    };

    const loads: LoadStep[] = vector.loads.map((load, index) => ({
      id: index + 1,
      type: "dc",
      // The engine reads `power`; `current` is ignored by convertLoadToDCCurrent.
      power: (load.currentA * vector.systemVoltage) / 1000,
      current: load.currentA,
      startTime: load.startTime,
      endTime: load.endTime,
      duration: load.endTime - load.startTime,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `Owner check-vector load ${index + 1}`,
    }));

    const result = calculateIEEE485BatterySize(
      loads,
      "nicad",
      vector.temperatureC,
      vector.designMargin,
      vector.systemVoltage,
      vector.agingFactor,
      undefined,
      undefined,
      "no-model",
      curve,
    );

    expect(result, "engine returned null for the owner check vector").not.toBeNull();
    expect(vector.cellsInSeries).toBe(90);
    expect(result!.cellsInSeries).toBe(vector.cellsInSeries);

    const deltaPct =
      (Math.abs(result!.uncorrectedCellSize - vector.expectedUncorrectedAh) /
        vector.expectedUncorrectedAh) *
      100;
    expect(
      deltaPct,
      `uncorrectedCellSize ${result!.uncorrectedCellSize} Ah vs expected ` +
        `${vector.expectedUncorrectedAh} Ah (delta ${deltaPct.toFixed(3)} %, ` +
        `tolerance ${vector.tolerancePct} %)`,
    ).toBeLessThanOrEqual(vector.tolerancePct);
  });
});
