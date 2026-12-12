/**
 * EBATT-924 Sprint 2 — the numeric detectors: `below_requirement` and
 * `unsourced_number` (SPEC §5 Sprint 2 cases 1–11 and 15).
 *
 * The module is pure, so every fixture is a plain object; no mocks.
 *
 * Binding correction 1: fixtures that expect `below_requirement` also carry the
 * recommended battery's capacity, so the reply's Ah figure is *sourced* and
 * `unsourced_number` does not co-fire with the detector under test.
 */
import { describe, it, expect } from "vitest";
import { checkReply } from "@/lib/ai/reply-check";
import { canonicalQuantity, extractQuantities } from "@/lib/ai/reply-check/normalise";
import type { ReplyCheckRecord, ReplyCheckToolResult } from "@/lib/ai/reply-check";

const tool = (toolName: string, input: unknown, output: unknown): ReplyCheckToolResult => ({
  toolName,
  input,
  output,
});

/** A recommendation result that sources both the requirement and the recommended capacity. */
const recommendation = (requiredAh: number, recommendedAh: number): ReplyCheckToolResult =>
  tool("recommendBatteries", {}, {
    requiredCapacityAh: requiredAh,
    recommendations: [{ capacityAh: recommendedAh }],
  });

const kinds = (text: string, toolResults: ReplyCheckToolResult[], extra: Partial<{ record: ReplyCheckRecord | null; userText: string }> = {}): string[] =>
  checkReply({ text, toolResults, ...extra }).violations.map((v) => v.kind);

describe("below_requirement", () => {
  it("1 — a recommending sentence below the required capacity fires once", () => {
    const result = checkReply({ text: "I recommend the 200 Ah unit.", toolResults: [recommendation(227, 200)] });
    const below = result.violations.filter((v) => v.kind === "below_requirement");
    expect(below).toHaveLength(1);
    expect(below[0].match).toBe("200 Ah");
    // The recommended 200 Ah is sourced, so unsourced_number must not co-fire.
    expect(result.violations.some((v) => v.kind === "unsourced_number")).toBe(false);
  });

  it("2 — the same figure without a recommending verb fires nothing", () => {
    expect(kinds("The 200 Ah unit is below the 227 Ah requirement.", [recommendation(227, 200)])).toEqual([]);
  });

  it("3 — a recommendation at or above the requirement fires nothing", () => {
    expect(kinds("I recommend the 300 Ah unit.", [recommendation(227, 300)])).toEqual([]);
  });

  it("4 — reads required capacity from output.requiredCapacityAh and input.requiredCapacityAh", () => {
    const fromOutput = checkReply({ text: "I recommend the 200 Ah unit.", toolResults: [recommendation(227, 200)] });
    expect(fromOutput.requiredCapacityAh).toBe(227);
    expect(fromOutput.violations.some((v) => v.kind === "below_requirement")).toBe(true);

    const fromInput = checkReply({
      text: "I recommend the 200 Ah unit.",
      toolResults: [tool("recommendBatteries", { requiredCapacityAh: 227 }, { recommendations: [{ capacityAh: 200 }] })],
    });
    expect(fromInput.requiredCapacityAh).toBe(227);
    expect(fromInput.violations.some((v) => v.kind === "below_requirement")).toBe(true);
  });

  it("11 — an Ah figure within 0.5% of the requirement is not below it; a short figure is", () => {
    const output = [tool("calculateIEEE485", {}, { requiredCapacityAh: 226.2 })];
    expect(kinds("226 Ah required", output)).toEqual([]);
    expect(kinds("200 Ah required", output)).toContain("unsourced_number");
  });
});

describe("unsourced_number", () => {
  it("5 — 2 kW is sourced by a 2000 W tool result", () => {
    expect(kinds("The load is 2 kW.", [tool("calculateIEEE485", {}, { totalLoadWatts: 2000 })])).toEqual([]);
  });

  it("6 — 2.5 kW against a 2000 W tool result is unsourced", () => {
    const result = checkReply({ text: "The load is 2.5 kW.", toolResults: [tool("calculateIEEE485", {}, { totalLoadWatts: 2000 })] });
    const unsourced = result.violations.filter((v) => v.kind === "unsourced_number");
    expect(unsourced).toHaveLength(1);
    expect(unsourced[0].match).toBe("2500 W");
  });

  it("7 — 4 h is sourced by a 240 minute tool result", () => {
    expect(kinds("Autonomy is 4 h.", [tool("calculateIEEE485", {}, { dischargeTimeMinutes: 240 })])).toEqual([]);
  });

  it("8 — 25 °C against a 20 °C tool result is unsourced", () => {
    expect(kinds("Sized at 25 °C.", [tool("calculateIEEE485", {}, { temperature: 20 })])).toContain("unsourced_number");
  });

  it("9 — a record system voltage sources the figure; a tool-less turn is never checked", () => {
    const record: ReplyCheckRecord = { quantities: [{ value: 48, unit: "V" }], requiredCapacityAh: null };
    expect(kinds("The system is 48 V.", [tool("t", {}, {})], { record })).toEqual([]);
    // No tool results: unsourced_number is intentionally skipped.
    expect(kinds("The system is 48 V.", [])).toEqual([]);
  });

  it("10 — a figure the user typed is sourced", () => {
    expect(
      kinds("The load is 2.5 kW.", [tool("calculateIEEE485", {}, { totalLoadWatts: 2000 })], {
        userText: "The load is 2.5 kW",
      }),
    ).toEqual([]);
  });

  it("15 — the forwarded ampereHourVoltage sources the 51.2 V basis; omitting it does not", () => {
    const withBasis = [tool("calculateIEEE485", {}, { lithiumSizing: { methodVersion: "LFP-1", ampereHourVoltage: 51.2 } })];
    expect(kinds("The ampere-hour basis is 51.2 V.", withBasis)).toEqual([]);

    const withoutBasis = [tool("calculateIEEE485", {}, { lithiumSizing: { methodVersion: "LFP-1" } })];
    expect(kinds("The ampere-hour basis is 51.2 V.", withoutBasis)).toContain("unsourced_number");
  });
});

describe("quantity helpers used by the numeric detectors", () => {
  it("canonicalises kW and h, and drops kWh", () => {
    expect(canonicalQuantity(2, "kW")).toEqual({ value: 2000, unit: "W" });
    expect(canonicalQuantity(4, "h")).toEqual({ value: 240, unit: "min" });
    expect(canonicalQuantity(12, "kWh")).toBeNull();
    expect(extractQuantities("The load is 2 kW for 4 h at 2.8 V/cell.").map((q) => [q.value, q.unit])).toEqual([
      [2000, "W"],
      [240, "min"],
      [2.8, "V"],
    ]);
  });
});
