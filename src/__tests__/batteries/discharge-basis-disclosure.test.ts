/**
 * EBATT-443 Sprint 2 — "say WHY there is no discharge data".
 *
 * ADR-019 addendum (a.3) item 4: a datasheet lookup that finds no rows at the
 * selected end voltage must SAY SO rather than silently fall back to a generic
 * sentence. Before this sprint `formatDischargeVerdict` emitted ONE string —
 * "No published discharge data at {V} V/cell for {N} min" — for all four
 * reachable `no-data` bases, which asserted a voltage-specific absence for a
 * battery that had no data at all, and asserted absence when a rate existed but
 * had been rejected as not manufacturer-published.
 *
 * The engine already computed the reason (`DischargeVerdict.basis`); it never
 * reached the reader. `ExcludedCandidatesPanel.tsx:131-133` renders the engine's
 * `reason` VERBATIM, so fixing the sentence here fixes every surface at once
 * (calculator panel, empty-state notice, AI card, raw API).
 *
 * B1-B5 are formatter unit tests; B6-B8 drive the engine, reusing the query
 * mocking idiom from `selection-exclusion-gate.test.ts`.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

import {
  formatDischargeVerdict,
  type DischargeVerdict,
  type RateLookupBasis,
} from "@/lib/batteries/discharge-adequacy";
import { selectBatteries } from "@/lib/batteries/selection-engine";
import { defaultEndVoltageFor } from "@/lib/batteries/selection-schemas";

// --- Fixtures ----------------------------------------------------------------

/** LiFePO4's ADR-019 (a.2) adjudicated default end voltage. */
const LIFEPO4_DEFAULT_VPC = 2.8;
/** Required current every sentence below is built against, in amps. */
const REQUIRED_A = 200;
const DURATION_MIN = 60;

/** Build a `no-data` verdict on a given basis; only the basis varies. */
function noDataVerdict(basis: RateLookupBasis) {
  return {
    status: "no-data",
    requiredCurrentA: REQUIRED_A,
    peakCurrentA: REQUIRED_A,
    endVoltagePerCell: LIFEPO4_DEFAULT_VPC,
    basis,
    comparandLabel: "per string",
  } satisfies DischargeVerdict;
}

/**
 * The exact sentence a `no-rates-at-voltage` exclusion must produce. B1 pins it
 * as the single formatter's output; B6 pins the pair-formatted engine reason
 * that embeds it (EBATT-956 Sprint 2), so the two cannot drift apart.
 */
const NO_RATES_AT_VOLTAGE_SENTENCE =
  "No published discharge rows at 2.8 V/cell — this battery publishes discharge " +
  "data, but not at the selected end voltage; 200A per string cannot be guaranteed.";

const NO_RATES_SENTENCE =
  "No published discharge data for this battery at any end voltage; " +
  "200A per string cannot be guaranteed.";

const DURATION_OUT_OF_RANGE_SENTENCE =
  "Published discharge data at 2.8 V/cell does not reach 60 min; " +
  "200A per string cannot be guaranteed.";

const EXTRAPOLATED_SENTENCE =
  "The only rate available at 2.8 V/cell for 60 min is extrapolated beyond the " +
  "published range, so it is not manufacturer-published evidence; " +
  "200A per string cannot be guaranteed.";

// --- B1/B2: the two bases the spec names are distinguishable -----------------

describe("B1 — no-rates-at-voltage names the voltage and says data exists elsewhere", () => {
  it("formats the full sentence", () => {
    // Full-sentence `toBe`, not `toContain`: a partial match would still pass if
    // the wording regressed to the generic string, which also contains "2.8".
    expect(
      formatDischargeVerdict(noDataVerdict("no-rates-at-voltage"), DURATION_MIN),
    ).toBe(NO_RATES_AT_VOLTAGE_SENTENCE);
  });
});

describe("B2 — no-rates says absence at ANY end voltage, and differs from B1", () => {
  it("formats a different full sentence", () => {
    const noRates = formatDischargeVerdict(noDataVerdict("no-rates"), DURATION_MIN);
    expect(noRates).toBe(NO_RATES_SENTENCE);
    // The point of the sprint: these two are no longer the same string.
    expect(noRates).not.toBe(NO_RATES_AT_VOLTAGE_SENTENCE);
  });

  it("keeps the 'No published discharge data' prefix that existing callers assert", () => {
    // Not string-fitting: this is also the more precise sentence for this basis.
    expect(NO_RATES_SENTENCE.startsWith("No published discharge data")).toBe(true);
  });
});

// --- B3: the other two reachable bases are distinct too ----------------------

describe("B3 — all four reachable no-data bases are pairwise distinct", () => {
  it("formats duration-out-of-range and extrapolated with their own sentences", () => {
    expect(
      formatDischargeVerdict(noDataVerdict("duration-out-of-range"), DURATION_MIN),
    ).toBe(DURATION_OUT_OF_RANGE_SENTENCE);
    expect(formatDischargeVerdict(noDataVerdict("extrapolated"), DURATION_MIN)).toBe(
      EXTRAPOLATED_SENTENCE,
    );
  });

  it("produces four different strings for the four bases", () => {
    // `evaluateDischargeAdequacy` returns no-data when the rate is null OR the
    // basis is not gate-eligible, so the branch is reached on four bases — not
    // the two the spec names.
    const sentences = (
      ["no-rates", "no-rates-at-voltage", "duration-out-of-range", "extrapolated"] as const
    ).map((b) => formatDischargeVerdict(noDataVerdict(b), DURATION_MIN));
    expect(new Set(sentences).size).toBe(4);
  });
});

// --- B4: the claim-discipline regression pin --------------------------------

describe("B4 — the published-lower-bound inadequate sentence is unchanged", () => {
  it("formats byte-identically to the pre-EBATT-443 string", () => {
    const verdict: DischargeVerdict = {
      status: "inadequate",
      availableRateA: 782,
      requiredCurrentA: 1000,
      peakCurrentA: 1000,
      endVoltagePerCell: 1.75,
      basis: "published-lower-bound",
      sourceDurationMinutes: 120,
      comparandLabel: "per string",
    };

    // This hedge was already correct before the sprint and must stay correct:
    // a lower bound proves adequacy is not DEMONSTRATED, never that the battery
    // falls short. Widening this sprint's rewrite into the `inadequate` cases is
    // exactly the regression this pin exists to catch.
    expect(formatDischargeVerdict(verdict, 90)).toBe(
      "Cannot be shown to deliver 1000A per string for 90 min — that duration is " +
        "not tabulated, and the nearest longer published duration (120 min) rates " +
        "it at only 782A at 1.75 V/cell.",
    );
  });
});

// --- B5: the falsifier ------------------------------------------------------

describe("B5 — absence of evidence is never strengthened into a proven shortfall", () => {
  const sentences = (
    ["no-rates", "no-rates-at-voltage", "duration-out-of-range", "extrapolated"] as const
  ).map((b) => formatDischargeVerdict(noDataVerdict(b), DURATION_MIN));

  it("ends every no-data sentence with 'cannot be guaranteed.'", () => {
    for (const s of sentences) {
      expect(s.endsWith("cannot be guaranteed.")).toBe(true);
    }
  });

  it("never uses the inadequate-verdict claims in a no-data sentence", () => {
    // "Cannot deliver" asserts a measured shortfall and "cannot be shown to
    // deliver" asserts a published rate was read and fell short. Neither is
    // supported when there is no usable rate at all. Without this case, a
    // rewrite that made the wording STRONGER instead of MORE PRECISE would pass
    // B1-B3 unnoticed.
    for (const s of sentences) {
      const lower = s.toLowerCase();
      expect(lower).not.toContain("cannot deliver");
      expect(lower).not.toContain("cannot be shown to deliver");
    }
  });
});

// --- Engine-level (B6-B8) ---------------------------------------------------

const mockDb = {} as never;

/** LiFePO4 3.2 V cell; 48 V / 3.2 V = 15 in series exactly. */
const LIFEPO4_CELL: BatteryRow = {
  id: 1,
  manufacturer: "EverExceed",
  model_name: "LFP-100",
  product_range: "LFP Series",
  chemistry: "LiFePO4",
  nominal_voltage: 3.2,
  cell_count: 1,
  nominal_capacity_ah: 100,
  weight_kg: 2,
  dimensions: { length_mm: 130, width_mm: 36, height_mm: 200 },
  design_life_years: 10,
};

/**
 * The LiFePO4 shape this sprint exists for: the row publishes discharge data,
 * but keyed at the `0` sentinel end voltage, so nothing is published at the
 * 2.80 V/cell the engine resolves. `lookupDischargeRateA` sees a non-empty
 * `dischargeRates` object and must therefore report `no-rates-at-voltage`, NOT
 * `no-rates` — the distinction the old single sentence erased.
 */
const RATES_SENTINEL_ZERO: DischargeRateMap = { "0": { "60": 150 } };

function stubCatalogue(entries: { battery: BatteryRow; rates: DischargeRateMap }[]): void {
  mockGetBatteries.mockResolvedValue({
    batteries: entries.map((e) => e.battery),
    pagination: { page: 1, limit: 100, total: entries.length, total_pages: 1 },
  });
  mockGetBatteryById.mockImplementation(
    async (_db: unknown, _tenant: string, id: number) => {
      const match = entries.find((e) => e.battery.id === id);
      return match ? { battery: match.battery, discharge_rates: match.rates } : null;
    },
  );
}

type SelectOverrides = Partial<Parameters<typeof selectBatteries>[2]>;

async function select(overrides: SelectOverrides = {}) {
  return selectBatteries(mockDb, EBATT_VISIBILITY, {
    requiredCapacityAh: 100,
    systemVoltage: 48,
    chemistry: "LiFePO4",
    dischargeTimeMinutes: DURATION_MIN,
    peakCurrentA: REQUIRED_A,
    // EBATT-956 Sprint 2: the peak is checked at the peak duration (default 1
    // min). The fixtures publish a 60-minute row, so state it.
    peakDurationMinutes: DURATION_MIN,
    maxResults: 5,
    ...overrides,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("B6 — a sentinel-0 LiFePO4 row is excluded as no-rates-at-voltage", () => {
  it("reports the basis and B1's sentence end to end", async () => {
    stubCatalogue([{ battery: LIFEPO4_CELL, rates: RATES_SENTINEL_ZERO }]);

    const result = await select();

    expect(result.recommendation).toBeNull();
    expect(result.excluded).toHaveLength(1);
    expect(result.excluded[0].cause).toBe("discharge_data_absent");
    // Proven, not assumed: `hasAnyData` is true because the "0" key exists, so
    // the row must NOT be reported as having no data anywhere.
    expect(result.excluded[0].basis).toBe("no-rates-at-voltage");
    expect(result.excluded[0].basis).not.toBe("no-rates");
    // EBATT-956 Sprint 2: the engine reason is the pair-formatted sentence, with
    // B1's single-formatter sentence embedded verbatim as its peak clause.
    expect(result.excluded[0].reason).toBe(
      "200A peak for 60 min; with 1 string: 200A per string. Peak check: " +
        NO_RATES_AT_VOLTAGE_SENTENCE +
        " Continuous check: not evaluated (no continuous current supplied).",
    );
  });
});

describe("B7 — metadata carries the RESOLVED end voltage on the normal return path", () => {
  it("reports the ADR-019 default when the caller supplied none", async () => {
    stubCatalogue([{ battery: LIFEPO4_CELL, rates: RATES_SENTINEL_ZERO }]);

    const result = await select();

    expect(result.metadata.endVoltagePerCell).toBe(defaultEndVoltageFor("LiFePO4"));
    expect(result.metadata.endVoltagePerCell).toBe(LIFEPO4_DEFAULT_VPC);
    // Why the new field is needed at all: the raw input is undefined here, so
    // `criteriaUsed` cannot answer "which voltage was actually used?".
    expect(result.metadata.criteriaUsed.endVoltagePerCell).toBeUndefined();
  });

  it("reports the caller's value when one was supplied", async () => {
    stubCatalogue([{ battery: LIFEPO4_CELL, rates: RATES_SENTINEL_ZERO }]);

    const result = await select({ endVoltagePerCell: 3.0 });

    expect(result.metadata.endVoltagePerCell).toBe(3.0);
  });
});

describe("B8 — metadata carries the resolved end voltage on the emptyResult path too", () => {
  it("populates it when no compatible battery voltage exists", async () => {
    stubCatalogue([{ battery: LIFEPO4_CELL, rates: RATES_SENTINEL_ZERO }]);

    // 5 V divides none of the known cell voltages [2.0, 3.2, 6.0, 12.0], so
    // `selectBatteries` returns via `emptyResult` before querying D1.
    const result = await select({ systemVoltage: 5 });

    expect(result.recommendation).toBeNull();
    expect(result.excluded).toHaveLength(0);
    expect(result.metadata.candidatesEvaluated).toBe(0);
    // Without this, "the engine populates it on every return path" is
    // aspirational and the field is silently undefined on a real edge case.
    expect(result.metadata.endVoltagePerCell).toBe(LIFEPO4_DEFAULT_VPC);
  });
});
