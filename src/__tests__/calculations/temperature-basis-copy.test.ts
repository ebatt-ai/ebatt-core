/**
 * EBATT-787 Sprint 2 — the client-safe copy for the sizing temperature's basis and
 * for `chargeVoltageCompensation` (spec §5 Sprint 2 cases 1-4, plan cases 4b/4c).
 *
 * Every expected sentence is a literal here, never built from the module's own
 * constants, so a copy change has to move this file too.
 */
import { describe, it, expect } from "vitest";
import {
  describeChargeVoltageCompensation,
  readChargeVoltageCompensation,
} from "@/lib/calculations/shared/temperature-basis-copy";
import {
  evaluateChargeVoltageCompensation,
  type ChargeVoltageCompensation,
} from "@/lib/calculations/shared/temperature-compensation";

/** Spec §4.4: VRLA at 5 °C, equalize 2.35, maximum 56.4 (24 cells). */
const BREACH: ChargeVoltageCompensation = {
  kind: "compensated",
  temperatureC: 5,
  referenceTemperatureC: 25,
  tempcoVPerCellPerC: -0.003,
  floatVpcAtReference: 2.25,
  floatVpc: 2.31,
  equalizeVpcAtReference: 2.35,
  equalizeVpc: 2.41,
  upperBoundAtTemperature: {
    satisfied: false,
    stringVoltage: 57.84,
    limitVoltage: 56.4,
    marginVolts: -1.44,
    message:
      "24 cells at 2.41 V/cell equalizing give 57.84 V against a maximum of 56.4 V (ADR-019 (c)).",
  },
};

const NO_EQUALIZE: ChargeVoltageCompensation = {
  ...BREACH,
  equalizeVpcAtReference: null,
  equalizeVpc: null,
  upperBoundAtTemperature: null,
};

describe("EBATT-787 — describeChargeVoltageCompensation", () => {
  it("1. should return three sentences for the §4.4 breach example", () => {
    const sentences = describeChargeVoltageCompensation(BREACH);
    expect(sentences).toHaveLength(3);
    expect(sentences[0]).toBe(
      "Float 2.31 V/cell at 5 °C (2.25 V/cell at 25 °C, -3 mV/cell/°C, ADR-019 (b.2)).",
    );
    expect(sentences[1]).toBe("Equalize 2.41 V/cell at 5 °C (2.35 V/cell at 25 °C).");
    expect(sentences[2]).toBe(
      "At 5 °C: 24 cells at 2.41 V/cell equalizing give 57.84 V against a maximum of " +
        "56.4 V (ADR-019 (c)). Above the maximum; the cell count was not changed.",
    );
  });

  it("1b. should say 'Within the maximum.' when the cold bound is satisfied", () => {
    const within: ChargeVoltageCompensation = {
      ...BREACH,
      upperBoundAtTemperature: { ...BREACH.upperBoundAtTemperature!, satisfied: true },
    };
    expect(describeChargeVoltageCompensation(within)[2]).toMatch(/ Within the maximum\.$/);
  });

  it("2. should return two sentences when no equalize was entered", () => {
    expect(describeChargeVoltageCompensation(NO_EQUALIZE)).toEqual([
      "Float 2.31 V/cell at 5 °C (2.25 V/cell at 25 °C, -3 mV/cell/°C, ADR-019 (b.2)).",
      "Equalize not reported: no equalizing voltage was entered.",
    ]);
  });

  it("3. should return exactly [reason] for not-modelled", () => {
    const reason = "Not compensated for this chemistry.";
    expect(
      describeChargeVoltageCompensation({ kind: "not-modelled", temperatureC: 5, reason }),
    ).toEqual([reason]);
  });

  it("4c. should print the real engine module's lithium reason, which says 'not boosted'", () => {
    const lithium = evaluateChargeVoltageCompensation({
      batteryType: "lithium",
      temperatureC: 5,
      window: null,
    });
    if (lithium.kind !== "not-modelled") throw new Error("lithium must be not-modelled");
    const sentences = describeChargeVoltageCompensation(lithium);
    expect(sentences).toEqual([lithium.reason]);
    expect(sentences[0]).toContain("not boosted");
  });
});

describe("EBATT-787 — readChargeVoltageCompensation", () => {
  it("4. should return null for null, undefined and a result without the key", () => {
    expect(readChargeVoltageCompensation(null)).toBeNull();
    expect(readChargeVoltageCompensation(undefined)).toBeNull();
    expect(readChargeVoltageCompensation({})).toBeNull();
  });

  it("4b. should return null for a stored field without the declared shape", () => {
    const stored = (value: unknown) =>
      ({ chargeVoltageCompensation: value }) as Parameters<
        typeof readChargeVoltageCompensation
      >[0];
    expect(readChargeVoltageCompensation(stored({ kind: "bogus" }))).toBeNull();
    expect(readChargeVoltageCompensation(stored({ ...BREACH, floatVpc: "2.31" }))).toBeNull();
    expect(
      readChargeVoltageCompensation(stored({ ...BREACH, equalizeVpc: undefined })),
    ).toBeNull();
    expect(
      readChargeVoltageCompensation(
        stored({ ...BREACH, upperBoundAtTemperature: { satisfied: "no", message: "x" } }),
      ),
    ).toBeNull();
    expect(
      readChargeVoltageCompensation(stored({ kind: "not-modelled", temperatureC: 5 })),
    ).toBeNull();
    expect(readChargeVoltageCompensation(stored("compensated"))).toBeNull();
  });

  it("4b. should return a well-formed field unchanged", () => {
    expect(readChargeVoltageCompensation({ chargeVoltageCompensation: BREACH })).toBe(BREACH);
    expect(readChargeVoltageCompensation({ chargeVoltageCompensation: NO_EQUALIZE })).toBe(
      NO_EQUALIZE,
    );
    const notModelled: ChargeVoltageCompensation = {
      kind: "not-modelled",
      temperatureC: 5,
      reason: "r",
    };
    expect(readChargeVoltageCompensation({ chargeVoltageCompensation: notModelled })).toBe(
      notModelled,
    );
  });
});
