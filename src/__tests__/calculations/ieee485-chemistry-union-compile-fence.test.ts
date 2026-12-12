/**
 * EBATT-432 Sprint 4 — compile-time fence for the `IEEE485BatteryType` union.
 *
 * THIS FILE'S VALUE IS WHAT `tsc --noEmit` DOES TO IT, NOT WHAT VITEST DOES.
 * Sprint 3 narrowed every IEEE 485 chemistry parameter from `string` to the
 * union; a type change with no failing-to-compile demonstration is unverified,
 * and this file is that demonstration. Each `@ts-expect-error` below asserts
 * that the union REJECTS a drifted key at compile time.
 *
 * The check is BIDIRECTIONAL, which is what stops it rotting silently:
 *   - narrow → a drifted key is an error, and the directive consumes it;
 *   - widened back to `string` → the error disappears, the directive becomes an
 *     UNUSED '@ts-expect-error' (TS2578), and `tsc --noEmit` fails.
 * So neither deleting the narrowing nor deleting a directive can pass quietly.
 *
 * This is a real CI gate, not a comment: the `include` glob at `tsconfig.json:28`
 * covers every `.ts` file in the repo, so this file is inside the type-check,
 * and `.github/workflows/typecheck.yml:57` runs `npx tsc --noEmit` on every pull
 * request and every push to main. (The glob itself is not quoted here on
 * purpose — its `*` `/` sequence would close this block comment.)
 *
 * Each directive must suppress EXACTLY the chemistry error. Every call below is
 * therefore otherwise-valid — correct arity, correct types for all the other
 * arguments — because `@ts-expect-error` suppresses every error on the line it
 * precedes, so a call with a wrong arity would pass without testing the union
 * at all. Verified by mutation, not by inspection: see the Sprint 4 report's
 * falsifiability Leg B.
 */
import { describe, it, expect, vi } from "vitest";

// The engine and both tables carry `import 'server-only'` (engine-ieee485.ts:7),
// which throws outside a react-server condition. MUST precede the imports.
// Precedent: ieee485-characterization.test.ts:22-25.
vi.mock("server-only", () => ({}));

import {
  getKtFactor,
  buildDutyCyclePeriods,
  calculateIEEE485BatterySize,
} from "@/lib/calculations/server/engine-ieee485";
import { applySubHourFloor } from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import type { LoadStep } from "@/lib/calculations/shared/types";

/**
 * A well-formed single DC load. Its only job is to make the `loads` argument of
 * the two engine calls below type-correct, so that the chemistry argument is the
 * ONLY thing each `@ts-expect-error` can be suppressing. `power` is in kilowatts
 * (engine-ieee485.ts:98).
 */
const LOADS: LoadStep[] = [
  {
    id: 1,
    type: "dc",
    power: 0.5,
    current: 10.416667,
    startTime: 0,
    endTime: 60,
    duration: 60,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "Continuous 60 min load",
  },
];

/**
 * NEVER INVOKED. Every line inside would throw at runtime — three of them hit
 * the named throw at engine-ieee485.ts:57, and the fourth reads a table key that
 * does not exist. The `it()` below asserts `typeof` only; it must never call it.
 */
export function compileFence(): void {
  // @ts-expect-error EBATT-432 — "VRLA" is the H2 engine's spelling (phase-executors.ts:265-270); IEEE 485 keys are lowercase.
  getKtFactor("VRLA", 60);
  // @ts-expect-error EBATT-432 — the exported silent path; this is the call the union exists to forbid.
  buildDutyCyclePeriods(LOADS, "unknown-chemistry", 48);
  // @ts-expect-error EBATT-432 — the production door.
  calculateIEEE485BatterySize(LOADS, "VRLA", 25, 1.15, 48);
  // @ts-expect-error EBATT-432 — the sub-hour floor lookup; a miss here suppresses the EBATT-419 disclosure.
  applySubHourFloor("VRLA", 30, 0.711);
  // @ts-expect-error EBATT-432 — the table key type, not just the parameter.
  void CAPACITY_RATING_FACTORS["VRLA"];
}

describe("IEEE485BatteryType union — compile fence (EBATT-432)", () => {
  it("declares compileFence without ever executing it", () => {
    // The reference exists for two reasons, and deleting it deletes the file's
    // ability to run: (1) a vitest suite needs at least one test or the run
    // fails with "No test suite found"; (2) it keeps `compileFence` from
    // reading as unused. `typeof` is asserted rather than the call, because
    // calling it would throw — the assertions in this file are executed by
    // `tsc --noEmit`, not by this expectation.
    expect(typeof compileFence).toBe("function");
  });
});
