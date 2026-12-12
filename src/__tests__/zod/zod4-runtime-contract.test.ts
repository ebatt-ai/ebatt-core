/**
 * EBATT-748 (a9g-deps D6): the zod 4.6.6 runtime behaviour this repo now depends on, pinned on
 * shipped schemas. Cases 1, 2, 4, 5 and 6 fail on zod 3.25.76 (observed at the sprint base); that is
 * intended, they land with the bump. Case 4 is the plan's correction of the spec's issue shape:
 * zod 4 refuses the unknown key as `unrecognized_keys` at ["fieldSources"] and aborts before the
 * superRefine, not as `invalid_key` at ["fieldSources", "bogus"].
 * Case 3 moved from `createSimulationSchema` battery.currents to `ruSlottingBodySchema` profileIds
 * in EBATT-BUGFIX-2299 because battery.currents is now capped at MAX_DISCHARGE_POINTS; it pins the
 * same "an uncapped array still reports every bad element" contract and is the premise of RA-F5.
 */
import { describe, expect, it } from "vitest";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import { createSimulationSchema } from "@/lib/hybrid-calculator/schemas";
import { ruSlottingBodySchema } from "@/lib/calculations/shared/ru-slotting-schemas";
import { RequirementsWriteSchema } from "@/lib/project-context/schemas";
import { documentSetCheckoutSchema } from "@/lib/packages/schemas";

const FLOOD = 100_000;
const SIMULATION = {
  topology: 1,
  latitude: -33.8,
  load: { summerLoad: Array(24).fill(40), winterLoad: Array(24).fill(35), summerSigma: 0.1, winterSigma: 0.1, hemisphere: "south" },
  generator: { nGen: 1, pGen: 60, lMin: 0.4, eFuel: 0.27, chgEff: 0.95, cFuel: 1.5 },
};

describe("zod 4.6.6 runtime contract (EBATT-748)", () => {
  it("should refuse an oversized capped array with one too_big issue and parse no element", () => {
    const r = ieee485InputSchema.safeParse({ loads: Array(FLOOD).fill(0), batteryType: "vrla" });
    expect(r.success ? [] : r.error.issues.map((i) => [i.code, i.path, i.message])).toEqual([
      ["too_big", ["loads"], "Maximum 50 load steps allowed"],
    ]);
  });

  it("should stop at the .length(24) cap of summerLoad", () => {
    const r = createSimulationSchema.safeParse({ ...SIMULATION, load: { ...SIMULATION.load, summerLoad: Array(FLOOD).fill("x") } });
    expect(r.success ? [] : r.error.issues.map((i) => [i.code, i.path])).toEqual([["too_big", ["load", "summerLoad"]]]);
  });

  it("should still report every bad element of an uncapped array", () => {
    const r = ruSlottingBodySchema.safeParse({
      profileIds: Array(FLOOD).fill("x"),
      demand: { explicit: [{ componentId: "probe-component", quantity: 1 }] },
    });
    const issues = r.success ? [] : r.error.issues;
    expect(issues).toHaveLength(FLOOD);
    expect(issues.every((i, n) => i.code === "invalid_value" && i.path.join(".") === `profileIds.${n}`)).toBe(true);
  });

  it("should accept a partial fieldSources map and refuse an unknown field", () => {
    const body = { values: { systemVoltageV: 108, agingFactor: 1.25 }, source: "user" };
    expect(RequirementsWriteSchema.safeParse({ ...body, fieldSources: { agingFactor: "calculator:ieee485" } }).success).toBe(true);
    const bad = RequirementsWriteSchema.safeParse({ ...body, fieldSources: { bogus: "user" } });
    expect(bad.success ? [] : bad.error.issues.map((i) => [i.code, i.path, "keys" in i ? i.keys : null])).toEqual([
      ["unrecognized_keys", ["fieldSources"], ["bogus"]],
    ]);
  });

  it("should accept an RFC 9562 UUID and refuse a hex string with no version bits", () => {
    expect(documentSetCheckoutSchema.safeParse({ projectId: "339e0000-0000-4000-8000-000000000003" }).success).toBe(true);
    expect(documentSetCheckoutSchema.safeParse({ projectId: "11111111-1111-1111-1111-111111111111" }).success).toBe(false);
  });

  it("should give a field without a custom message zod 4's default text", () => {
    const r = createSimulationSchema.safeParse({ ...SIMULATION, latitude: "x" });
    expect(r.success ? [] : r.error.issues.map((i) => [i.path, i.message])).toEqual([
      [["latitude"], "Invalid input: expected number, received string"],
    ]);
  });
});
