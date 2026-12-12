/**
 * EBATT-368 Sprint 2 — unit proof for the DCSC gate discriminator.
 *
 * `classifyGate` is the component of this spec that can be proven correct
 * without a browser, and spec §5 Sprint 2 explains why that matters: "a
 * classifier that over-claims would poison the very verdict Sprint 4 is scoped
 * from". Sprint 4's corrective edit is selected mechanically from this
 * classifier's output, so a wrong verdict here buys a wrong `src/` change.
 *
 * Cases 1-6 are spec §5 Sprint 2 test cases 1-6. Cases 7 and 8 are ADDITIVE
 * beyond the spec's six and are labelled as such: case 7 pins the button-absent
 * precedence rule, case 8 pins `safeRead`'s never-throw contract that Sprint 3
 * depends on.
 *
 * `readDcscGateState` itself is NOT covered here — it needs a real browser and is
 * first exercised by Sprint 3 in CI (spec §8.A.2).
 */
import { describe, expect, it } from "vitest";

import {
  classifyGate,
  safeRead,
  type DcscGateState,
} from "../../../e2e/fixtures/dcsc-gate-state";

/** The idle right-panel string — CosmicDcSystemConfigurator.tsx:223. */
const IDLE_PANEL_TEXT =
  "Complete the load profile and environment to see the calculated requirement.";

/**
 * The observed shape of the FAILING rows 11/18: button present and disabled,
 * both fills reported as landed, no sign-in CTA, no field error. Individual
 * cases override only the field under test.
 */
function base(): Omit<DcscGateState, "verdict"> {
  return {
    buttonPresent: true,
    buttonDisabled: true,
    buttonLabel: "Get recommendations",
    rightPanelText: IDLE_PANEL_TEXT,
    signInCtaPresent: false,
    powerValue: "5000",
    durationValue: "300",
    powerInvalid: false,
    powerErrorText: null,
  };
}

describe("classifyGate", () => {
  it("returns auth-unauthenticated when the sign-in CTA is present", () => {
    expect(classifyGate({ ...base(), signInCtaPresent: true })).toBe("auth-unauthenticated");
  });

  it("returns validation-invalid when the power input carries a field error", () => {
    const state = {
      ...base(),
      powerInvalid: true,
      powerErrorText: "Power must be greater than 0",
    };
    expect(classifyGate(state)).toBe("validation-invalid");
  });

  it("returns indeterminate, not auth-loading, when only the idle right panel is observed", () => {
    // CosmicDcSystemConfigurator.tsx:194-226 has no `auth === "loading"` branch:
    // that state falls into the same `else` (:218-225) as authenticated-and-idle
    // and renders byte-identical text. The panel text therefore cannot prove a
    // loading auth state, and claiming it would authorise a Sprint 4 `src/` edit
    // on an unproven inference (spec §5 Sprint 2 tc3, §7).
    const verdict = classifyGate({ ...base(), rightPanelText: IDLE_PANEL_TEXT });
    expect(verdict).toBe("indeterminate");
    expect(verdict).not.toBe("auth-loading");
  });

  it("returns enabled when the button is not disabled", () => {
    expect(classifyGate({ ...base(), buttonDisabled: false })).toBe("enabled");
  });

  it("returns enabled even when a cause-like signal is also present, because an open gate has no cause", () => {
    // Rule 2 outranks rules 3-5: if the button is enabled, no disjunct of
    // CosmicDcSystemConfigurator.tsx:308-312 is holding it, so naming a cause
    // would be false.
    const state = { ...base(), buttonDisabled: false, signInCtaPresent: true };
    expect(classifyGate(state)).toBe("enabled");
  });

  it("returns validation-invalid when the power fill never reached React state", () => {
    expect(classifyGate({ ...base(), powerValue: "" })).toBe("validation-invalid");
  });

  it("returns validation-invalid when the duration fill never reached React state", () => {
    expect(classifyGate({ ...base(), durationValue: "" })).toBe("validation-invalid");
  });

  it("returns indeterminate when nothing matches, rather than guessing a cause", () => {
    expect(classifyGate(base())).toBe("indeterminate");
  });

  // ADDITIVE (beyond spec §5 Sprint 2's six cases) — pins precedence rule 1.
  it("returns indeterminate, not enabled, when the button is absent from the DOM", () => {
    // readDcscGateState falls back to buttonDisabled:false when the button
    // cannot be resolved. Without rule 1 ordering first, that fallback would be
    // misread as an open gate.
    const state = { ...base(), buttonPresent: false, buttonDisabled: false };
    expect(classifyGate(state)).toBe("indeterminate");
  });
});

// ADDITIVE (beyond spec §5 Sprint 2's six cases) — pins the never-throw contract
// Sprint 3 depends on when it calls readDcscGateState from inside a catch that
// must rethrow the original click error.
describe("safeRead", () => {
  it("returns the reader's value when the read resolves", async () => {
    await expect(safeRead(async () => "5000", "")).resolves.toBe("5000");
  });

  it("returns the fallback instead of throwing when the read rejects", async () => {
    const rejecting = async (): Promise<string> => {
      throw new Error("locator.inputValue: Timeout 2000ms exceeded.");
    };
    await expect(safeRead(rejecting, "")).resolves.toBe("");
  });

  it("preserves a null fallback for the nullable powerErrorText read", async () => {
    const rejecting = async (): Promise<string | null> => {
      throw new Error("locator.textContent: Target closed");
    };
    await expect(safeRead<string | null>(rejecting, null)).resolves.toBeNull();
  });
});
