/**
 * EBATT-253 / P05, Sprint 2 — sector-preset wiring tests.
 *
 * Asserts the optimize request body carries the resolved sector-preset weights
 * (previously omitted → every layout ran the engine 0.4/0.3/0.3 default) and
 * that the hydration default resolves the right preset from a project.
 *
 * Tests target the pure helpers extracted into `sector-wiring.ts` (plan
 * fallback F2) rather than render-driving the R3F client + mocking fetch.
 */
import { describe, it, expect } from "vitest";
import {
  buildOptimizeBody,
  resolveStoredSectorPreset,
  type OptimizeBodyInput,
} from "@/app/room-layout-3d/sector-wiring";
import { SECTOR_PRESETS } from "@/lib/spatial/sector-presets";

function makeInput(overrides: Partial<OptimizeBodyInput> = {}): OptimizeBodyInput {
  return {
    room: { length: 5, width: 4, height: 3 },
    batteryWidth: 0.8,
    batteryDepth: 0.6,
    batteryHeight: 2.0,
    batteryCount: 8,
    systemVoltage: 48,
    sectorPreset: "balanced",
    ...overrides,
  };
}

describe("buildOptimizeBody — sector weights wiring", () => {
  it("case 1: industrial preset → body weights {0.25, 0.45, 0.3}", () => {
    const body = buildOptimizeBody(makeInput({ sectorPreset: "industrial" }));
    expect(body.weights).toEqual({
      spaceUtilization: 0.25,
      accessibility: 0.45,
      compliance: 0.3,
    });
  });

  it("case 2: balanced preset → body weights are the 0.4/0.3/0.3 triple", () => {
    const body = buildOptimizeBody(makeInput({ sectorPreset: "balanced" }));
    expect(body.weights).toEqual({
      spaceUtilization: 0.4,
      accessibility: 0.3,
      compliance: 0.3,
    });
  });

  it("telecom preset → body weights {0.5, 0.2, 0.3}", () => {
    const body = buildOptimizeBody(makeInput({ sectorPreset: "telecom" }));
    expect(body.weights).toEqual({
      spaceUtilization: 0.5,
      accessibility: 0.2,
      compliance: 0.3,
    });
  });

  it("body weights match the SECTOR_PRESETS source of truth for every preset", () => {
    for (const id of Object.keys(SECTOR_PRESETS) as (keyof typeof SECTOR_PRESETS)[]) {
      const body = buildOptimizeBody(makeInput({ sectorPreset: id }));
      expect(body.weights).toEqual(SECTOR_PRESETS[id].weights);
    }
  });

  it("preserves the room / battery / voltage fields verbatim", () => {
    const input = makeInput({ sectorPreset: "telecom" });
    const body = buildOptimizeBody(input);
    expect(body.room).toEqual(input.room);
    expect(body.batteryWidth).toBe(input.batteryWidth);
    expect(body.batteryDepth).toBe(input.batteryDepth);
    expect(body.batteryHeight).toBe(input.batteryHeight);
    expect(body.batteryCount).toBe(input.batteryCount);
    expect(body.systemVoltage).toBe(input.systemVoltage);
  });

  it("serialises to JSON carrying the weights key (the verified omission this fixes)", () => {
    const json = JSON.stringify(buildOptimizeBody(makeInput({ sectorPreset: "industrial" })));
    const parsed = JSON.parse(json) as { weights?: unknown };
    expect(parsed.weights).toEqual({
      spaceUtilization: 0.25,
      accessibility: 0.45,
      compliance: 0.3,
    });
  });
});

describe("resolveStoredSectorPreset — hydration default precedence", () => {
  it("case 4: substation project with no stored preset → industrial", () => {
    expect(resolveStoredSectorPreset(null, "substation")).toBe("industrial");
  });

  it("telecom application with no stored preset → telecom", () => {
    expect(resolveStoredSectorPreset(null, "telecom")).toBe("telecom");
  });

  it("unmapped / null application with no stored preset → balanced", () => {
    expect(resolveStoredSectorPreset(null, "off_grid")).toBe("balanced");
    expect(resolveStoredSectorPreset(null, null)).toBe("balanced");
  });

  it("a valid stored preset wins over the application default", () => {
    // substation would default to industrial, but the stored value takes precedence.
    expect(resolveStoredSectorPreset("telecom", "substation")).toBe("telecom");
  });

  it("an unknown / stale stored string is ignored and falls to the application default", () => {
    expect(resolveStoredSectorPreset("legacy_profile_x", "substation")).toBe("industrial");
    expect(resolveStoredSectorPreset("", "telecom")).toBe("telecom");
  });
});

describe("buildOptimizeBody — unitWeightKg (EBATT-299 Sprint 5)", () => {
  it("carries unitWeightKg into the body and through JSON serialization", () => {
    const body = buildOptimizeBody(makeInput({ unitWeightKg: 680 }));
    expect(body.unitWeightKg).toBe(680);
    const roundTripped = JSON.parse(JSON.stringify(body)) as { unitWeightKg?: number };
    expect(roundTripped.unitWeightKg).toBe(680);
  });

  it("omits the key entirely (not undefined) when the input carries no unitWeightKg", () => {
    const body = buildOptimizeBody(makeInput());
    expect("unitWeightKg" in body).toBe(false);
    const roundTripped = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(roundTripped, "unitWeightKg")).toBe(false);
  });
});
