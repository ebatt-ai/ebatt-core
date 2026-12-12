/**
 * Unit coverage for the deterministic IEEE 485 duty-cycle converter
 * (EBATT-396 Sprint 1, spec §5-Sprint-1, plan §7 — #502).
 *
 * The module under test imports only ./types (type-only) and
 * ./load-power-conversion, neither of which imports "server-only", so this
 * file deliberately has NO vi.mock("server-only") unlike most tests here.
 */
import { describe, expect, it } from "vitest";
import {
  buildDutyCycleFromSummary,
  type DutyCycleSummary,
} from "@/lib/calculations/shared/duty-cycle-builder";

/** Reporter scenario baseline (#502): 1500 W for 480 min at 110 V. */
const BASE_SUMMARY: DutyCycleSummary = {
  totalLoadWatts: 1500,
  autonomyMinutes: 480,
  systemVoltage: 110,
};

describe("buildDutyCycleFromSummary", () => {
  it("should emit exactly one step spanning the full autonomy when no momentary load is given", () => {
    const steps = buildDutyCycleFromSummary(BASE_SUMMARY);

    expect(steps).toHaveLength(1);
    expect(steps[0].id).toBe(1);
    expect(steps[0].startTime).toBe(0);
    expect(steps[0].endTime).toBe(480);
    expect(steps[0].duration).toBe(480);
    expect(steps[0].description).toBe("Continuous load (full autonomy)");
  });

  it("should express power in kilowatts and current in amps for the continuous step", () => {
    const steps = buildDutyCycleFromSummary(BASE_SUMMARY);

    expect(steps[0].power).toBe(1.5);
    expect(steps[0].current).toBeCloseTo(1500 / 110, 6);
  });

  it("should place a 60s momentary load at the end of a 480 minute discharge", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      momentaryLoadWatts: 25000,
      momentaryDurationSeconds: 60,
    });

    expect(steps).toHaveLength(2);
    expect(steps[1].id).toBe(2);
    expect(steps[1].startTime).toBe(479);
    expect(steps[1].endTime).toBe(480);
    expect(steps[1].duration).toBe(1);
    expect(steps[1].power).toBe(25);
    expect(steps[1].current).toBeCloseTo(25000 / 110, 6);
    expect(steps[1].description).toBe(
      "Momentary load (60s at end of duty cycle; no start minute given)",
    );
  });

  it("should end the momentary step exactly at the autonomy limit with no overshoot", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      autonomyMinutes: 240,
      momentaryLoadWatts: 8000,
      momentaryDurationSeconds: 90,
    });

    expect(steps[1].endTime).toBe(240);
    expect(steps[1].startTime).toBe(238.5);
    expect(steps[1].duration).toBe(1.5);
    expect(steps[1].endTime).toBe(steps[0].endTime);
  });

  it("should clamp the momentary start time to zero when the pulse outlasts the autonomy", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      autonomyMinutes: 5,
      momentaryLoadWatts: 8000,
      momentaryDurationSeconds: 600,
    });

    expect(steps[1].startTime).toBe(0);
    expect(steps[1].endTime).toBe(5);
    expect(steps[1].duration).toBe(5);
  });

  it("should emit no momentary step when the pulse has watts but no duration", () => {
    const withZeroDuration = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      momentaryLoadWatts: 25000,
      momentaryDurationSeconds: 0,
    });
    const withAbsentDuration = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      momentaryLoadWatts: 25000,
    });

    expect(withZeroDuration).toHaveLength(1);
    expect(withAbsentDuration).toHaveLength(1);
  });

  it("should return an empty duty cycle for non-positive or non-finite autonomy and voltage", () => {
    const invalidAutonomy = [0, -30, Number.NaN, Number.POSITIVE_INFINITY];
    for (const autonomyMinutes of invalidAutonomy) {
      expect(buildDutyCycleFromSummary({ ...BASE_SUMMARY, autonomyMinutes })).toEqual([]);
    }

    const invalidVoltage = [0, -110, Number.NaN, Number.POSITIVE_INFINITY];
    for (const systemVoltage of invalidVoltage) {
      expect(buildDutyCycleFromSummary({ ...BASE_SUMMARY, systemVoltage })).toEqual([]);
    }
  });

  it("should apply AC correction defaults for ac loads and unity factors for dc loads", () => {
    const acSteps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      loadType: "ac",
      momentaryLoadWatts: 25000,
      momentaryDurationSeconds: 60,
    });
    const dcSteps = buildDutyCycleFromSummary({ ...BASE_SUMMARY, loadType: "dc" });
    const defaultSteps = buildDutyCycleFromSummary(BASE_SUMMARY);

    for (const step of acSteps) {
      expect(step.type).toBe("ac");
      expect(step.powerFactor).toBe(0.85);
      expect(step.inverterEfficiency).toBe(0.92);
    }
    expect(dcSteps[0].type).toBe("dc");
    expect(dcSteps[0].powerFactor).toBe(1);
    expect(dcSteps[0].inverterEfficiency).toBe(1);
    expect(defaultSteps[0].type).toBe("dc");
    expect(defaultSteps[0].powerFactor).toBe(1);
    expect(defaultSteps[0].inverterEfficiency).toBe(1);
  });
});

describe("buildDutyCycleFromSummary — multi-event momentary loads (#3185)", () => {
  const T1_SUMMARY: DutyCycleSummary = {
    totalLoadWatts: 2500,
    autonomyMinutes: 480,
    systemVoltage: 108,
    loadType: "dc",
    momentaryEvents: [
      { label: "50 A trip", amps: 50, startMinute: 0, durationSeconds: 60 },
      { label: "100 A close", amps: 100, startMinute: 479, durationSeconds: 60 },
    ],
  };

  it("should place each event at its own start minute, in array order", () => {
    const steps = buildDutyCycleFromSummary(T1_SUMMARY);

    expect(steps).toHaveLength(3);
    expect(steps.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(steps.map((s) => s.startTime)).toEqual([0, 0, 479]);
    expect(steps.map((s) => s.endTime)).toEqual([480, 1, 480]);
    expect(steps[0].power).toBe(2.5);
    expect(steps[1].power).toBe(5.4);
    expect(steps[2].power).toBe(10.8);
    expect(steps[1].current).toBeCloseTo(50, 6);
    expect(steps[2].current).toBeCloseTo(100, 6);
    expect(steps[1].description).toBe(
      "Momentary load — 50 A trip (60s at minute 0)",
    );
    expect(steps[2].description).toBe(
      "Momentary load — 100 A close (60s at minute 479)",
    );
  });

  it("should keep overlapping events as separate rows, never merge them", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      momentaryEvents: [
        { label: "first", amps: 10, startMinute: 0, durationSeconds: 120 },
        { label: "second", amps: 20, startMinute: 1, durationSeconds: 120 },
      ],
    });

    expect(steps).toHaveLength(3);
    expect(steps[1]).toMatchObject({ startTime: 0, endTime: 2, duration: 2 });
    expect(steps[2]).toMatchObject({ startTime: 1, endTime: 3, duration: 2 });
  });

  it("should return an empty cycle when an event ends after the autonomy", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      autonomyMinutes: 480,
      momentaryEvents: [
        { label: "late start", amps: 10, startMinute: 479, durationSeconds: 90 },
      ],
    });

    expect(steps).toEqual([]);
  });

  it("should accept an event that ends exactly at the autonomy", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      momentaryEvents: [
        { label: "exact", amps: 10, startMinute: 479, durationSeconds: 60 },
      ],
    });

    expect(steps).toHaveLength(2);
    expect(steps[1]).toMatchObject({ startTime: 479, endTime: 480 });
  });

  it("should append the legacy scalar as one additional event, never silently dropping it", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      momentaryEvents: [
        { label: "stated", amps: 10, startMinute: 0, durationSeconds: 60 },
      ],
      momentaryLoadWatts: 25000,
      momentaryDurationSeconds: 60,
    });

    expect(steps).toHaveLength(3);
    expect(steps[1].description).toBe(
      "Momentary load — stated (60s at minute 0)",
    );
    expect(steps[2]).toMatchObject({ startTime: 479, endTime: 480 });
    expect(steps[2].description).toBe(
      "Momentary load (60s at end of duty cycle; no start minute given)",
    );
  });

  it("should apply AC correction factors to event rows", () => {
    const steps = buildDutyCycleFromSummary({
      ...BASE_SUMMARY,
      loadType: "ac",
      momentaryEvents: [
        { label: "ac event", watts: 5000, startMinute: 10, durationSeconds: 30 },
      ],
    });

    expect(steps[1]).toMatchObject({
      type: "ac",
      powerFactor: 0.85,
      inverterEfficiency: 0.92,
      startTime: 10,
      endTime: 10.5,
      power: 5,
    });
  });
});
