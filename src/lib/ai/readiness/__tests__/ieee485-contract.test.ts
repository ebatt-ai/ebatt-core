/**
 * EBATT-923 Sprint 2, cases 9–15: the IEEE 485 contract's defaults, sources,
 * ranges, record paths, runtime freezing and stable entry order.
 *
 * `sizing.ts` reaches `BATTERY_SPECS`, which imports "server-only", so the
 * module is stubbed exactly as the other readiness tests do.
 */
vi.mock("server-only", () => ({}));

import { describe, expect, it, vi } from "vitest";

import {
  CHEMISTRY_ENTRY,
  COMMON_ENTRIES,
  IEEE485_CONTRACT,
} from "@/lib/ai/readiness/contracts/sizing";
import type { ContractContext, ContractEntry } from "@/lib/ai/readiness/types";
import type { RequirementField } from "@/lib/project-context/types";
import type { IEEE485BatteryType } from "@/lib/calculations/shared/types";

const ctxFor = (batteryType: IEEE485BatteryType): ContractContext => ({
  method: "ieee485",
  batteryType,
  systemVoltage: 110,
});

const entryOf = (key: string): ContractEntry => {
  const entry = IEEE485_CONTRACT.entries.find((candidate) => candidate.key === key);
  if (!entry) throw new Error(`missing contract entry: ${key}`);
  return entry;
};

/** The 13 fields a requirements record can hold (8 direct + 5 sizing). */
const REQUIREMENT_FIELDS: readonly (RequirementField | "ieee485")[] = [
  "application",
  "systemVoltageV",
  "backupTimeMinutes",
  "temperatureRangeC",
  "chemistryPreference",
  "loadProfile",
  "standards",
  "redundancy",
  "agingFactor",
  "endOfDischargeVpc",
  "designMarginFactor",
  "designLifeYears",
  "sizingTemperatureC",
  "ieee485",
];

const PINNED_ORDER = [
  "loads",
  "autonomyMinutes",
  "batteryType",
  "temperature",
  "systemVoltage",
  "designMargin",
  "agingFactor",
  "endOfDischargeVoltage",
  "equalizeVoltage",
  "minOperatingVoltage",
  "maxChargeVoltage",
  "cableVoltageDrop",
  "batteryId",
  "lithium",
];

describe("IEEE 485 contract defaults, ranges and order (EBATT-923)", () => {
  it("9: resolves the lead defaults and the NiCd end-of-discharge default", () => {
    for (const type of ["vrla", "vla", "nicad"] as const) {
      expect(entryOf("designMargin").defaultValue?.(ctxFor(type))).toBe(1.15);
    }
    expect(entryOf("agingFactor").defaultValue?.(ctxFor("vrla"))).toBe(1.25);
    expect(entryOf("agingFactor").defaultValue?.(ctxFor("vla"))).toBe(1.25);
    expect(entryOf("agingFactor").defaultValue?.(ctxFor("nicad"))).toBe(1.2);
    expect(entryOf("endOfDischargeVoltage").defaultValue?.(ctxFor("vrla"))).toBe(1.85);
    expect(entryOf("endOfDischargeVoltage").defaultValue?.(ctxFor("vla"))).toBe(1.85);
    expect(entryOf("endOfDischargeVoltage").defaultValue?.(ctxFor("nicad"))).toBe(1.0);
  });

  it("10: names the ADR, config table and IEEE clause behind each default", () => {
    expect(entryOf("endOfDischargeVoltage").defaultSource?.(ctxFor("vrla"))).toContain(
      "ADR-019",
    );
    expect(entryOf("agingFactor").defaultSource?.(ctxFor("vrla"))).toContain(
      "battery-specs.ts",
    );
    expect(entryOf("designMargin").defaultSource?.(ctxFor("vrla"))).toContain(
      "IEEE 485",
    );
  });

  it("11: reports each engine's admissible band", () => {
    expect(entryOf("temperature").range(ctxFor("vrla"))).toEqual({ min: -40, max: 60 });
    expect(entryOf("systemVoltage").range(ctxFor("vrla"))).toEqual({
      min: 12,
      max: 1000,
    });
    expect(entryOf("endOfDischargeVoltage").range(ctxFor("vrla"))).toEqual({
      min: 1.6,
      max: 2.0,
    });
    expect(entryOf("endOfDischargeVoltage").range(ctxFor("nicad"))).toEqual({
      min: 0.8,
      max: 1.15,
    });
    expect(entryOf("designMargin").range(ctxFor("vrla"))).toEqual({ min: 1, max: 2 });
  });

  it("12: every recordPath field is a RequirementField or the ieee485 path", () => {
    for (const entry of IEEE485_CONTRACT.entries) {
      for (const path of entry.recordPaths) {
        expect(REQUIREMENT_FIELDS).toContain(path.field);
      }
    }
  });

  it("13: freezes the contract, its entries, notAsked and the chemistry entry", () => {
    expect(Object.isFrozen(IEEE485_CONTRACT)).toBe(true);
    expect(Object.isFrozen(IEEE485_CONTRACT.entries)).toBe(true);
    expect(Object.isFrozen(IEEE485_CONTRACT.notAsked)).toBe(true);
    expect(Object.isFrozen(CHEMISTRY_ENTRY)).toBe(true);
    for (const entry of COMMON_ENTRIES) {
      expect(Object.isFrozen(entry)).toBe(true);
    }
  });

  it("14: a second read does not mutate the entries array", () => {
    const before = COMMON_ENTRIES.map((entry) => entry.key);
    for (const entry of COMMON_ENTRIES) {
      expect(entry.question.length).toBeGreaterThan(0);
      entry.range(ctxFor("vrla"));
    }
    const after = COMMON_ENTRIES.map((entry) => entry.key);

    expect(after).toEqual(before);
    expect(() =>
      (COMMON_ENTRIES as unknown as ContractEntry[]).push(CHEMISTRY_ENTRY),
    ).toThrow(TypeError);
  });

  it("15: reads the same 14-key order on every read", () => {
    const first = IEEE485_CONTRACT.entries.map((entry) => entry.key);
    const second = IEEE485_CONTRACT.entries.map((entry) => entry.key);

    expect(second).toEqual(first);
    expect(first).toEqual(PINNED_ORDER);
  });
});
