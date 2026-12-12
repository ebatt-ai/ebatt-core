/**
 * EBATT-946 Sprint 1 spec case 6 — freeze the LFP-2 lithium corpus.
 *
 * Six default-input lithium duty cycles (all 25 °C, margin 1.10 and no lithium
 * query, so L1/LFP-2 defaults govern). The fixture records the live engine's
 * `methodVersion`, `ratedAh`, `racks` and `governedBy` ONCE; the default suite
 * re-runs the engine and deep-compares them and never writes. The writer is
 * reachable only with GENERATE_LITHIUM_FIXTURE=1.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// `import 'server-only'` — MUST precede the engine import (precedent:
// ieee485-frozen-lead-acid.test.ts:16-18).
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { LoadStep } from "@/lib/calculations/shared/types";

const FIXTURE_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-frozen-lithium.json",
);

const GENERATE = process.env.GENERATE_LITHIUM_FIXTURE === "1";

const TEMPERATURE = 25;
const DESIGN_MARGIN = 1.1;

interface ShapeLoad {
  power: number;
  startTime: number;
  endTime: number;
}

interface ShapeSpec {
  id: string;
  loads: readonly ShapeLoad[];
  systemVoltage: number;
}

interface RackResult {
  rackAh: number;
  racksRequired: number;
  racksInstalled: number;
  cRateOnRequiredRacks: number;
}

interface LithiumCase {
  id: string;
  loads: readonly ShapeLoad[];
  systemVoltage: number;
  temperature: number;
  designMargin: number;
  methodVersion: string;
  ratedAh: number;
  racks: RackResult;
  governedBy: string;
}

interface LithiumFixture {
  capturedFrom: string;
  generatedBy: string;
  cases: LithiumCase[];
}

/** The spec §5 Sprint 1 LFP-2 corpus; six distinct default-input shapes. */
const SHAPES: readonly ShapeSpec[] = [
  { id: "lfp-480", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 480 }] },
  {
    id: "lfp-prd-row-1",
    systemVoltage: 48,
    loads: [
      { power: 2, startTime: 0, endTime: 480 },
      { power: 0.12, startTime: 480, endTime: 481 },
    ],
  },
  {
    id: "lfp-prd-row-2",
    systemVoltage: 115.2,
    loads: [
      { power: 2.304, startTime: 0, endTime: 480 },
      { power: 13.824, startTime: 480, endTime: 481 },
    ],
  },
  { id: "lfp-prd-row-3", systemVoltage: 48, loads: [{ power: 1.44, startTime: 0, endTime: 240 }] },
  { id: "lfp-prd-row-4", systemVoltage: 48, loads: [{ power: 4.8, startTime: 0, endTime: 30 }] },
  { id: "lfp-prd-row-5", systemVoltage: 48, loads: [{ power: 9.6, startTime: 0, endTime: 15 }] },
];

function buildLoads(shape: ShapeSpec): LoadStep[] {
  return shape.loads.map((load, index) => ({
    id: index + 1,
    type: "dc",
    power: load.power,
    current: 0,
    startTime: load.startTime,
    endTime: load.endTime,
    duration: load.endTime - load.startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${shape.id} load ${index + 1}`,
  }));
}

function liveCase(shape: ShapeSpec, temperature = TEMPERATURE, designMargin = DESIGN_MARGIN): LithiumCase {
  const result = calculateIEEE485BatterySize(
    buildLoads(shape),
    "lithium",
    temperature,
    designMargin,
    shape.systemVoltage,
  );
  if (result === null) throw new Error(`engine returned null for ${shape.id}`);
  const block = result.lithiumSizing;
  if (block === undefined) throw new Error(`lithium result for ${shape.id} has no lithiumSizing block`);
  return {
    id: shape.id,
    loads: shape.loads,
    systemVoltage: shape.systemVoltage,
    temperature,
    designMargin,
    methodVersion: block.methodVersion,
    ratedAh: block.ratedAh,
    racks: block.racks,
    governedBy: block.governedBy,
  };
}

/**
 * The one-off writer. Exported so the default suite can prove the flag guard.
 * Throws unless GENERATE_LITHIUM_FIXTURE is exactly "1"; never reachable from
 * the default comparison path.
 */
export function writeLithiumFixture(): LithiumFixture {
  if (process.env.GENERATE_LITHIUM_FIXTURE !== "1") {
    throw new Error('GENERATE_LITHIUM_FIXTURE must be exactly "1" to write the lithium fixture');
  }
  const capturedFrom = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: process.cwd(),
    encoding: "utf8",
  }).trim();
  if (!/^[0-9a-f]{40}$/.test(capturedFrom)) {
    throw new Error(`git rev-parse HEAD did not return a 40-hex SHA: ${capturedFrom}`);
  }
  const fixture: LithiumFixture = {
    capturedFrom,
    generatedBy:
      "GENERATE_LITHIUM_FIXTURE=1 npx vitest run src/__tests__/calculations/ieee485-frozen-lithium.test.ts",
    cases: SHAPES.map((shape) => liveCase(shape)),
  };
  writeFileSync(FIXTURE_PATH, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
  return fixture;
}

function readFixture(): LithiumFixture {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as LithiumFixture;
}

describe.skipIf(!GENERATE)("lithium fixture generator (GENERATE_LITHIUM_FIXTURE=1)", () => {
  it("writes the six-case LFP-2 corpus once", () => {
    const fixture = writeLithiumFixture();
    expect(fixture.capturedFrom).toMatch(/^[0-9a-f]{40}$/);
    expect(fixture.cases).toHaveLength(6);
    for (const entry of fixture.cases) expect(entry.methodVersion).toBe("LFP-2");
  }, 120_000);
});

describe.skipIf(GENERATE)("frozen LFP-2 lithium corpus", () => {
  it("has six unique LFP-2 cases", () => {
    expect(GENERATE).toBe(false);
    const fixture = readFixture();
    expect(fixture.capturedFrom).toMatch(/^[0-9a-f]{40}$/);
    expect(fixture.cases).toHaveLength(6);
    expect(new Set(fixture.cases.map((entry) => entry.id)).size).toBe(6);
    expect(readFixture().cases.map((c) => c.id)).toEqual(SHAPES.map((s) => s.id));
    for (const entry of fixture.cases) expect(entry.methodVersion).toBe("LFP-2");
  });

  it("keeps methodVersion, ratedAh, racks and governedBy equal to the live engine", () => {
    for (const entry of readFixture().cases) {
      const live = liveCase(
        { id: entry.id, loads: entry.loads, systemVoltage: entry.systemVoltage },
        entry.temperature,
        entry.designMargin,
      );
      expect(live.temperature, `${entry.id} temperature`).toBe(entry.temperature);
      expect(live.designMargin, `${entry.id} designMargin`).toBe(entry.designMargin);
      expect(live.methodVersion, `${entry.id} methodVersion`).toBe(entry.methodVersion);
      expect(live.ratedAh, `${entry.id} ratedAh`).toBe(entry.ratedAh);
      expect(live.racks, `${entry.id} racks`).toEqual(entry.racks);
      expect(live.governedBy, `${entry.id} governedBy`).toBe(entry.governedBy);
    }
  }, 120_000);

  it("writeLithiumFixture throws with the flag unset and leaves the fixture untouched", () => {
    const before = readFileSync(FIXTURE_PATH);
    vi.stubEnv("GENERATE_LITHIUM_FIXTURE", "");
    try {
      expect(() => writeLithiumFixture()).toThrow(/must be exactly/);
    } finally {
      vi.unstubAllEnvs();
    }
    const after = readFileSync(FIXTURE_PATH);
    expect(after.equals(before)).toBe(true);
  });
});
