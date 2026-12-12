/**
 * EBATT-488 Sprint 3 — the #769 power/current coherence guard.
 *
 * Every case runs the REAL `ieee485InputSchema`; nothing is mocked. No case body
 * supplies any of the four voltage-window inputs, so the ADR-019 block below the
 * `hasAnyVoltageWindowInput` gate never contributes issues and the exact
 * `issues.length` assertions below mean what they say.
 */
import { describe, expect, it } from "vitest";

import {
  MAX_DERIVED_LOAD_CURRENT_A,
  POWER_CURRENT_DISAGREEMENT_FACTOR,
  ieee485InputSchema,
} from "@/lib/calculations/shared/schemas";

type Fields = Record<string, unknown>;

/** Base load omits `current` so a case can pin the `.default(0)` by not passing it. */
function makeBody(load: Fields = {}, body: Fields = {}): Fields {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        startTime: 0,
        endTime: 60,
        duration: 60,
        powerFactor: 1,
        inverterEfficiency: 0.92,
        description: "",
        ...load,
      },
    ],
    batteryType: "vrla",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
    ...body,
  };
}

function expectAccept(body: Fields) {
  const result = ieee485InputSchema.safeParse(body);
  if (!result.success) {
    throw new Error(`expected accept, got: ${JSON.stringify(result.error.issues)}`);
  }
  return result.data;
}

function expectReject(body: Fields) {
  const result = ieee485InputSchema.safeParse(body);
  if (result.success) {
    throw new Error("expected reject, but the schema accepted the payload");
  }
  return result.error.issues;
}

function expectRejectAt(body: Fields, path: string) {
  const issues = expectReject(body);
  expect(issues.map((issue) => issue.path.join("."))).toContain(path);
  return issues;
}

describe("IEEE 485 power/current coherence guard (#769)", () => {
  it("1: accepts a coherent kW payload (4.8 kW at 48 V => 100 A)", () => {
    expectAccept(makeBody({ power: 4.8, current: 100 }));
  });

  it("2: accepts an omitted `current` and defaults it to 0", () => {
    const data = expectAccept(makeBody({ power: 4.8 }));
    expect(data.loads[0].current).toBe(0);
  });

  it("3: accepts `current: 0` (the UI's new-row seed) via skip-at-zero", () => {
    expectAccept(makeBody({ power: 4.8, current: 0 }));
  });

  it("4: uses PF/efficiency on the AC arm, not the DC formula", () => {
    // AC derived = (4.8 * 0.1 * 1000) / (48 * 1) = 10 A, ratio 1.0 => accept.
    // With the DC formula the derived value is 100 A, ratio exactly 10 => reject.
    expectAccept(
      makeBody({
        type: "ac",
        power: 4.8,
        powerFactor: 0.1,
        inverterEfficiency: 1,
        current: (4.8 * 0.1 * 1000) / (48 * 1),
      }),
    );
  });

  it("5: rejects the #769 watts-magnitude payload at loads.0.current", () => {
    // derived 10416.67 A (below the ceiling, so the cross-check is what fires), ratio 1000x.
    expectRejectAt(makeBody({ power: 500, current: 500 / 48 }), "loads.0.current");
  });

  it("6: rejects above the derived-current ceiling with exactly one issue", () => {
    const issues = expectRejectAt(makeBody({ power: 4800, current: 100 }), "loads.0.power");
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain(String(MAX_DERIVED_LOAD_CURRENT_A));
    expect(issues[0].message).toContain("20000");
  });

  it("7: the ceiling fires with no `current` evidence at all", () => {
    expectRejectAt(makeBody({ power: 4800 }), "loads.0.power");
  });

  it("8: same digits, two conventions — kW accepted, watts rejected", () => {
    expectAccept(makeBody({ power: 4.8, current: 100 }));
    expectReject(makeBody({ power: 4800, current: 100 }));
  });

  it("9: accepts a 9.9x disagreement (just under the threshold)", () => {
    expectAccept(makeBody({ power: 4.8, current: 10.1 }));
  });

  it("10: rejects at exactly 10x — the comparison is >=, not >", () => {
    expectRejectAt(makeBody({ power: 4.8, current: 10 }), "loads.0.current");
  });

  it("11: reports the offending load's index in the issue path", () => {
    const body = makeBody(
      { power: 4.8, current: 100 },
      {
        loads: [
          { id: 1, type: "dc", power: 4.8, current: 100, startTime: 0, endTime: 60, duration: 60 },
          {
            id: 2,
            type: "dc",
            power: 500,
            current: 500 / 48,
            startTime: 0,
            endTime: 60,
            duration: 60,
          },
        ],
      },
    );
    const issues = expectRejectAt(body, "loads.1.current");
    expect(issues).toHaveLength(1);
  });

  it("12: still rejected with no voltage-window inputs", () => {
    // Placement regression: the guard must run BEFORE the `hasAnyVoltageWindowInput`
    // early-return. A guard appended after that gate makes this case pass.
    expectRejectAt(makeBody({ power: 500, current: 500 / 48 }), "loads.0.current");
  });

  it("13: rejects an overstated `current` too (ratio is symmetric)", () => {
    // max(100/2000, 2000/100) = 20. Without Math.max the ratio is 0.05 and this goes green.
    expectRejectAt(makeBody({ power: 4.8, current: 2000 }), "loads.0.current");
  });

  it("14: pins the exported constants the Sprint 4 probe imports", () => {
    expect(POWER_CURRENT_DISAGREEMENT_FACTOR).toBe(10);
    expect(MAX_DERIVED_LOAD_CURRENT_A).toBe(20000);
  });
});
