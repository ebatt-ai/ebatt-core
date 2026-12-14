/**
 * Launch-gate checklists (EBATT-705 Sprint 1, PRD §4, §9.2). Content, not D1 rows (plan decision
 * D5): the owner ticks a cohort's checklist through the gate route and the confirmation row cites
 * the version. Item text is PRD §4's; the per-guide lists are the PRD §9.2 draft (open ruling R-7).
 * A changed list is a NEW version for that guide, which un-confirms its cohorts (PRD §7.6). Never
 * edit a published version in place: gate-checklists.test.ts pins every list.
 * Amendment A3: every checklist carries contentStatus, "draft" for every @1 version until the
 * owner approves the wording; approval is a new version, never an edit in place.
 */
import type { InterviewGuideId } from "../vocab";

export const INTERVIEW_GATE_ITEM_IDS = ["G-1", "G-2", "G-3", "G-4", "G-5", "G-6", "G-7", "G-8"] as const;
export type InterviewGateItemId = (typeof INTERVIEW_GATE_ITEM_IDS)[number];

/** One launch-gate precondition and why it holds sends back. */
export interface InterviewGateItem {
  id: InterviewGateItemId;
  precondition: string;
  reason: string;
}

/** A checklist's wording status (A3): draft until the owner approves it as a new version. */
export type InterviewGateContentStatus = "draft" | "owner_approved";

/** The items a guide's cohorts must confirm, under the version a confirmation row cites. */
export interface InterviewGateChecklist {
  guideId: InterviewGuideId;
  version: string;
  contentStatus: InterviewGateContentStatus;
  itemIds: readonly InterviewGateItemId[];
}

function item(id: InterviewGateItemId, precondition: string, reason: string): InterviewGateItem {
  return { id, precondition, reason };
}

function checklist(
  guideId: InterviewGuideId, revision: number, itemIds: readonly InterviewGateItemId[],
  contentStatus: InterviewGateContentStatus = "draft",
): InterviewGateChecklist {
  return { guideId, version: `${guideId}-gate@${revision}`, contentStatus, itemIds };
}

export const INTERVIEW_GATE_ITEMS: Readonly<Record<InterviewGateItemId, InterviewGateItem>> = {
  "G-1": item("G-1", "Privacy policy and terms pages are live (#240)",
    "The footer links are dead (src/components/layout/Footer.tsx:130-141)"),
  "G-2": item("G-2", "Consent, invitation and upload wording has been through legal review (§11)",
    "The author's wording in §9.5 is a draft, not advice"),
  "G-3": item("G-3", "#1987 is fixed: the Calculation Record no longer throws", "The paid deliverable fails"),
  "G-4": item("G-4", "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
    "They contradict the configurator"),
  "G-5": item("G-5", "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
    "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)"),
  "G-6": item("G-6", "An agreement with the manufacturer exists (OD-23, OA-7)",
    "The battery catalogue is one manufacturer's range (src/app/trust/page.tsx:154)"),
  "G-7": item("G-7", "The three market facts in OA-5 are confirmed", "01 §5 requires it before any interview"),
  "G-8": item("G-8", "The \"Demo Fixtures\" label, #709 and #829 are resolved", "A specifier will notice each"),
};

const G1_TO_G4: readonly InterviewGateItemId[] = ["G-1", "G-2", "G-3", "G-4"];
const G1_TO_G5: readonly InterviewGateItemId[] = [...G1_TO_G4, "G-5"];
const G1_TO_G7: readonly InterviewGateItemId[] = [...G1_TO_G5, "G-6", "G-7"];

/** The current checklist per guide (PRD §9.2). Registration cohorts use NS. */
export const INTERVIEW_GATE_CHECKLISTS: Readonly<Record<InterviewGuideId, InterviewGateChecklist>> = {
  // @2 (2026-12-14): G-6 names "the manufacturer", as the published ebatt-core does. No A1 or A2
  // cohort existed, so the bump un-confirmed nothing.
  A1: checklist("A1", 2, G1_TO_G7),
  A2: checklist("A2", 2, G1_TO_G7),
  A3: checklist("A3", 1, [...G1_TO_G5, "G-7"]),
  A4: checklist("A4", 1, G1_TO_G4),
  A5: checklist("A5", 1, G1_TO_G4),
  A6: checklist("A6", 1, [...G1_TO_G5, "G-8"]),
  A7: checklist("A7", 1, [...G1_TO_G5, "G-8"]),
  NS: checklist("NS", 1, ["G-1", "G-2"]),
};
