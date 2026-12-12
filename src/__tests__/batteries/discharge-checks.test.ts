/**
 * EBATT-956 Sprint 2 — the two-check pair evaluator and its single formatter.
 * Spec §5 test cases 1–9: the peak is looked up at `peakDurationMinutes`
 * (default 1), the continuous current at the backup duration, and the reason
 * states both design totals and the candidate's own per-string figures.
 */
import { describe, it, expect } from "vitest";
import {
  evaluateDischargeChecks,
  requiredCurrentPerBattery,
  type DischargeChecks,
  type DischargeVerdict,
} from "@/lib/batteries/discharge-adequacy";
import {
  formatDischargeChecks,
  formatDischargeVerdict,
  generateReasoning,
  CATALOGUE_RATE_DATA_QUALITY_REASONING,
} from "@/lib/batteries/selection-reasoning";

const END_VPC = 1.85;
/** T1 design: 123.2 A one-minute peak, 23.4 A for 480 min, 2 strings. */
const PEAK_A = 123.2;
const CONTINUOUS_A = 23.4;
const DURATION_MIN = 480;
const STRINGS = 2;

const rates = (byDuration: Record<string, number>) => ({ [String(END_VPC)]: byDuration });

function checksFor(
  byDuration: Record<string, number>,
  overrides: Partial<Parameters<typeof evaluateDischargeChecks>[2]> = {},
): DischargeChecks {
  return evaluateDischargeChecks(
    rates(byDuration),
    END_VPC,
    {
      peakCurrentA: PEAK_A,
      continuousCurrentA: CONTINUOUS_A,
      dischargeTimeMinutes: DURATION_MIN,
      ...overrides,
    },
    STRINGS,
  );
}

const adequate: DischargeVerdict = {
  status: "adequate",
  availableRateA: 80,
  requiredCurrentA: 61.6,
  peakCurrentA: 61.6,
  endVoltagePerCell: END_VPC,
  basis: "exact",
  comparandLabel: "per string",
};

describe("1 — formatDischargeVerdict's check argument", () => {
  it("keeps the byte-identical peak sentence with the default argument", () => {
    expect(formatDischargeVerdict(adequate, 1)).toContain("peak current requirement");
    expect(formatDischargeVerdict(adequate, 1)).toBe(
      formatDischargeVerdict(adequate, 1, "peak"),
    );
  });

  it("names the continuous requirement when asked", () => {
    expect(formatDischargeVerdict(adequate, 480, "continuous")).toContain(
      "continuous current requirement",
    );
  });

  it("keeps the exact peak not-applicable sentence and mirrors it for continuous", () => {
    const na: DischargeVerdict = { status: "not-applicable" };
    expect(formatDischargeVerdict(na, 1)).toBe(
      "No peak current requirement supplied; discharge adequacy was not evaluated.",
    );
    expect(formatDischargeVerdict(na, 480, "continuous")).toBe(
      "No continuous current requirement supplied; discharge adequacy was not evaluated.",
    );
  });
});

describe("2 — no supplied currents", () => {
  it("returns two not-applicable verdicts with null inputs and the exact sentence", () => {
    const checks = checksFor({ "1": 80 }, { peakCurrentA: undefined, continuousCurrentA: undefined });
    expect(checks.peak.input).toBeNull();
    expect(checks.continuous.input).toBeNull();
    expect(checks.peak.verdict.status).toBe("not-applicable");
    expect(checks.continuous.verdict.status).toBe("not-applicable");
    expect(formatDischargeChecks(checks, STRINGS)).toBe(
      "No peak current requirement supplied; discharge adequacy was not evaluated.",
    );
  });
});

describe("3 — the peak defaults to 1 minute", () => {
  it("hits a published 1-minute row without a peakDurationMinutes", () => {
    const checks = checksFor({ "1": 80, "480": 40 }, { continuousCurrentA: undefined });
    expect(checks.peak.input?.durationMinutes).toBe(1);
    expect(checks.peak.verdict.status).toBe("adequate");
  });

  it("reports duration-out-of-range when only 5-minute data exists", () => {
    const checks = checksFor({ "5": 968 }, { continuousCurrentA: undefined });
    expect(checks.peak.verdict.status).toBe("no-data");
    expect(checks.peak.verdict.status === "no-data" && checks.peak.verdict.basis).toBe(
      "duration-out-of-range",
    );
  });
});

describe("4 — peakDurationMinutes is honoured", () => {
  it("looks the peak up at the supplied duration", () => {
    const checks = checksFor(
      { "1": 20, "60": 80 },
      { peakDurationMinutes: 60, continuousCurrentA: undefined },
    );
    expect(checks.peak.input?.durationMinutes).toBe(60);
    expect(checks.peak.verdict.status).toBe("adequate");
  });
});

describe("5 — both checks adequate", () => {
  it("states both design totals and both per-string figures", () => {
    const checks = checksFor({ "1": 80, "480": 40 });
    expect(checks.peak.verdict.status).toBe("adequate");
    expect(checks.continuous.verdict.status).toBe("adequate");

    const sentence = formatDischargeChecks(checks, STRINGS);
    expect(sentence).toContain("123.2A peak for 1 min");
    expect(sentence).toContain("23.4A for 480 min");
    expect(sentence).toContain("61.6A and 11.7A per string");
    expect(sentence).toContain("80A available");
    expect(sentence).toContain("40A available");
  });
});

describe("6 — a low 1-minute rate fails the peak, never qualified by the 480-minute rate", () => {
  it("uses the 20 A rate at 1 min and never claims 71.6 A there", () => {
    const checks = checksFor({ "1": 20, "480": 71.6 });
    expect(checks.peak.verdict.status).toBe("inadequate");
    expect(checks.continuous.verdict.status).toBe("adequate");

    const sentence = formatDischargeChecks(checks, STRINGS);
    expect(sentence).toContain(
      "Cannot deliver 61.6A per string for 1 min — published rate is 20A at 1.85 V/cell.",
    );
    expect(sentence).not.toContain("71.6A available at 1 min");
  });
});

describe("7 — no 1-minute row is no-data, never admitted on the 480-minute rate", () => {
  it("says the data does not reach 1 min while still printing the continuous figure", () => {
    const checks = checksFor({ "5": 968, "480": 78.1 });
    expect(checks.peak.verdict.status).toBe("no-data");
    expect(checks.continuous.verdict.status).toBe("adequate");

    const sentence = formatDischargeChecks(checks, STRINGS);
    expect(sentence).toContain("does not reach 1 min");
    expect(sentence).toContain("78.1A available");
  });
});

describe("8 — a weak 480-minute rate fails the continuous check", () => {
  it("names 480 min and 5 A, not the peak", () => {
    const checks = checksFor({ "1": 80, "480": 5 });
    expect(checks.peak.verdict.status).toBe("adequate");
    expect(checks.continuous.verdict.status).toBe("inadequate");

    const sentence = formatDischargeChecks(checks, STRINGS);
    expect(sentence).toContain("for 480 min — published rate is 5A");
    expect(sentence).toContain("Discharge rate meets the 123.2A peak current requirement");
  });
});

describe("9 — the per-battery resolver never divides by strings", () => {
  it("prints each verdict's own required current per battery", () => {
    const checks = evaluateDischargeChecks(
      rates({ "1": 200, "480": 100 }),
      END_VPC,
      {
        peakCurrentA: PEAK_A,
        continuousCurrentA: CONTINUOUS_A,
        dischargeTimeMinutes: DURATION_MIN,
      },
      STRINGS,
      requiredCurrentPerBattery,
    );

    const sentence = formatDischargeChecks(checks, STRINGS);
    expect(sentence).toContain("per battery: 123.2A and 23.4A");
    expect(sentence).not.toContain("per string");
  });
});

// --- EBATT-976: the data-quality replacement line -------------------------

describe("10 — generateReasoning replaces the discharge sentence when the catalogue rate is flagged", () => {
  const battery = {
    id: 1,
    manufacturer: "Fixture Co",
    model_name: "RA976-FLAGGED",
    product_range: null,
    chemistry: "VRLA" as const,
    nominal_voltage: 2,
    cell_count: 1,
    nominal_capacity_ah: 350,
    weight_kg: 29.1667,
    dimensions: { length_mm: 170, width_mm: 110, height_mm: 330 },
    design_life_years: 12,
  };
  const config = {
    cellsInSeries: 54,
    stringsInParallel: 1,
    totalUnits: 54,
    totalWeightKg: 1575,
    providedCapacityAh: 350,
    capacityMarginPercent: 9.717868,
  };
  const flag = {
    code: "catalogue_rate_exceeds_rated_capacity" as const,
    detail: "Published discharge data implies up to 756.0 Ah from a 350 Ah battery (2.16× rated) at 480 min.",
  };

  it("pushes exactly the fixed line with a flag and no discharge-check sentence", () => {
    const checks = checksFor({ "1": 200, "480": 94.5 });
    const reasons = generateReasoning(battery, config, checks, undefined, undefined, flag);
    expect(reasons).toContain(CATALOGUE_RATE_DATA_QUALITY_REASONING);
    const joined = reasons.join(" ");
    expect(joined).not.toContain("Discharge rate meets");
    expect(joined).not.toContain("Peak check:");
    expect(joined).not.toContain("Continuous check:");
    expect(reasons.filter((r) => r.includes("discharge") || r.includes("Discharge"))).toHaveLength(1);
  });

  it("keeps the existing pair sentence without a flag", () => {
    const checks = checksFor({ "1": 200, "480": 94.5 });
    const reasons = generateReasoning(battery, config, checks);
    expect(reasons).toContain(formatDischargeChecks(checks, config.stringsInParallel));
    expect(reasons).not.toContain(CATALOGUE_RATE_DATA_QUALITY_REASONING);
  });
});
