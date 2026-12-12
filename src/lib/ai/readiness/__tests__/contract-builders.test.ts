/**
 * EBATT-923 Sprint 1: the contract vocabulary's entry builders and range constants.
 * Data only — no engine, no record, no route.
 */
import { describe, expect, it } from "vitest";

import {
  FRACTION_RANGE,
  MULTIPLIER_RANGE,
  SYSTEM_VOLTAGE_RANGE,
  TEMPERATURE_RANGE,
  defaultable,
  noRange,
  optional,
  required,
  type Seed,
  typeOf,
} from "@/lib/ai/readiness/contracts/builders";
import type { ContractContext } from "@/lib/ai/readiness/types";

const CONTEXT: ContractContext = {
  method: "ieee485",
  batteryType: "vla",
  systemVoltage: 110,
};

const SEED: Seed = {
  key: "temperature",
  schemaKey: "temperature",
  recordPaths: [{ field: "temperatureRangeC", pick: "min" }],
  unit: "°C",
  range: () => TEMPERATURE_RANGE,
  question: "What is the minimum site temperature?",
};

describe("contract entry builders (EBATT-923)", () => {
  it("should give required and optional entries no default fields", () => {
    const requiredEntry = required(SEED);
    const optionalEntry = optional(SEED);

    expect(requiredEntry.kind).toBe("required");
    expect(optionalEntry.kind).toBe("optional");
    expect(requiredEntry).not.toHaveProperty("defaultValue");
    expect(requiredEntry).not.toHaveProperty("defaultSource");
    expect(optionalEntry).not.toHaveProperty("defaultValue");
    expect(optionalEntry).not.toHaveProperty("defaultSource");
  });

  it("should give a defaultable entry both a default value and its source", () => {
    const entry = defaultable(
      SEED,
      () => -20,
      () => "ADR-016",
    );

    expect(entry.kind).toBe("defaultable");
    expect(entry.defaultValue?.(CONTEXT)).toBe(-20);
    expect(entry.defaultSource?.(CONTEXT)).toBe("ADR-016");
  });

  it("should return the context's battery type, falling back to vrla only when null", () => {
    expect(typeOf(CONTEXT)).toBe("vla");
    expect(typeOf({ ...CONTEXT, batteryType: "nicad" })).toBe("nicad");
    expect(typeOf({ ...CONTEXT, batteryType: "lithium" })).toBe("lithium");
    expect(typeOf({ ...CONTEXT, batteryType: null })).toBe("vrla");
  });

  it("should return null from noRange", () => {
    expect(noRange()).toBeNull();
  });

  it("should pin the four range constants by value", () => {
    expect(TEMPERATURE_RANGE).toEqual({ min: -40, max: 60 });
    expect(SYSTEM_VOLTAGE_RANGE).toEqual({ min: 12, max: 1000 });
    expect(MULTIPLIER_RANGE).toEqual({ min: 1, max: 2 });
    expect(FRACTION_RANGE).toEqual({ min: 0, max: 1 });
  });

  it("should freeze the four range constants at runtime", () => {
    expect(Object.isFrozen(TEMPERATURE_RANGE)).toBe(true);
    expect(Object.isFrozen(SYSTEM_VOLTAGE_RANGE)).toBe(true);
    expect(Object.isFrozen(MULTIPLIER_RANGE)).toBe(true);
    expect(Object.isFrozen(FRACTION_RANGE)).toBe(true);
  });

  it("should reject a Seed that carries kind or the default fields at the type level", () => {
    // @ts-expect-error Seed omits `kind`
    const withKind: Seed = { ...SEED, kind: "required" };
    // @ts-expect-error Seed omits `defaultValue`
    const withDefaultValue: Seed = { ...SEED, defaultValue: () => 1 };
    // @ts-expect-error Seed omits `defaultSource`
    const withDefaultSource: Seed = { ...SEED, defaultSource: () => "ADR-016" };

    expect(withKind.key).toBe("temperature");
    expect(withDefaultValue.key).toBe("temperature");
    expect(withDefaultSource.key).toBe("temperature");
  });
});
