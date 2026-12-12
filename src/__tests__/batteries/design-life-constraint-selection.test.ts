/**
 * EBATT-526 Sprint 3 — the engine applies a design-life requirement AFTER scoring
 * (ADR-0009 §Decision.1). Over the EBATT-522 four-row NiCd fixture.
 *
 * Mocking idiom copied from `design-life-unranked.test.ts` (not imported from it).
 */
import { visibilityOf } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatteryRow } from "@/lib/batteries/schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();
vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

import { selectBatteries } from "@/lib/batteries/selection-engine";
import { scoreSchema } from "@/lib/batteries/selection-schemas";
import type {
  RankedBattery,
  SelectionInput,
  SelectionResult,
} from "@/lib/batteries/selection-schemas";
import type { DesignLifeRequirement } from "@/lib/batteries/design-life-schemas";
import { assessDesignLife, formatDesignLifeReasoning } from "@/lib/batteries/design-life-constraint";
import {
  DIMENSIONS_MM,
  FIXTURE,
  FIXTURE_ROWS,
} from "../../../scripts/seed-ebatt-522-design-life-unranked-e2e";

function toBatteryRow(r: (typeof FIXTURE_ROWS)[number]): BatteryRow {
  return {
    id: r.id,
    manufacturer: FIXTURE.manufacturerName,
    model_name: r.modelName,
    product_range: FIXTURE.productRange,
    chemistry: "NiCd",
    nominal_voltage: r.nominalVoltage,
    cell_count: r.cellCount,
    nominal_capacity_ah: r.capacityAh,
    weight_kg: r.weightKg,
    dimensions: {
      length_mm: DIMENSIONS_MM.length,
      width_mm: DIMENSIONS_MM.width,
      height_mm: DIMENSIONS_MM.height,
    },
    design_life_years: r.designLifeYears,
  };
}

type Opts = Parameters<typeof selectBatteries>[3];

async function run(
  overrides: Partial<SelectionInput> = {},
  opts?: Opts,
  rows: BatteryRow[] = FIXTURE_ROWS.map(toBatteryRow),
): Promise<SelectionResult> {
  mockGetBatteries.mockResolvedValue({
    batteries: rows,
    pagination: { page: 1, limit: 100, total: rows.length, total_pages: 1 },
  });
  mockGetBatteryById.mockImplementation(
    async (_db: unknown, _tenant: string, id: number) => {
      const battery = rows.find((b) => b.id === id);
      return battery ? { battery, discharge_rates: {} } : null;
    },
  );
  return selectBatteries({} as never, visibilityOf(FIXTURE.tenantId), { ...FIXTURE.request, ...overrides }, opts);
}

function ranked(r: SelectionResult): RankedBattery[] {
  return [...(r.recommendation ? [r.recommendation] : []), ...r.alternatives];
}
const modelsOf = (r: SelectionResult): string[] => ranked(r).map((e) => e.battery.model_name);
function entryOf(r: SelectionResult, model: string): RankedBattery {
  const entry = ranked(r).find((e) => e.battery.model_name === model);
  if (!entry) throw new Error(`${model} was not ranked`);
  return entry;
}
const compositeOf = (r: SelectionResult, model: string): number => entryOf(r, model).score.composite;
const strip = (r: SelectionResult): SelectionResult => ({
  ...r,
  metadata: { ...r.metadata, processingTimeMs: 0 },
});

const req = (provenance: DesignLifeRequirement["provenance"], minimumYears = 20): DesignLifeRequirement =>
  ({ minimumYears, provenance });
const TEMPLATE = req("template_seeded");
const SOFT = req("user_confirmed_soft");
const HARD = req("user_confirmed_hard");
const SHORT = FIXTURE.shortLife.modelName;
const LONG = FIXTURE.longLife.modelName;
const OVERSIZE = FIXTURE.longLifeOversize.modelName;
const LIGHT = FIXTURE.longLifeLight.modelName;

beforeEach(() => vi.clearAllMocks());

describe("selectBatteries with opts.designLifeRequirement (EBATT-526)", () => {
  it("should return key-for-key the same result with no requirement as with empty opts", async () => {
    const without = await run({});
    expect(strip(without)).toStrictEqual(strip(await run({}, {})));
    expect("designLifeAssessment" in without).toBe(false);
    expect(Object.keys(without).sort()).toEqual(
      ["alternatives", "excluded", "metadata", "recommendation", "voltageExclusions"],
    );
  });

  it("should move nothing under a template_seeded minimum and add one reasoning line", async () => {
    const base = await run();
    const r = await run({}, { designLifeRequirement: TEMPLATE });
    expect(modelsOf(r)).toEqual(modelsOf(base));
    for (const m of modelsOf(base)) expect(compositeOf(r, m)).toBe(compositeOf(base, m));
    expect(r.excluded).toEqual(base.excluded);
    const shortReasoning = entryOf(r, SHORT).reasoning;
    expect(shortReasoning).toHaveLength(entryOf(base, SHORT).reasoning.length + 1);
    expect(shortReasoning).toContain("Design life: 12 years.");
    expect(shortReasoning.at(-1)).toBe(formatDesignLifeReasoning(assessDesignLife(12, TEMPLATE)));
    expect(r.designLifeAssessment).toMatchObject(
      { severity: "informational", meetsCount: 3, belowCount: 1, unpublishedCount: 0 },
    );
  });

  it("should rank a soft-target miss after the rest without changing any score", async () => {
    const base = await run();
    const r = await run({}, { designLifeRequirement: SOFT });
    expect(modelsOf(r)).toEqual([LIGHT, LONG, OVERSIZE, SHORT]);
    for (const m of modelsOf(base)) expect(compositeOf(r, m)).toBe(compositeOf(base, m));
    expect(compositeOf(r, SHORT)).toBeGreaterThan(compositeOf(r, OVERSIZE));
    expect(modelsOf(r).indexOf(SHORT)).toBeGreaterThan(modelsOf(r).indexOf(OVERSIZE));
    expect(r.excluded).toEqual([]);
  });

  it("should exclude a hard-requirement miss with a stated reason and keep survivor scores", async () => {
    const base = await run();
    const r = await run({}, { designLifeRequirement: HARD });
    expect(modelsOf(r)).toEqual([LIGHT, LONG, OVERSIZE]);
    expect(r.excluded).toHaveLength(1);
    const [entry] = r.excluded;
    expect(entry).toMatchObject({
      batteryId: 5220001,
      cause: "design_life_below_required",
      reason: "Design life 12 years is below your 20-year design-life requirement.",
    });
    expect("basis" in entry).toBe(false);
    for (const m of modelsOf(r)) expect(compositeOf(r, m)).toBe(compositeOf(base, m));
  });

  it("should exclude an unpublished design life under a hard requirement", async () => {
    const rows = FIXTURE_ROWS.map(toBatteryRow).map((b) =>
      b.id === FIXTURE.shortLife.id ? { ...b, design_life_years: null } : b);
    const r = await run({}, { designLifeRequirement: HARD }, rows);
    expect(r.excluded.find((e) => e.batteryId === FIXTURE.shortLife.id)?.cause)
      .toBe("design_life_data_absent");
    expect(r.designLifeAssessment?.unpublishedCount).toBe(1);
  });

  it("should leave ranking unchanged when no candidate meets a soft target", async () => {
    const base = await run();
    const r = await run({}, { designLifeRequirement: req("user_confirmed_soft", 30) });
    expect(modelsOf(r)).toEqual(modelsOf(base));
    expect(r.designLifeAssessment?.summary.endsWith("none meets it, so ranking is unchanged."))
      .toBe(true);
  });

  it("should apply the design-life test only after the parallel-strings gate", async () => {
    const r = await run({ requiredCapacityAh: 550 }, { designLifeRequirement: HARD });
    for (const m of [SHORT, LONG, LIGHT]) {
      expect(r.excluded.find((e) => e.modelName === m)?.cause).toBe("parallel_strings_exceeded");
    }
    expect(modelsOf(r)).toEqual([OVERSIZE]);
    expect(r.designLifeAssessment).toMatchObject({ meetsCount: 1, belowCount: 0, unpublishedCount: 0 });
  });

  it("should carry the assessment on early return A and omit it without a requirement", async () => {
    const r = await run({ systemVoltage: 7 }, { designLifeRequirement: HARD });
    expect(mockGetBatteries).not.toHaveBeenCalled();
    expect(r.designLifeAssessment?.summary).toBe(
      "Your 20-year design-life requirement was not applied: no candidate reached it.",
    );
    expect("designLifeAssessment" in (await run({ systemVoltage: 7 }))).toBe(false);
  });

  it.each([["soft", SOFT], ["hard", HARD]])(
    "should keep every ranked score within the score contract under a %s requirement",
    async (_label, requirement) => {
      const r = await run({}, { designLifeRequirement: requirement });
      expect(ranked(r).length).toBeGreaterThan(0);
      for (const e of ranked(r)) expect(() => scoreSchema.strict().parse(e.score)).not.toThrow();
    },
  );
});
