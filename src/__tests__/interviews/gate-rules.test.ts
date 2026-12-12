/**
 * EBATT-705: pure gate rules (SPEC §5 Sprint 1 cases 8 and 10–14; case 9, checkTickedItems,
 * added in Sprint 2 under amendment A4's 200-line fallback). No clock, no D1: every confirmation
 * is a fixed fixture row.
 */
import { describe, expect, it } from "vitest";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_ITEMS } from "@/lib/interviews/content/gate-checklists";
import {
  checkTickedItems, currentGateVersions, deriveGateState, gateChecklistItems, isCurrentConfirmation,
} from "@/lib/interviews/gate-rules";
import type { InterviewGateConfirmation } from "@/lib/interviews/types";

/** A current A4 confirmation; overrides replace individual fields. */
function confirmation(overrides: Partial<InterviewGateConfirmation> = {}): InterviewGateConfirmation {
  return {
    id: "igc_test_1",
    cohortId: "icoh_test",
    checklistVersion: "A4-gate@1",
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    itemIds: ["G-1", "G-2", "G-3", "G-4"],
    confirmedBy: "user_1",
    confirmedAt: "2026-11-14 00:00:00",
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
    ...overrides,
  };
}

describe("interview gate rules (EBATT-705)", () => {
  it("8: currentGateVersions('A4') cites the A4 checklist and the active consent version", () => {
    expect(currentGateVersions("A4")).toEqual({
      checklistVersion: "A4-gate@1",
      consentTextVersion: "consent@4",
    });
  });

  it("10: no rows derives an unconfirmed gate with reason never_confirmed", () => {
    expect(deriveGateState("A4", [])).toEqual({
      checklistVersion: "A4-gate@1",
      consentTextVersion: "consent@4",
      confirmed: false,
      reason: "never_confirmed",
      confirmation: null,
    });
  });

  it("11: one current row confirms the gate with that row", () => {
    const row = confirmation();
    expect(isCurrentConfirmation(row, currentGateVersions("A4"))).toBe(true);
    const state = deriveGateState("A4", [row]);
    expect(state.confirmed).toBe(true);
    expect(state.reason).toBeNull();
    expect(state.confirmation).toBe(row);
  });

  it("12: the newest row's defect is the unconfirmed reason", () => {
    const revoked = confirmation({ revokedAt: "2026-11-14 01:00:00", revokedBy: "user_2", revokeReason: "regressed" });
    const revokedState = deriveGateState("A4", [revoked]);
    expect(revokedState.confirmed).toBe(false);
    expect(revokedState.reason).toBe("revoked");
    expect(revokedState.confirmation).toBe(revoked);

    const oldChecklist = confirmation({ checklistVersion: "A4-gate@0" });
    const checklistState = deriveGateState("A4", [oldChecklist]);
    expect(checklistState.confirmed).toBe(false);
    expect(checklistState.reason).toBe("checklist_changed");
    expect(checklistState.confirmation).toBe(oldChecklist);

    const oldConsent = confirmation({ consentTextVersion: "consent@0" });
    const consentState = deriveGateState("A4", [oldConsent]);
    expect(consentState.confirmed).toBe(false);
    expect(consentState.reason).toBe("consent_text_changed");
    expect(consentState.confirmation).toBe(oldConsent);

    // EBATT-845: the switch from consent@1 to consent@2 is derived un-confirmation, not gate code.
    const previousConsent = confirmation({ consentTextVersion: "consent@1" });
    const previousState = deriveGateState("A4", [previousConsent]);
    expect(previousState.confirmed).toBe(false);
    expect(previousState.reason).toBe("consent_text_changed");
    expect(previousState.confirmation).toBe(previousConsent);
  });

  it("13: a stale unrevoked row beside a newer current row still confirms with the current row", () => {
    const current = confirmation();
    const stale = confirmation({ id: "igc_test_0", checklistVersion: "A4-gate@0" });
    const state = deriveGateState("A4", [current, stale]);
    expect(state.confirmed).toBe(true);
    expect(state.confirmation).toBe(current);
  });

  it("14: gateChecklistItems('NS') returns G-1 and G-2 in order with their text", () => {
    expect(gateChecklistItems("NS")).toEqual([INTERVIEW_GATE_ITEMS["G-1"], INTERVIEW_GATE_ITEMS["G-2"]]);
  });

  it("T10: a consent@2 confirmation is un-confirmed by the consent@4 move, no gate code changed", () => {
    const state = deriveGateState("A4", [confirmation({ consentTextVersion: "consent@2" })]);
    expect(state.confirmed).toBe(false);
    expect(state.reason).toBe("consent_text_changed");
    expect(currentGateVersions("A4").consentTextVersion).toBe("consent@4");
  });

  it("T11: a consent@3 confirmation is un-confirmed by the consent@4 move, no gate code changed", () => {
    const state = deriveGateState("A4", [confirmation({ consentTextVersion: "consent@3" })]);
    expect(state.confirmed).toBe(false);
    expect(state.reason).toBe("consent_text_changed");
    expect(currentGateVersions("A4").consentTextVersion).toBe("consent@4");
  });

  it("9: checkTickedItems reports missing and unexpected items, and ignores a duplicate tick", () => {
    expect(checkTickedItems("A4", ["G-1", "G-2", "G-3"])).toEqual({
      missingItemIds: ["G-4"],
      unexpectedItemIds: [],
    });
    expect(checkTickedItems("A4", ["G-1", "G-2", "G-3", "G-4", "G-5"])).toEqual({
      missingItemIds: [],
      unexpectedItemIds: ["G-5"],
    });
    expect(checkTickedItems("A4", ["G-1", "G-1", "G-2", "G-3", "G-4"])).toEqual({
      missingItemIds: [],
      unexpectedItemIds: [],
    });
  });
});
