import { describe, it, expect, vi } from "vitest";

// S3-7 imports `buildDutyCyclePeriods` from `server/engine-ieee485.ts`, which
// carries `import "server-only"` and throws outside a react-server condition.
// MUST precede the imports below.
// Precedent: src/__tests__/calculations/ieee485-voltage-tables.test.ts:1-6.
vi.mock("server-only", () => ({}));

import { buildDutyCyclePeriods } from "@/lib/calculations/server/engine-ieee485";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import type { IEEE485BatteryType, LoadStep } from "@/lib/calculations/shared/types";
import { DEFAULT_EODV_VPC } from "@/lib/calculations/shared/voltage-tables";
import {
  hasAnyVoltageWindowInput,
  resolveEndOfDischargeVoltage,
  totalDurationMinutesFromLoads,
} from "@/lib/calculations/shared/voltage-window-inputs";

/** The pinned production case in wire form — 500 W / 8 h / 48 V VRLA.
 *  `power` is KILOWATTS (engine-ieee485.ts:98-107 multiplies by 1000). */
function load(overrides: Partial<LoadStep> = {}): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: 0.5,
    current: 10.416667,
    startTime: 0,
    endTime: 480,
    duration: 480,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "EBATT-441 schema test load",
    ...overrides,
  };
}

function body(extra: Record<string, unknown> = {}, loads: LoadStep[] = [load()]) {
  return {
    loads,
    batteryType: "vrla",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
    ...extra,
  };
}

/** Every issue message, joined — the superRefine reports at path [] (form
 *  level), so there is no field to key on. See schemas.ts for why. */
function messagesOf(result: ReturnType<typeof ieee485InputSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.message);
}

describe("EBATT-441 Sprint 3 — ieee485InputSchema voltage-window inputs", () => {
  // ---------------------------------------------------------------- S3-1 ---
  it("S3-1: a body with NONE of the new fields still parses, and cableVoltageDrop defaults to 0", () => {
    const result = ieee485InputSchema.safeParse(body());
    expect(result.success).toBe(true);
    // Pins that `.default(0)` on the inner object survives the .refine ->
    // .superRefine effects chain: the default is applied before effects run.
    if (result.success) expect(result.data.cableVoltageDrop).toBe(0);
  });

  // ---------------------------------------------------------------- S3-2 ---
  it.each([
    ["endOfDischargeVoltage", 1.85],
    ["equalizeVoltage", 2.4],
    ["minOperatingVoltage", 43.2],
    ["maxChargeVoltage", 56],
  ])("S3-2: %s parses when supplied alone with an admissible value", (field, value) => {
    const result = ieee485InputSchema.safeParse(body({ [field]: value }));
    expect(messagesOf(result)).toEqual([]);
    expect(result.success).toBe(true);
  });

  // ---------------------------------------------------------------- S3-3 ---
  it("S3-3: minOperatingVoltage -1 fails .positive() and cableVoltageDrop -0.1 fails .nonnegative()", () => {
    const negative = ieee485InputSchema.safeParse(body({ minOperatingVoltage: -1 }));
    expect(negative.success).toBe(false);
    if (!negative.success) {
      expect(negative.error.issues.some((i) => i.path.join(".") === "minOperatingVoltage")).toBe(true);
    }

    const drop = ieee485InputSchema.safeParse(body({ cableVoltageDrop: -0.1 }));
    expect(drop.success).toBe(false);
    if (!drop.success) {
      expect(drop.error.issues.some((i) => i.path.join(".") === "cableVoltageDrop")).toBe(true);
    }
  });

  // ---------------------------------------------------------------- S3-4 ---
  it("S3-4: EODV 1.67 V/cell on a 480-minute duty cycle is REJECTED, naming the bound and the reason", () => {
    const result = ieee485InputSchema.safeParse(body({ endOfDischargeVoltage: 1.67 }));
    expect(result.success).toBe(false);
    const joined = messagesOf(result).join(" | ");
    // ADR-019 (d):147 requires the valid range AND the reason in the message.
    expect(joined).toContain("180");
    expect(joined).toContain("480");
    expect(joined).toContain("ADR-019");
  });

  it("S3-4: the same body at 30 minutes PARSES — the 1.67 class is the short-discharge class", () => {
    const short = [load({ endTime: 30, duration: 30 })];
    const result = ieee485InputSchema.safeParse(body({ endOfDischargeVoltage: 1.67 }, short));
    expect(messagesOf(result)).toEqual([]);
    expect(result.success).toBe(true);
  });

  // --------------------------------------------------------------- S3-4b ---
  it("S3-4b: EODV 1.67 at EXACTLY 180 minutes is REJECTED — ADR-019:46 bars the class AT OR ABOVE 3 h", () => {
    // The `>=` boundary the Sprint 2 reviewer bounced the Builder over (a378baa5).
    // Pinned at the schema layer too, because this is the only layer a customer hits.
    const atBound = [load({ endTime: 180, duration: 180 })];
    const result = ieee485InputSchema.safeParse(body({ endOfDischargeVoltage: 1.67 }, atBound));
    expect(result.success).toBe(false);
    expect(messagesOf(result).join(" | ")).toContain("180");

    // ...and one minute below it is admissible, so the bound is not a blanket ban.
    const below = [load({ endTime: 179, duration: 179 })];
    expect(ieee485InputSchema.safeParse(body({ endOfDischargeVoltage: 1.67 }, below)).success).toBe(true);
  });

  // ---------------------------------------------------------------- S3-5 ---
  it("S3-5: EODV 2.80 V/cell on lithium PARSES — EODV_POLICY is an INGEST policy and must not bind this boundary", () => {
    // Spec §2.5 trap 2, guarded at the schema layer.
    const result = ieee485InputSchema.safeParse(
      body({ batteryType: "lithium", endOfDischargeVoltage: 2.8 }),
    );
    expect(messagesOf(result)).toEqual([]);
    expect(result.success).toBe(true);
  });

  // ---------------------------------------------------------------- S3-6 ---
  it("S3-6: the pre-existing endTime > startTime refine still fires — the chained superRefine did not displace it", () => {
    const inverted = [load({ startTime: 100, endTime: 50, duration: 50 })];
    const result = ieee485InputSchema.safeParse(body({}, inverted));
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.join(".") === "loads");
      expect(issue?.message).toBe("Each load's endTime must be greater than its startTime");
    }
  });

  it("S3-6: a body failing BOTH the loads refine and admissibility reports BOTH — neither effect aborts the other", () => {
    // The other direction of the same risk: Zod marks a failed inner refinement
    // `dirty`, not `aborted`, so the outer superRefine still runs.
    const inverted = [load({ startTime: 100, endTime: 50, duration: 50 })];
    const result = ieee485InputSchema.safeParse(
      body({ endOfDischargeVoltage: 1.4 }, inverted),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.join(".") === "loads")).toBe(true);
      expect(result.error.issues.some((i) => i.message.includes("outside the admissible range"))).toBe(true);
    }
  });

  // ---------------------------------------------------------------- S3-7 ---
  it("S3-7: totalDurationMinutesFromLoads equals the engine's buildDutyCyclePeriods totalDuration", () => {
    // THE DRIFT GUARD. Without it the schema can validate against one run-time
    // while Sprint 4's engine evaluates another, and the 1.67-at-3h rule
    // silently stops matching what was validated. Mixed AC/DC, overlapping, and
    // deliberately NOT in ascending endTime order.
    const loads: LoadStep[] = [
      load({ id: 1, type: "dc", startTime: 0, endTime: 240, duration: 240 }),
      load({ id: 2, type: "ac", startTime: 60, endTime: 615, duration: 555, inverterEfficiency: 0.92 }),
      load({ id: 3, type: "dc", startTime: 30, endTime: 90, duration: 60 }),
    ];
    const engine = buildDutyCyclePeriods(loads, "vrla", 48);
    expect(totalDurationMinutesFromLoads(loads)).toBe(engine.totalDuration);
    // Liveness: an equality that is 0 === 0 would prove nothing.
    expect(engine.totalDuration).toBe(615);
  });

  // ---------------------------------------------------------------- S3-8 ---
  it("S3-8: hasAnyVoltageWindowInput is the gate — true for each of the four voltages, false for cableVoltageDrop alone", () => {
    expect(hasAnyVoltageWindowInput({ endOfDischargeVoltage: 1.85 })).toBe(true);
    expect(hasAnyVoltageWindowInput({ equalizeVoltage: 2.4 })).toBe(true);
    expect(hasAnyVoltageWindowInput({ minOperatingVoltage: 43.2 })).toBe(true);
    expect(hasAnyVoltageWindowInput({ maxChargeVoltage: 56 })).toBe(true);

    expect(hasAnyVoltageWindowInput({})).toBe(false);
    // `.default(0)` means cableVoltageDrop is ALWAYS present; if it opened the
    // gate, every legacy request would take the new path.
    expect(hasAnyVoltageWindowInput({ cableVoltageDrop: 0 })).toBe(false);
    expect(hasAnyVoltageWindowInput({ cableVoltageDrop: 1.2 })).toBe(false);
    // The exact shape Sprint 4's route will hand over for every legacy request.
    // This is the pre-positioned regression guard for the spec §7.4 exact-array pins.
    expect(
      hasAnyVoltageWindowInput({
        endOfDischargeVoltage: undefined,
        equalizeVoltage: undefined,
        minOperatingVoltage: undefined,
        maxChargeVoltage: undefined,
        cableVoltageDrop: 0,
      }),
    ).toBe(false);
    expect(hasAnyVoltageWindowInput(null)).toBe(false);
    expect(hasAnyVoltageWindowInput(undefined)).toBe(false);
  });

  // ---------------------------------------------------------------- S3-9 ---
  it.each<IEEE485BatteryType>(["vrla", "vla", "nicad", "lithium"])(
    "S3-9: resolveEndOfDischargeVoltage returns DEFAULT_EODV_VPC.%s when omitted, and the supplied value when given",
    (batteryType) => {
      expect(resolveEndOfDischargeVoltage(batteryType, undefined)).toBe(DEFAULT_EODV_VPC[batteryType]);
      expect(resolveEndOfDischargeVoltage(batteryType, 1.9)).toBe(1.9);
    },
  );

  // --------------------------------------------------------------- S3-10 ---
  it("S3-10: the superRefine DELEGATES to checkVoltageInputsAdmissible rather than re-implementing a subset", () => {
    // Two branches a hand-rolled subset would miss. If either passes, the
    // schema is not calling the shipped Sprint 2 function.
    const belowFloat = ieee485InputSchema.safeParse(body({ equalizeVoltage: 2.0 }));
    expect(belowFloat.success).toBe(false);
    expect(messagesOf(belowFloat).join(" | ")).toContain("below the 2.25 V/cell float voltage");

    const belowBounds = ieee485InputSchema.safeParse(body({ endOfDischargeVoltage: 1.4 }));
    expect(belowBounds.success).toBe(false);
    expect(messagesOf(belowBounds).join(" | ")).toContain("outside the admissible range");
  });
});
