/**
 * EBATT-817 §5 cases 1-12 — the pure reopen-redraw decision.
 *
 * The module takes the booleans the Studio already derives and returns exactly one reason, in the order the
 * client's skip chain evaluated it, plus the sentence to render. A1 adds `inputsChecked` so the invalid-inputs
 * sentence only appears where a validator actually ran; A2 puts `alreadyDrawn` first. These cases pin each
 * sentence with `toBe`, the precedence, the amendments and the Claim ↔ Effect rule (no notice claims a redraw
 * happened or calls the skip a warning).
 */
import { describe, it, expect } from "vitest";
import {
  redrawDecision,
  SAVED_DC_NOTICE,
  DC_HELD_NOTICE,
  BATTERY_HANDOFF_NOTICE,
  WORKFLOW_NOTICE,
  INVALID_INPUTS_NOTICE,
  type RedrawInputs,
} from "../redraw-notice";

/** No reason applies, a validator ran and it passed: the redraw runs. */
function base(overrides: Partial<RedrawInputs> = {}): RedrawInputs {
  return {
    savedDcLayout: false,
    dcHeld: false,
    batteryHandoff: false,
    workflow: false,
    alreadyDrawn: false,
    inputsChecked: true,
    inputsValid: true,
    equipmentNotice: null,
    ...overrides,
  };
}

describe("EBATT-817 — redrawDecision", () => {
  it("case 1: a DC-saved layout returns the DC sentence and its opening clause is the pinned one", () => {
    expect(redrawDecision(base({ savedDcLayout: true }))).toEqual({
      run: false, reason: "dc_saved", notice: SAVED_DC_NOTICE,
    });
    expect(SAVED_DC_NOTICE.startsWith("This project's layout was generated from a DC system.")).toBe(true);
  });

  it("case 2: a held DC system returns DC_HELD_NOTICE", () => {
    expect(redrawDecision(base({ dcHeld: true }))).toEqual({
      run: false, reason: "dc_held", notice: DC_HELD_NOTICE,
    });
  });

  it("case 3: a battery handoff returns BATTERY_HANDOFF_NOTICE", () => {
    expect(redrawDecision(base({ batteryHandoff: true }))).toEqual({
      run: false, reason: "battery_handoff", notice: BATTERY_HANDOFF_NOTICE,
    });
  });

  it("case 4: a workflow returns WORKFLOW_NOTICE", () => {
    expect(redrawDecision(base({ workflow: true }))).toEqual({
      run: false, reason: "workflow", notice: WORKFLOW_NOTICE,
    });
  });

  it("case 5: already drawn is a silent skip — a layout is on screen, nothing to explain", () => {
    expect(redrawDecision(base({ alreadyDrawn: true }))).toEqual({
      run: false, reason: "already_drawn", notice: null,
    });
  });

  it("case 6: an equipment-blocked notice is passed through verbatim", () => {
    const notice = "A saved component is missing from the catalogue.";
    expect(redrawDecision(base({ equipmentNotice: notice }))).toEqual({
      run: false, reason: "equipment_blocked", notice,
    });
  });

  it("case 7: invalid inputs where a validator ran return INVALID_INPUTS_NOTICE", () => {
    expect(redrawDecision(base({ inputsChecked: true, inputsValid: false }))).toEqual({
      run: false, reason: "invalid_inputs", notice: INVALID_INPUTS_NOTICE,
    });
  });

  it("case 8: invalid inputs where no validator ran stay silent (A1)", () => {
    expect(redrawDecision(base({ inputsChecked: false, inputsValid: false }))).toEqual({
      run: false, reason: "invalid_inputs", notice: null,
    });
  });

  it("case 9: no reason and a passing validator is the run case", () => {
    expect(redrawDecision(base())).toEqual({ run: true, reason: "run", notice: null });
  });

  it("case 10: the first reason wins; A2 puts already drawn ahead of every other reason", () => {
    expect(redrawDecision(base({ savedDcLayout: true, workflow: true, inputsValid: false }))).toEqual({
      run: false, reason: "dc_saved", notice: SAVED_DC_NOTICE,
    });
    expect(redrawDecision(base({ alreadyDrawn: true, savedDcLayout: true }))).toEqual({
      run: false, reason: "already_drawn", notice: null,
    });
    expect(redrawDecision(base({ alreadyDrawn: true, equipmentNotice: "blocked" }))).toEqual({
      run: false, reason: "already_drawn", notice: null,
    });
  });

  it("case 11: Claim ↔ Effect — no notice calls the skip a warning or claims a redraw happened", () => {
    const notices = [
      SAVED_DC_NOTICE, DC_HELD_NOTICE, BATTERY_HANDOFF_NOTICE, WORKFLOW_NOTICE, INVALID_INPUTS_NOTICE,
    ];
    for (const notice of notices) {
      expect(notice).not.toMatch(/warning/i);
      expect(notice).not.toMatch(/was redrawn|has been redrawn/);
    }
  });

  it("case 12: the caller's equipment notice comes back as the same string", () => {
    const notice = "A saved component is missing from the catalogue.";
    expect(redrawDecision(base({ equipmentNotice: notice })).notice).toBe(notice);
  });
});
