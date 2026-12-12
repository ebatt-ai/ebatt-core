/**
 * EBATT-484 Sprint 4 — the byte-identity proof for engine hunk 3.
 *
 * Hunk 3 routes the design-margin compliance note through
 * `marginFactorToPercent` (constants-public.ts:206-208) instead of
 * `((designMargin - 1) * 100).toFixed(0)`. The spec's central claim is that
 * this moves NO number: every currently pinned margin renders exactly the
 * percent it rendered before, and only a FRACTIONAL margin changes — 1.125
 * moves from `13%` to `12.5%`, which is what closes #717.
 *
 * The expected sentences below are written as LITERALS, not assembled from
 * `IEEE485_DESIGN_MARGIN_CLAUSE`. A test that builds its needle from the same
 * constant the engine renders proves only that the constant equals itself
 * (the DP-1 reasoning recorded at verify-ebatt-463-dcsc-attribution-runtime.ts:19-25).
 */
import { describe, expect, it, vi } from "vitest";
import type { LoadStep } from "../../lib/calculations/shared/types";

// The engine carries `import "server-only"` (engine-ieee485.ts:13), which throws
// outside a react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "../../lib/calculations/server/engine-ieee485";

/** Declared locally on purpose: every literal in this file is a NEW pin, not a
 *  moved one (spec §5.0.2). Nothing here is imported from, or mutated in, a
 *  shared fixture. 480 min / 25 °C / 48 V VRLA — the margin is the only variable. */
const LOADS: LoadStep[] = [
  {
    id: 1,
    type: "dc",
    power: 0.5,
    current: 10.416667,
    startTime: 0,
    endTime: 480,
    duration: 480,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "EBATT-484 margin-note precision fixture",
  },
];

function marginNote(designMargin: number): string {
  const result = calculateIEEE485BatterySize(LOADS, "vrla", 25, designMargin, 48);
  expect(result, `engine returned null at designMargin ${designMargin}`).not.toBeNull();
  const notes = result!.complianceNotes;
  const note = notes.find((n) => n.startsWith("Design margin of "));
  expect(note, `no design-margin note at ${designMargin}; notes=${JSON.stringify(notes)}`)
    .toBeDefined();
  return note!;
}

/** The five margins pinned elsewhere in the repo, each with the sentence the
 *  PRE-hunk-3 engine emitted. Byte-identity, so exact equality — not a regex. */
const UNCHANGED: [number, string][] = [
  [1.0, "Design margin of 0% applied per §6.3.3."],
  [1.1, "Design margin of 10% applied per §6.3.3."],
  [1.15, "Design margin of 15% applied per §6.3.3."],
  [1.2, "Design margin of 20% applied per §6.3.3."],
  [1.25, "Design margin of 25% applied per §6.3.3."],
];

describe("EBATT-484 Sprint 4 — design-margin note precision (engine hunk 3)", () => {
  it.each(UNCHANGED)(
    "case 1 — margin %s renders byte-identically to the pre-change engine",
    (designMargin, expected) => {
      expect(marginNote(designMargin)).toBe(expected);
    },
  );

  it("case 2 — #717: a 1.125 margin renders 12.5%, matching both paid PDFs", () => {
    expect(marginNote(1.125)).toBe("Design margin of 12.5% applied per §6.3.3.");
  });

  it("case 3 — the retired 0 dp rendering is gone: 1.125 never reads 13%", () => {
    expect(marginNote(1.125)).not.toContain("13%");
  });

  it("case 4 — tripwire: no margin ever renders a trailing .0 (the forbidden .toFixed(1))", () => {
    for (const designMargin of [1.0, 1.1, 1.125, 1.15, 1.2, 1.25]) {
      expect(marginNote(designMargin)).not.toMatch(/\d+\.0%/);
    }
  });
});
