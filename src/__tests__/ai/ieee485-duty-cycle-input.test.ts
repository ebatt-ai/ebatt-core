/**
 * Unit coverage for the `calculateIEEE485` duty-cycle input module
 * (EBATT-962 Sprint 1, #3185).
 *
 * The module and its transitive imports are pure, so this file needs no
 * `server-only` mock.
 */
import { describe, expect, it } from "vitest";
import {
  buildDutyCycleForTool,
  dutyCycleEcho,
  loadProfileStepSchema,
  momentaryEventSchema,
  momentaryEventsEcho,
} from "@/lib/ai/tools/ieee485-duty-cycle-input";
import { projectStepsToCalculatorLoads } from "@/lib/project-context/calculator-hydrate";

/** T1's flattened Appendix A profile at 108 V. */
const T1_PROFILE_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0–1 min: standing load + 50 A trip" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1–479 min: standing load" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479–480 min: standing load + 100 A close" },
];

const BASE = {
  totalLoadWatts: 2500,
  autonomyMinutes: 480,
  systemVoltage: 108,
  loadType: "dc" as const,
};

describe("buildDutyCycleForTool", () => {
  it("sizes from the saved profile and does not add events on top", () => {
    const built = buildDutyCycleForTool({
      ...BASE,
      totalLoadWatts: undefined,
      loadProfileSteps: T1_PROFILE_STEPS,
      momentaryEvents: [
        { label: "ignored when a profile is present", amps: 50, startMinute: 0, durationSeconds: 60 },
      ],
    });

    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.source).toBe("profile");
    expect(built.loads).toEqual(
      projectStepsToCalculatorLoads([...T1_PROFILE_STEPS], 108),
    );
    expect(built.loads.map((l) => l.startTime)).toEqual([0, 1, 479]);
  });

  it("rejects an event with both amps and watts, or neither, without throwing", () => {
    const both = buildDutyCycleForTool({
      ...BASE,
      momentaryEvents: [
        { label: "both", amps: 10, watts: 1000, startMinute: 0, durationSeconds: 60 },
      ],
    });
    const neither = buildDutyCycleForTool({
      ...BASE,
      momentaryEvents: [
        { label: "neither", startMinute: 0, durationSeconds: 60 },
      ],
    });

    expect(both).toEqual({
      ok: false,
      error: 'Momentary load "both" must pass exactly one of amps or watts.',
    });
    expect(neither).toEqual({
      ok: false,
      error: 'Momentary load "neither" must pass exactly one of amps or watts.',
    });
  });

  it("rejects a non-positive system voltage", () => {
    expect(buildDutyCycleForTool({ ...BASE, systemVoltage: 0 })).toEqual({
      ok: false,
      error: "systemVoltage must be a positive number.",
    });
  });

  it("requires totalLoadWatts when no saved profile is supplied", () => {
    expect(
      buildDutyCycleForTool({ ...BASE, totalLoadWatts: undefined }),
    ).toEqual({
      ok: false,
      error: "totalLoadWatts is required when no saved load profile is supplied.",
    });
  });

  it("requires autonomyMinutes when no saved profile is supplied", () => {
    expect(
      buildDutyCycleForTool({ ...BASE, autonomyMinutes: undefined }),
    ).toEqual({
      ok: false,
      error: "autonomyMinutes is required when no saved load profile is supplied.",
    });
  });

  it("rejects an event that ends after the discharge, naming its label and minutes", () => {
    const built = buildDutyCycleForTool({
      ...BASE,
      momentaryEvents: [
        { label: "late event", amps: 10, startMinute: 479.5, durationSeconds: 60 },
      ],
    });

    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error).toContain('"late event"');
    expect(built.error).toContain("479.5");
    expect(built.error).toContain("480.50");
    expect(built.error).toContain("480");
    expect(built.error).toContain("never moves it");
  });

  it("places the legacy scalar pair at the end with the no-start description", () => {
    const built = buildDutyCycleForTool({
      ...BASE,
      momentaryLoadWatts: 25000,
      momentaryDurationSeconds: 60,
    });

    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.source).toBe("scalar");
    expect(built.loads).toHaveLength(2);
    expect(built.loads[1]).toMatchObject({ startTime: 479, endTime: 480 });
    expect(built.loads[1].description).toBe(
      "Momentary load (60s at end of duty cycle; no start minute given)",
    );
  });
});

describe("echo helpers", () => {
  it("rounds current to one decimal", () => {
    const echo = dutyCycleEcho([
      {
        id: 1,
        type: "dc",
        power: 2.5,
        current: 23.148148,
        startTime: 0,
        endTime: 480,
        duration: 480,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "Continuous load (full autonomy)",
      },
    ]);

    expect(echo).toEqual([
      {
        description: "Continuous load (full autonomy)",
        startTime: 0,
        endTime: 480,
        currentA: 23.1,
      },
    ]);
  });

  it("resolves watts to amps and preserves label, start minute and duration", () => {
    const echo = momentaryEventsEcho(
      [
        { label: "trip", watts: 5400, startMinute: 10, durationSeconds: 30 },
        { label: "close", amps: 100, startMinute: 479, durationSeconds: 60 },
      ],
      108,
    );

    expect(echo).toEqual([
      { label: "trip", amps: 50, startMinute: 10, durationSeconds: 30 },
      { label: "close", amps: 100, startMinute: 479, durationSeconds: 60 },
    ]);
  });

  it("returns an empty array for absent events", () => {
    expect(momentaryEventsEcho(undefined, 108)).toEqual([]);
  });
});

describe("Zod schemas", () => {
  it("parses a valid event and profile step", () => {
    expect(
      momentaryEventSchema.safeParse({
        label: "trip",
        amps: 50,
        startMinute: 0,
        durationSeconds: 60,
      }).success,
    ).toBe(true);
    expect(
      loadProfileStepSchema.safeParse({
        durationMinutes: 1,
        loadKw: 7.9002,
        label: "0–1 min",
      }).success,
    ).toBe(true);
  });

  it("rejects a negative start minute, zero duration and an empty label", () => {
    expect(
      momentaryEventSchema.safeParse({
        label: "trip",
        amps: 50,
        startMinute: -1,
        durationSeconds: 60,
      }).success,
    ).toBe(false);
    expect(
      momentaryEventSchema.safeParse({
        label: "trip",
        amps: 50,
        startMinute: 0,
        durationSeconds: 0,
      }).success,
    ).toBe(false);
    expect(
      momentaryEventSchema.safeParse({
        label: "",
        amps: 50,
        startMinute: 0,
        durationSeconds: 60,
      }).success,
    ).toBe(false);
  });

  it("rejects a profile step without a label", () => {
    expect(
      loadProfileStepSchema.safeParse({ durationMinutes: 1, loadKw: 2.5 })
        .success,
    ).toBe(false);
  });
});
