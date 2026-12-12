/**
 * EBATT-936 Sprint 1 (SPEC §5 cases 1–5): the pure selection-readiness module.
 *
 * `recommendation.ts` -> `missing.ts` -> `lfp1.ts`/`sizing.ts` -> `BATTERY_SPECS`
 * imports "server-only", so the module is stubbed exactly as the other readiness tests do.
 */
vi.mock("server-only", () => ({}));

import { describe, expect, it, vi } from "vitest";

import { recommendationRefusal, selectionReadiness } from "@/lib/ai/readiness/recommendation";
import type { ProjectContext } from "@/lib/project-context/types";

/** The repository fixture idiom: only the fields a case names, cast once. */
function project(partial: Record<string, unknown>): ProjectContext {
  return {
    id: "p-936",
    stage: 9,
    name: "t",
    application: null,
    loadProfile: { presetId: null, steps: [] },
    standards: [],
    ...partial,
  } as unknown as ProjectContext;
}

const VRLA_VOLTAGE_ONLY = project({ systemVoltageV: 110, chemistryPreference: "VRLA" });

const keys = (entries: { key: string }[]): string[] => entries.map((entry) => entry.key);

describe("selectionReadiness (EBATT-936)", () => {
  it("should return ready with exactly the four supplied values and no literal (case 1)", () => {
    const result = selectionReadiness(
      { systemVoltage: 48, chemistry: "VRLA", requiredCapacityAh: 400, dischargeTimeMinutes: 240 },
      null,
    );

    expect(result.ready).toBe(true);
    if (!result.ready) throw new Error("expected ready");
    expect(result.input).toEqual({
      systemVoltage: 48,
      chemistry: "VRLA",
      requiredCapacityAh: 400,
      dischargeTimeMinutes: 240,
    });
  });

  it("should report the project sizing gap when the request adds nothing (case 2)", () => {
    const result = selectionReadiness(
      { systemVoltage: 110, chemistry: "VRLA", requiredCapacityAh: null, dischargeTimeMinutes: null },
      VRLA_VOLTAGE_ONLY,
    );

    expect(result.ready).toBe(false);
    if (result.ready) throw new Error("expected a refusal");
    expect(result.source).toBe("sizing");
    expect(keys(result.missing)).toEqual(expect.arrayContaining(["loads", "autonomyMinutes"]));
  });

  it("should let supplied values win over the incomplete project (case 3)", () => {
    const result = selectionReadiness(
      { systemVoltage: 110, chemistry: "VRLA", requiredCapacityAh: 400, dischargeTimeMinutes: 240 },
      VRLA_VOLTAGE_ONLY,
    );

    expect(result.ready).toBe(true);
  });

  it("should drop the per-chemistry offer when no chemistry is supplied (case 4)", () => {
    const result = selectionReadiness(
      { systemVoltage: 48, chemistry: null, requiredCapacityAh: 400, dischargeTimeMinutes: 240 },
      null,
    );

    expect(result.ready).toBe(false);
    if (result.ready) throw new Error("expected a refusal");
    expect(result.source).toBe("selection");
    expect(keys(result.missing)).toContain("chemistry");
    expect(keys(result.missing)).not.toContain("endVoltagePerCell");
  });

  it("should keep the end-of-discharge offer when a chemistry is supplied (case 5)", () => {
    const result = selectionReadiness(
      { systemVoltage: 110, chemistry: "VRLA", requiredCapacityAh: null, dischargeTimeMinutes: 240 },
      null,
    );

    expect(result.ready).toBe(false);
    if (result.ready) throw new Error("expected a refusal");
    const offer = result.missing.find((entry) => entry.key === "endVoltagePerCell");
    expect(offer).toBeDefined();
    expect(offer?.defaultable).toBe(true);
    expect(offer?.defaultSource).toContain("ADR-019");

    const refusal = recommendationRefusal(result);
    expect(refusal.missing).toEqual(["requiredCapacityAh"]);
    expect(refusal.entries).toEqual(result.missing);
    expect(refusal.error).toContain("endVoltagePerCell");
    expect(refusal.error).toContain("ADR-019");
    expect(refusal.error).toContain("only after the user accepts it");
  });
});
