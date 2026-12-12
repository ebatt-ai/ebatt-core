/**
 * EBATT-912 Sprint 3 — the LFP-1 current check replaced G0.
 *
 * This suite replaces `ieee485-lithium-current-guard.test.ts`. The old guard
 * raised lithium capacity to `peakCurrent × designMargin / 1 C` and appended a
 * sentence; L1's per-run current check now does that arithmetic (ADR-077
 * ruling 4) and reports `governedBy` instead. The six owner rows, their rack
 * counts and the absent guard sentence are pinned here.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import "server-only"` (engine-ieee485.ts), which throws
// outside a react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type {
  IEEE485BatteryType,
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";

const GUARD_PREFIX = "Raised to carry the largest load";

/** One DC load. `power` is KILOWATTS (the engine multiplies by 1000). */
function dcLoad(
  id: number,
  powerKw: number,
  startTime: number,
  endTime: number,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

function size(
  batteryType: IEEE485BatteryType,
  loads: LoadStep[],
  systemVoltage: number,
  temperature = 25,
  designMargin = 1.15,
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    batteryType,
    temperature,
    designMargin,
    systemVoltage,
  );
  expect(
    r,
    `engine returned null for ${batteryType} @ ${systemVoltage} V`,
  ).not.toBeNull();
  return r!;
}

const ROW1: LoadStep[] = [dcLoad(1, 2, 0, 480), dcLoad(2, 0.12, 480, 481)];
const ROW2: LoadStep[] = [dcLoad(1, 2.304, 0, 480), dcLoad(2, 13.824, 480, 481)];
const ROW3: LoadStep[] = [dcLoad(1, 1.44, 0, 240)];
const ROW4: LoadStep[] = [dcLoad(1, 4.8, 0, 30)];
const ROW5: LoadStep[] = [dcLoad(1, 9.6, 0, 15)];
const ROW6: LoadStep[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

interface OwnerRow {
  label: string;
  loads: LoadStep[];
  voltage: number;
  capacityAt115: number;
  governedBy: "ampere-hours" | "current";
  racksRequired: number;
  racksInstalled: number;
}

const OWNER_ROWS: OwnerRow[] = [
  {
    label: "2 kW 480 min + 0.12 kW 1 min @ 48 V",
    loads: ROW1,
    voltage: 48,
    capacityAt115: 505,
    governedBy: "ampere-hours",
    racksRequired: 6,
    racksInstalled: 7,
  },
  {
    label: "2.304 kW 480 min + 13.824 kW 1 min @ 115.2 V",
    loads: ROW2,
    voltage: 115.2,
    capacityAt115: 246,
    governedBy: "ampere-hours",
    racksRequired: 3,
    racksInstalled: 4,
  },
  {
    label: "1.44 kW 240 min @ 48 V",
    loads: ROW3,
    voltage: 48,
    capacityAt115: 182,
    governedBy: "ampere-hours",
    racksRequired: 2,
    racksInstalled: 3,
  },
  {
    label: "4.8 kW 30 min @ 48 V",
    loads: ROW4,
    voltage: 48,
    capacityAt115: 115,
    governedBy: "current",
    racksRequired: 2,
    racksInstalled: 3,
  },
  {
    label: "9.6 kW 15 min @ 48 V",
    loads: ROW5,
    voltage: 48,
    capacityAt115: 230,
    governedBy: "current",
    racksRequired: 3,
    racksInstalled: 4,
  },
  {
    label: "1.152 kW 60 min + 34.56 kW 1 min @ 115.2 V",
    loads: ROW6,
    voltage: 115.2,
    capacityAt115: 345,
    governedBy: "current",
    racksRequired: 4,
    racksInstalled: 5,
  },
];

describe("LFP-1 current check — the six owner rows at margin 1.15", () => {
  it.each(OWNER_ROWS)(
    "row: $label -> $capacityAt115 Ah, $governedBy, racks $racksRequired / $racksInstalled",
    ({ loads, voltage, capacityAt115, governedBy, racksRequired, racksInstalled }) => {
      const r = size("lithium", loads, voltage);
      expect(r.requiredCellCapacity).toBe(capacityAt115);
      const block = r.lithiumSizing;
      expect(block, "lithium result has no lithiumSizing block").toBeDefined();
      expect(block!.methodVersion).toBe("LFP-2");
      expect(block!.governedBy).toBe(governedBy);
      expect(block!.racks.racksRequired).toBe(racksRequired);
      expect(block!.racks.racksInstalled).toBe(racksInstalled);
      expect(
        r.warnings.some((w) => w.startsWith(GUARD_PREFIX)),
        "the deleted G0 guard sentence is still emitted",
      ).toBe(false);
    },
  );
});

describe("LFP-1 current check — the two-voltage conversion and the current limit", () => {
  it("row 6 at margin 1.10 is limited by the 300 A step, not by ampere-hours", () => {
    const r = size("lithium", ROW6, 115.2, 25, 1.1);
    expect(r.requiredCellCapacity).toBe(330);
    const block = r.lithiumSizing!;
    expect(block.governedBy).toBe("current");
    expect(block.racks.racksRequired).toBe(4);
    expect(block.racks.racksInstalled).toBe(5);
    expect(block.racks.cRateOnRequiredRacks).toBe(0.75);
    expect(block.working.current).toBe("300.0 A x 1.10 / 1 C = 330.0 Ah");
    expect(block.working.sizedBy).toBe("the current limit");
  });

  it("row 6 at margin 1.15 sizes 345 Ah and 39.7 kWh, with no guard sentence", () => {
    const r = size("lithium", ROW6, 115.2, 25, 1.15);
    expect(r.requiredCellCapacity).toBe(345);
    expect(r.stringCapacity).toBe(345);
    // 345 Ah x 115.2 V = 39.744 kWh -> 39.7
    expect(r.energyCapacity).toBe(39.7);
    expect(r.lithiumSizing!.racks.racksRequired).toBe(4);
    expect(r.warnings.some((w) => w.startsWith(GUARD_PREFIX))).toBe(false);
  });

  it("row 1 at margin 1.10 sizes 483 Ah on ampere-hours with the neutral engine fields", () => {
    const r = size("lithium", ROW1, 48, 25, 1.1);
    expect(r.requiredCellCapacity).toBe(483);
    expect(r.lithiumSizing!.racks.racksRequired).toBe(5);
    expect(r.lithiumSizing!.racks.racksInstalled).toBe(6);
    expect(r.temperatureFactor).toBe(1);
    expect(r.agingFactor).toBe(1);
    expect(r.worstCaseKt).toBe(1);
    expect(r.uncorrectedCellSize).toBe(0);
    expect(r.maxCumulativeCellSize).toBe(0);
    expect(r.subHourFloorApplied).toBe(false);
    expect(r.longEndClampApplied).toBe(false);
    expect(r.complianceNotes).toEqual([]);
  });

  it("row 2 at margin 1.10 sizes 235 Ah and carries the low-charge warning", () => {
    const r = size("lithium", ROW2, 115.2, 25, 1.1);
    expect(r.requiredCellCapacity).toBe(235);
    expect(r.lithiumSizing!.ratedAhOneDecimal).toBe(234.5);
    expect(r.lithiumSizing!.governedBy).toBe("ampere-hours");
    expect(
      r.warnings.some((w) => w.startsWith("Low charge:")),
      "expected L1's low-charge warning",
    ).toBe(true);
  });
});

describe("LFP-1 current check — non-lithium controls never move", () => {
  const controls: Array<{
    batteryType: IEEE485BatteryType;
    before: [number, number, number];
  }> = [
    { batteryType: "vrla", before: [82, 244, 424] },
    { batteryType: "vla", before: [217, 352, 632] },
    { batteryType: "nicad", before: [32, 87, 98] },
  ];

  it.each(controls)(
    "$batteryType rows 1-3 keep main's capacities and carry no lithium block or guard warning",
    ({ batteryType, before }) => {
      const rows = [
        { loads: ROW6, voltage: 115.2 },
        { loads: ROW4, voltage: 48 },
        { loads: ROW5, voltage: 48 },
      ];
      rows.forEach((row, index) => {
        const r = size(batteryType, row.loads, row.voltage);
        expect(r.requiredCellCapacity).toBe(before[index]);
        expect("lithiumSizing" in r).toBe(false);
        expect(
          r.warnings.some((w) => w.startsWith(GUARD_PREFIX)),
        ).toBe(false);
      });
    },
  );

  it("vrla row 6 (the 300 A peak) keeps its generic ratio warning and no lithium fields", () => {
    const r = size("vrla", ROW6, 115.2);
    expect(r.requiredCellCapacity).toBe(82);
    expect(r.warnings).toEqual([
      "High peak-to-average ratio (20.33) may require surge capacity verification.",
    ]);
    expect("lithiumSizing" in r).toBe(false);
  });
});
