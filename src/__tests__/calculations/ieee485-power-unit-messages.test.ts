/**
 * EBATT-BUGFIX-769 — the IEEE 485 schema names kVA, not kW, for an AC load.
 *
 * The engine reads an AC load's `power` as APPARENT power (kVA) and applies
 * `powerFactor` and `inverterEfficiency` itself; a DC load's `power` is kW. The
 * schema's `.describe()` text and both #769 superRefine messages must say so.
 *
 * Every case runs the REAL `ieee485InputSchema`; nothing is mocked. No case body
 * supplies any of the four voltage-window inputs, so the ADR-019 block never adds
 * issues and the exact `issues.length` assertions mean what they say. The values
 * (1000, 4.8) are implausible under the other unit reading, per the issue's note.
 */
import type { z } from "zod";
import { describe, expect, it } from "vitest";

import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";

type Fields = Record<string, unknown>;

/** Base load omits `current` so the ceiling cases reach no disagreement check. */
function makeBody(load: Fields): Fields {
  return {
    loads: [
      {
        id: 1,
        startTime: 0,
        endTime: 60,
        duration: 60,
        description: "",
        ...load,
      },
    ],
    batteryType: "vrla",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
  };
}

function expectReject(body: Fields): z.core.$ZodIssue[] {
  const result = ieee485InputSchema.safeParse(body);
  if (result.success) {
    throw new Error("expected reject, but the schema accepted the payload");
  }
  return result.error.issues;
}

/** Exactly one issue, at `path`; returns its message. */
function onlyMessageAt(body: Fields, path: string): string {
  const issues = expectReject(body);
  expect(issues).toHaveLength(1);
  expect(issues[0].path.join(".")).toBe(path);
  return issues[0].message;
}

describe("IEEE 485 power unit wording: kVA for AC, kW for DC (#769)", () => {
  it("1: an AC load over the ceiling is told its power is kVA, not kW", () => {
    // derived = 1000 * 0.9 * 1000 / (48 * 0.92) = 20380.43 A > 20000 A
    const message = onlyMessageAt(
      makeBody({ type: "ac", power: 1000, powerFactor: 0.9, inverterEfficiency: 0.92 }),
      "loads.0.power",
    );
    expect(message).toContain("kVA");
    expect(message).not.toContain("kW");
    expect(message).toContain("not watts");
    expect(message).toContain("20000");
    expect(message).toContain("20380 A");
  });

  it("2: a DC load over the ceiling keeps today's kW message byte for byte", () => {
    const message = onlyMessageAt(makeBody({ type: "dc", power: 1000 }), "loads.0.power");
    expect(message).toBe(
      "Load 1: power 1000 implies 20833 A at 48 V, above the 20000 A ceiling. " +
        "`power` is KILOWATTS (kW), not watts.",
    );
    expect(message).not.toContain("kVA");
  });

  it("3: an AC load disagreeing with `current` is told its power is kVA, not kW", () => {
    // derived = 4.8 * 1 * 1000 / (48 * 1) = 100 A vs current 1 A => 100x
    const message = onlyMessageAt(
      makeBody({ type: "ac", power: 4.8, powerFactor: 1, inverterEfficiency: 1, current: 1 }),
      "loads.0.current",
    );
    expect(message).toContain("4.8 kVA");
    expect(message).toContain("kVA");
    expect(message).not.toContain("kW");
    expect(message).toContain("not watts");
    expect(message).toContain("100x");
  });

  it("4: a DC load disagreeing with `current` keeps today's kW message byte for byte", () => {
    const message = onlyMessageAt(
      makeBody({ type: "dc", power: 4.8, current: 1 }),
      "loads.0.current",
    );
    expect(message).toBe(
      "Load 1: `power` of 4.8 kW implies 100.00 A at 48 V, but `current` is 1 A " +
        "— a 100x disagreement. `power` is KILOWATTS (kW): a 500 W load is 0.5, not 500.",
    );
    expect(message).not.toContain("kVA");
  });

  it("5: the `power` description names kW for dc, kVA for ac, and never watts", () => {
    const description = ieee485InputSchema.shape.loads.element.shape.power.description;
    expect(typeof description).toBe("string");
    for (const needle of [
      "kW",
      "kVA",
      '"dc"',
      '"ac"',
      "powerFactor",
      "inverterEfficiency",
      "watts",
    ]) {
      expect(description).toContain(needle);
    }
  });
});
