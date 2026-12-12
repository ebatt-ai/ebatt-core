/**
 * EBATT-817 (walkthrough PRD D3, OD-6): why the reopen redraw (EBATT-541) did not run, and what the reader
 * can do about it. OD-6 keeps DC-mode redraw out of scope: this module explains a skip; it never causes,
 * re-orders or suppresses a run.
 *
 * Pure and total: the caller passes booleans the Studio already derives, and exactly one reason comes back —
 * the first that applied in the same order the client's skip chain evaluated them. A2 puts "already drawn"
 * first: a layout is on screen and the drawings controls exist, so no skip has a question left to answer.
 * Claim ↔ Effect: the notice names only that reason, and says what the reader can do next.
 */

export type RedrawReason =
  | "run"
  | "already_drawn"
  | "dc_saved"
  | "dc_held"
  | "battery_handoff"
  | "workflow"
  | "equipment_blocked"
  | "invalid_inputs";

export interface RedrawInputs {
  /** Placements were saved in DC mode and no DC system is held: no stored input can redraw it (OD-6). */
  savedDcLayout: boolean;
  /** A held DC system and a DC-mode form: the DC path draws it, not the redraw. */
  dcHeld: boolean;
  /** A battery handed over from the IEEE 485 sizing calculator is in the form. */
  batteryHandoff: boolean;
  /** A legacy workflow state, or a ?workflow= deep link. */
  workflow: boolean;
  /** A Generate already drew a layout before the restore was ready (EBATT-588): nothing to explain. */
  alreadyDrawn: boolean;
  /** A validator ran for the current mode (A1): validateDesignForm / validateRackDesignForm /
   *  equipmentRedrawDecision's equipment check. False where the form has no validator at all. */
  inputsChecked: boolean;
  /** The restored inputs pass the validator that ran (or, unchecked, whatever the caller derived). */
  inputsValid: boolean;
  /** equipmentRedrawDecision's EBATT-608 notice when it blocks the run, else null. */
  equipmentNotice: string | null;
}

export interface RedrawDecision {
  run: boolean;
  reason: RedrawReason;
  /** The sentence to render, or null when there is nothing to explain. */
  notice: string | null;
}

export const SAVED_DC_NOTICE =
  "This project's layout was generated from a DC system. Send the system from the DC system configurator, " +
  "then click Generate Layout to redraw it.";
export const DC_HELD_NOTICE =
  "The layout saved on this project was not redrawn because the project holds a DC system. " +
  "Generate Layout draws the DC system.";
export const BATTERY_HANDOFF_NOTICE =
  "The layout saved on this project was not redrawn while a battery handed over from the IEEE 485 sizing " +
  "calculator is in the form. Click Generate Layout to draw the layout with this battery.";
export const WORKFLOW_NOTICE =
  "The layout saved on this project was not redrawn because this Studio is running inside a workflow. " +
  "Click Generate Layout to draw it.";
export const INVALID_INPUTS_NOTICE =
  "The layout saved on this project was not redrawn because the Studio's inputs for the current mode " +
  "do not pass its checks. Correct the inputs, then click Generate Layout.";

export function redrawDecision(i: RedrawInputs): RedrawDecision {
  if (i.alreadyDrawn) return { run: false, reason: "already_drawn", notice: null };
  if (i.savedDcLayout) return { run: false, reason: "dc_saved", notice: SAVED_DC_NOTICE };
  if (i.dcHeld) return { run: false, reason: "dc_held", notice: DC_HELD_NOTICE };
  if (i.batteryHandoff) return { run: false, reason: "battery_handoff", notice: BATTERY_HANDOFF_NOTICE };
  if (i.workflow) return { run: false, reason: "workflow", notice: WORKFLOW_NOTICE };
  if (i.equipmentNotice !== null) {
    return { run: false, reason: "equipment_blocked", notice: i.equipmentNotice };
  }
  if (!i.inputsValid) {
    return { run: false, reason: "invalid_inputs", notice: i.inputsChecked ? INVALID_INPUTS_NOTICE : null };
  }
  return { run: true, reason: "run", notice: null };
}
