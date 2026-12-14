/**
 * Launch-gate rules (EBATT-705 Sprint 1, PRD §7.6). Pure: no D1. Gate state is DERIVED from the
 * confirmation rows and the current content versions, never stored on a cohort or an invitation,
 * so a new checklist or consent version un-confirms every affected cohort. gate-queries.ts holds
 * the same predicate in SQL for IC_S3's claim; gate-queries.test.ts asserts the two agree.
 */
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "./content/consent-texts";
import {
  INTERVIEW_GATE_CHECKLISTS, INTERVIEW_GATE_ITEMS,
  type InterviewGateChecklist, type InterviewGateItem, type InterviewGateItemId,
} from "./content/gate-checklists";
import type { InterviewGateConfirmation } from "./types";
import type { InterviewGuideId } from "./vocab";

export const INTERVIEW_GATE_UNCONFIRMED_REASONS = [
  "never_confirmed", "revoked", "checklist_changed", "consent_text_changed",
] as const;
export type InterviewGateUnconfirmedReason = (typeof INTERVIEW_GATE_UNCONFIRMED_REASONS)[number];

/** The versions a confirmation must cite to be current. */
export interface InterviewGateVersions {
  checklistVersion: string;
  consentTextVersion: string;
}

/** A cohort's derived gate. confirmation: the current row when confirmed, else the newest (or null). */
export interface InterviewGateState extends InterviewGateVersions {
  confirmed: boolean;
  reason: InterviewGateUnconfirmedReason | null;
  confirmation: InterviewGateConfirmation | null;
}

/** The guide's current checklist (PRD §9.2 draft; A1 and A2 at @2, every other guide at @1). */
export function currentGateChecklist(guideId: InterviewGuideId): InterviewGateChecklist {
  return INTERVIEW_GATE_CHECKLISTS[guideId];
}

/** The checklist's items, in checklist order, with precondition and reason. */
export function gateChecklistItems(guideId: InterviewGuideId): InterviewGateItem[] {
  return currentGateChecklist(guideId).itemIds.map((id) => INTERVIEW_GATE_ITEMS[id]);
}

/** The checklist and consent-text versions a current confirmation must cite. */
export function currentGateVersions(guideId: InterviewGuideId): InterviewGateVersions {
  return {
    checklistVersion: currentGateChecklist(guideId).version,
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  };
}

/** True when the row is unrevoked and cites both current versions. */
export function isCurrentConfirmation(
  row: InterviewGateConfirmation, versions: InterviewGateVersions,
): boolean {
  return row.revokedAt === null
    && row.checklistVersion === versions.checklistVersion
    && row.consentTextVersion === versions.consentTextVersion;
}

/** rowsNewestFirst: listGateConfirmations' order. */
export function deriveGateState(
  guideId: InterviewGuideId, rowsNewestFirst: readonly InterviewGateConfirmation[],
): InterviewGateState {
  const versions = currentGateVersions(guideId);
  const current = rowsNewestFirst.find((row) => isCurrentConfirmation(row, versions)) ?? null;
  if (current) return { ...versions, confirmed: true, reason: null, confirmation: current };
  const newest = rowsNewestFirst[0] ?? null;
  return { ...versions, confirmed: false, reason: unconfirmedReason(newest, versions), confirmation: newest };
}

/** Required items not ticked, and ticked items the guide's checklist does not hold. */
export interface GateTickCheck {
  missingItemIds: InterviewGateItemId[];
  unexpectedItemIds: InterviewGateItemId[];
}

/** The ticked check for a guide: missing items in checklist order, unexpected in first-tick order. */
export function checkTickedItems(
  guideId: InterviewGuideId, ticked: readonly InterviewGateItemId[],
): GateTickCheck {
  const required = currentGateChecklist(guideId).itemIds;
  const tickedSet = new Set(ticked);
  return {
    missingItemIds: required.filter((id) => !tickedSet.has(id)),
    unexpectedItemIds: [...tickedSet].filter((id) => !required.includes(id)),
  };
}

function unconfirmedReason(
  newest: InterviewGateConfirmation | null, versions: InterviewGateVersions,
): InterviewGateUnconfirmedReason {
  if (newest === null) return "never_confirmed";
  if (newest.revokedAt !== null) return "revoked";
  if (newest.checklistVersion !== versions.checklistVersion) return "checklist_changed";
  return "consent_text_changed";
}
