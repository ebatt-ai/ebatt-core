/**
 * EBATT-522 Sprint 3 — design life is not a ranking axis (ADR-0009).
 *
 * Engine-level proof through `selectBatteries`, over the four-row NiCd fixture
 * the §8.A probe seeds, in all 24 application × criticality weight contexts.
 *
 * Lives beside `selection-engine.test.ts` rather than inside it: that file is
 * over 750 lines against the 300-line ceiling in `.claude/rules/quality-gates.md`.
 * Same mocking idiom as `selection-exclusion-gate.test.ts`.
 *
 * EBATT-524 Sprint 2: overturn case re-based on a HISTORY table; weight key-set
 * and strict-parse absence proofs.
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
import {
  APPLICATION_TYPES,
  CRITICALITY_LEVELS,
  scoreSchema,
} from "@/lib/batteries/selection-schemas";
import type {
  AppliedWeights,
  RankedBattery,
  SelectionInput,
  SelectionResult,
} from "@/lib/batteries/selection-schemas";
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

async function run(
  context: Pick<SelectionInput, "applicationType" | "criticality"> = {},
): Promise<SelectionResult> {
  const rows = FIXTURE_ROWS.map(toBatteryRow);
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
  return selectBatteries({} as never, visibilityOf(FIXTURE.tenantId), { ...FIXTURE.request, ...context });
}

function ranked(result: SelectionResult): RankedBattery[] {
  return [...(result.recommendation ? [result.recommendation] : []), ...result.alternatives];
}

/** The ranked entry for `modelName`; throws so a missing row cannot pass vacuously. */
function entryOf(result: SelectionResult, modelName: string): RankedBattery {
  const entry = ranked(result).find((e) => e.battery.model_name === modelName);
  if (!entry) throw new Error(`${modelName} was not ranked`);
  return entry;
}

function compositeOf(result: SelectionResult, modelName: string): number {
  return entryOf(result, modelName).score.composite;
}

/** `metadata.appliedWeights` is optional in the schema; `selectBatteries` always sets it. */
function weightsOf(result: SelectionResult): AppliedWeights {
  const w = result.metadata.appliedWeights;
  if (!w) throw new Error("selectBatteries returned no appliedWeights");
  return w;
}

const CONTEXTS = [undefined, ...APPLICATION_TYPES].flatMap((applicationType) =>
  [undefined, ...CRITICALITY_LEVELS].map((criticality) => ({ applicationType, criticality })),
);

const SHORT = FIXTURE.shortLife.modelName;
const LONG = FIXTURE.longLife.modelName;
const OVERSIZE = FIXTURE.longLifeOversize.modelName;
const LIGHT = FIXTURE.longLifeLight.modelName;
const SUBSTATION_CRITICAL = { applicationType: "substation", criticality: "critical" } as const;

/**
 * The pre-EBATT-522 default weights. This is HISTORY, not configuration: it is
 * the four-term composite ADR-0009 overturned, kept only so case 4 can show the
 * old formula fails case 1 on the same fixture. Do not import DEFAULT_WEIGHTS here.
 */
const PRE_ADR_DEFAULT = {
  capacityFit: 0.35,
  dischargeRate: 0.25,
  weightEfficiency: 0.2,
  designLife: 0.2,
} as const;

/**
 * HISTORY: the design-life sub-score the pre-ADR min-max (calculateDesignLifeScore,
 * deleted by EBATT-524) produced on this fixture — life [12, 25, 25, 25] y maps to
 * 0 / 100 / 100 / 100. Keeps the overturn case below computable after
 * `score.designLife` is gone. Do not import any production value here.
 */
const PRE_ADR_DESIGN_LIFE_SCORE: Record<string, number> = {
  [SHORT]: 0,
  [LONG]: 100,
  [OVERSIZE]: 100,
  [LIGHT]: 100,
};

function preAdrComposite(entry: RankedBattery): number {
  const s = entry.score;
  const w = PRE_ADR_DEFAULT;
  return Math.round(
    (w.capacityFit * s.capacityFit +
      w.dischargeRate * s.dischargeRateAdequacy +
      w.weightEfficiency * s.weightEfficiency +
      w.designLife * PRE_ADR_DESIGN_LIFE_SCORE[entry.battery.model_name]) *
      100,
  ) / 100;
}

describe("EBATT-522: design life is not a ranking axis (ADR-0009)", () => {
  beforeEach(() => {
    mockGetBatteries.mockReset();
    mockGetBatteryById.mockReset();
  });

  it("covers all 24 application x criticality weight contexts", () => {
    expect(CONTEXTS.length).toBe(24);
  });

  it.each(CONTEXTS)(
    "should score the pair that differs only in design life identically (ADR-0009 §Decision) in context %o",
    async (context) => {
      const r = await run(context);
      expect(compositeOf(r, SHORT)).toBe(compositeOf(r, LONG));
    },
  );

  it("should give the exact composites and order under default weights", async () => {
    const r = await run();
    expect(compositeOf(r, SHORT)).toBe(59.38);
    expect(compositeOf(r, LONG)).toBe(59.38);
    expect(compositeOf(r, OVERSIZE)).toBe(41.36);
    expect(compositeOf(r, LIGHT)).toBe(84.38);
    // LONG and SHORT tie on composite; the model-name comparator in
    // `selectBatteries`'s final sort puts "EBATT522-LONG-25Y" first.
    expect(ranked(r).map((e) => e.battery.model_name)).toEqual([LIGHT, LONG, SHORT, OVERSIZE]);
  });

  it("should give the exact composites under substation + critical weights", async () => {
    const r = await run(SUBSTATION_CRITICAL);
    expect(compositeOf(r, SHORT)).toBe(59.29);
    expect(compositeOf(r, LONG)).toBe(59.29);
    expect(compositeOf(r, OVERSIZE)).toBe(45.76);
    expect(compositeOf(r, LIGHT)).toBe(73.57);
  });

  // OVERTURNS the pre-EBATT-522 composite (ADR-0009). KEPT by EBATT-524 as the
  // fixture's non-vacuity proof (SPEC §2.6.1): its design-life operand is the
  // HISTORY table.
  it("OVERTURNS the pre-EBATT-522 four-term composite: re-weighting the same sub-scores ranks by design life", async () => {
    const r = await run();
    const old = (model: string): number => preAdrComposite(entryOf(r, model));
    expect(old(SHORT)).toBe(47.5);
    expect(old(LONG)).toBe(67.5);
    expect(old(OVERSIZE)).toBe(53.09);
    expect(old(LIGHT)).toBe(87.5);
    expect(old(LONG) - old(SHORT)).toBe(20);
    expect(old(OVERSIZE)).toBeGreaterThan(old(SHORT));
  });

  it("should hold the history table to the fixture's design lives", () => {
    expect(FIXTURE_ROWS.map((r) => r.designLifeYears)).toEqual([12, 25, 25, 25]);
    expect(FIXTURE_ROWS.map((r) => r.modelName)).toEqual([SHORT, LONG, OVERSIZE, LIGHT]);
  });

  it.each(CONTEXTS)(
    "should carry no design-life weight key in context %o",
    async (context) => {
      const r = await run(context);
      expect(Object.keys(weightsOf(r)).sort()).toEqual([
        "capacityFit",
        "dischargeRate",
        "source",
        "weightEfficiency",
      ]);
    },
  );

  it.each(CONTEXTS)(
    "should make every composite exactly the three-term weighted sum in context %o",
    async (context) => {
      const r = await run(context);
      const w = weightsOf(r);
      const entries = ranked(r);
      expect(entries.length).toBe(FIXTURE_ROWS.length);
      for (const e of entries) {
        // Same operand order as the composite in `selectBatteries`, so the doubles match bit for bit.
        const expected = Math.round(
          (w.capacityFit * e.score.capacityFit +
            w.dischargeRate * e.score.dischargeRateAdequacy +
            w.weightEfficiency * e.score.weightEfficiency) *
            100,
        ) / 100;
        expect(e.score.composite).toBe(expected);
      }
    },
  );

  it("should let weight efficiency rank again under substation + critical", async () => {
    const r = await run(SUBSTATION_CRITICAL);
    expect(compositeOf(r, LIGHT)).toBeGreaterThan(compositeOf(r, LONG));
    expect(weightsOf(r).weightEfficiency).toBeGreaterThan(0);
  });

  it.each([{}, SUBSTATION_CRITICAL])(
    "should still disclose each row's design life in its reasoning (ADR-0009 §Decision.2) in context %o",
    async (context) => {
      const r = await run(context);
      for (const row of FIXTURE_ROWS) {
        expect(entryOf(r, row.modelName).reasoning).toContain(
          `Design life: ${row.designLifeYears} years.`,
        );
      }
    },
  );

  it.each(CONTEXTS)(
    "should keep every ranked score inside scoreSchema bounds, with no key outside it, in context %o",
    async (context) => {
      const r = await run(context);
      const entries = ranked(r);
      expect(entries.length).toBe(FIXTURE_ROWS.length);
      for (const e of entries) {
        expect(() => scoreSchema.strict().parse(e.score)).not.toThrow();
      }
    },
  );
});
