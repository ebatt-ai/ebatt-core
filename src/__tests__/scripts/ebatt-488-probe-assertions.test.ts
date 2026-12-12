/**
 * EBATT-488 Sprint 4 — the §0.4 "a guard must be able to fail" evidence.
 *
 * Feeds the §8.A probe's PURE leg evaluator the observations the route produced
 * BEFORE Sprint 3 (a 200 with an oversized capacity) and proves RA-1/RA-2 go
 * red. That is the red-run the spec asks for, made durable and in-process: the
 * probe is a client, so reddening it needs no second opennextjs-cloudflare build
 * (ebatt #333). Cases 3-7 keep the evaluator non-vacuous and case 8 pins the leg
 * census. Pure — no network, no preview, no process.exit (the probe's
 * `process.argv[1]` tail is what keeps this import side-effect free).
 */
import { describe, it, expect } from "vitest";

import {
  LEGS,
  evaluateLeg,
  type LegSpec,
} from "../../../scripts/verify-ebatt-488-power-unit-trap-runtime";

/** The pre-Sprint-3 observation: the route 200'd on a watts-magnitude payload. */
const PRE_FIX_200 = {
  status: 200,
  json: { success: true, result: { requiredCellCapacity: 999999 } },
};

function rejected(path: string, message: string): { status: number; json: unknown } {
  return {
    status: 400,
    json: { success: false, error: { type: "validation_error", details: { issues: [{ path, message }] } } },
  };
}

function firstLoad(leg: LegSpec): Record<string, unknown> {
  return (leg.body.loads as Record<string, unknown>[])[0];
}

describe("EBATT-488 §8.A probe legs", () => {
  it("case 1: RA-1 fails against the pre-Sprint-3 200 (the #769 defect)", () => {
    const reason = evaluateLeg(LEGS[0], PRE_FIX_200);
    expect(reason).not.toBeNull();
    expect(reason).toContain("400");
    expect(reason).toContain("200");
  });

  it("case 2: RA-2 fails against the pre-Sprint-3 200", () => {
    expect(
      evaluateLeg(LEGS[1], { status: 200, json: { success: true, result: { requiredCellCapacity: 1 } } }),
    ).not.toBeNull();
  });

  it("case 3: RA-1 passes against a correct post-fix rejection (non-vacuity)", () => {
    expect(
      evaluateLeg(LEGS[0], rejected("loads.0.current", "a 1000x disagreement. `power` is KILOWATTS")),
    ).toBeNull();
  });

  it("case 4: RA-1 fails on a 400 whose only issue is at loads.0.power", () => {
    expect(evaluateLeg(LEGS[0], rejected("loads.0.power", "above the 20000 A ceiling"))).not.toBeNull();
  });

  it("case 5: RA-2 fails when the backstop message does not quote the ceiling", () => {
    expect(evaluateLeg(LEGS[1], rejected("loads.0.power", "power is too large"))).not.toBeNull();
  });

  it("case 6: RA-3 fails on a 200 carrying no finite capacity", () => {
    expect(evaluateLeg(LEGS[2], { status: 200, json: { success: true, result: {} } })).not.toBeNull();
  });

  it("case 7: RA-4 fails on a 400 — the optionality leg genuinely demands a 200", () => {
    expect(evaluateLeg(LEGS[3], rejected("loads.0.current", "rejected"))).not.toBeNull();
  });

  it("case 8: leg census — 5 legs, RA-1..RA-5 in order, and RA-4 really omits `current`", () => {
    expect(LEGS).toHaveLength(5);
    expect(LEGS.map((l) => l.name.slice(0, 4))).toEqual(["RA-1", "RA-2", "RA-3", "RA-4", "RA-5"]);
    expect(LEGS.map((l) => l.expectStatus)).toEqual([400, 400, 200, 200, 200]);
    expect("current" in firstLoad(LEGS[3])).toBe(false);
    expect(firstLoad(LEGS[4]).current).toBe(0);
  });
});
