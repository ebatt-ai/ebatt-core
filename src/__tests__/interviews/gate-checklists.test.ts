/**
 * EBATT-705 Sprint 1: gate checklist content pin (SPEC §5 Sprint 1 cases 1, 3 and 4; case 2 is
 * removed by amendment A1). A1 makes the snapshot a frozen literal keyed by checklist version:
 * every published version renders exactly the PRD §4 text it was published with, so a wording
 * change requires a new version instead of silently altering a list cohorts already confirmed.
 */
import { describe, expect, it } from "vitest";
import {
  INTERVIEW_GATE_CHECKLISTS, INTERVIEW_GATE_ITEMS, INTERVIEW_GATE_ITEM_IDS,
  type InterviewGateItemId,
} from "@/lib/interviews/content/gate-checklists";
import { INTERVIEW_GUIDE_IDS, type InterviewGuideId } from "@/lib/interviews/vocab";

/** The PRD §9.2 draft lists, one per guide. */
const EXPECTED_ITEM_IDS: Readonly<Record<InterviewGuideId, readonly InterviewGateItemId[]>> = {
  A1: ["G-1", "G-2", "G-3", "G-4", "G-5", "G-6", "G-7"],
  A2: ["G-1", "G-2", "G-3", "G-4", "G-5", "G-6", "G-7"],
  A3: ["G-1", "G-2", "G-3", "G-4", "G-5", "G-7"],
  A4: ["G-1", "G-2", "G-3", "G-4"],
  A5: ["G-1", "G-2", "G-3", "G-4"],
  A6: ["G-1", "G-2", "G-3", "G-4", "G-5", "G-8"],
  A7: ["G-1", "G-2", "G-3", "G-4", "G-5", "G-8"],
  NS: ["G-1", "G-2"],
};

/** The current revision per guide: A1 and A2 moved to @2 when G-6 stopped naming the manufacturer. */
const CURRENT_REVISION: Readonly<Record<InterviewGuideId, number>> = {
  A1: 2, A2: 2, A3: 1, A4: 1, A5: 1, A6: 1, A7: 1, NS: 1,
};

/** Published versions no longer current; their snapshots stay frozen. */
const RETIRED_VERSIONS = ["A1-gate@1", "A2-gate@1"] as const;

/** A1: each published version's frozen text, copied from PRD §4 once and never from the module. */
const GATE_SNAPSHOTS: Readonly<
  Record<string, readonly { id: InterviewGateItemId; precondition: string; reason: string }[]>
> = {
  "A1-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
    { id: "G-5", precondition: "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
      reason: "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)" },
    { id: "G-6", precondition: "An agreement with the manufacturer exists (OD-23, OA-7)",
      reason: "The battery catalogue is one manufacturer's range (src/app/trust/page.tsx:154)" },
    { id: "G-7", precondition: "The three market facts in OA-5 are confirmed",
      reason: "01 §5 requires it before any interview" },
  ],
  "A1-gate@2": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
    { id: "G-5", precondition: "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
      reason: "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)" },
    { id: "G-6", precondition: "An agreement with the manufacturer exists (OD-23, OA-7)",
      reason: "The battery catalogue is one manufacturer's range (src/app/trust/page.tsx:154)" },
    { id: "G-7", precondition: "The three market facts in OA-5 are confirmed",
      reason: "01 §5 requires it before any interview" },
  ],
  "A2-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
    { id: "G-5", precondition: "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
      reason: "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)" },
    { id: "G-6", precondition: "An agreement with the manufacturer exists (OD-23, OA-7)",
      reason: "The battery catalogue is one manufacturer's range (src/app/trust/page.tsx:154)" },
    { id: "G-7", precondition: "The three market facts in OA-5 are confirmed",
      reason: "01 §5 requires it before any interview" },
  ],
  "A2-gate@2": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
    { id: "G-5", precondition: "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
      reason: "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)" },
    { id: "G-6", precondition: "An agreement with the manufacturer exists (OD-23, OA-7)",
      reason: "The battery catalogue is one manufacturer's range (src/app/trust/page.tsx:154)" },
    { id: "G-7", precondition: "The three market facts in OA-5 are confirmed",
      reason: "01 §5 requires it before any interview" },
  ],
  "A3-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
    { id: "G-5", precondition: "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
      reason: "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)" },
    { id: "G-7", precondition: "The three market facts in OA-5 are confirmed",
      reason: "01 §5 requires it before any interview" },
  ],
  "A4-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
  ],
  "A5-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
  ],
  "A6-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
    { id: "G-5", precondition: "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
      reason: "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)" },
    { id: "G-8", precondition: "The \"Demo Fixtures\" label, #709 and #829 are resolved",
      reason: "A specifier will notice each" },
  ],
  "A7-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
    { id: "G-3", precondition: "#1987 is fixed: the Calculation Record no longer throws",
      reason: "The paid deliverable fails" },
    { id: "G-4", precondition: "#1880 is fixed: /trust and the assistant stop saying \"2019–2020\" (IF-A5)",
      reason: "They contradict the configurator" },
    { id: "G-5", precondition: "OD-37 is live: prices older than 24 months read \"price on request\" (R-2)",
      reason: "All 2,183 DC prices are 2019–2020 vintage (migrations/0064:5-7)" },
    { id: "G-8", precondition: "The \"Demo Fixtures\" label, #709 and #829 are resolved",
      reason: "A specifier will notice each" },
  ],
  "NS-gate@1": [
    { id: "G-1", precondition: "Privacy policy and terms pages are live (#240)",
      reason: "The footer links are dead (src/components/layout/Footer.tsx:130-141)" },
    { id: "G-2", precondition: "Consent, invitation and upload wording has been through legal review (§11)",
      reason: "The author's wording in §9.5 is a draft, not advice" },
  ],
};

describe("interview gate checklists (EBATT-705)", () => {
  it("1: defines G-1 … G-8 each with a non-empty precondition and reason", () => {
    expect(Object.keys(INTERVIEW_GATE_ITEMS).sort()).toEqual([...INTERVIEW_GATE_ITEM_IDS].sort());
    for (const id of INTERVIEW_GATE_ITEM_IDS) {
      const gateItem = INTERVIEW_GATE_ITEMS[id];
      expect(gateItem.id, id).toBe(id);
      expect(gateItem.precondition.trim().length, id).toBeGreaterThan(0);
      expect(gateItem.reason.trim().length, id).toBeGreaterThan(0);
    }
  });

  it("3: publishes the PRD §9.2 list per guide at its current version, draft, matching its snapshot", () => {
    for (const guideId of INTERVIEW_GUIDE_IDS) {
      const checklist = INTERVIEW_GATE_CHECKLISTS[guideId];
      expect(checklist.itemIds, guideId).toEqual(EXPECTED_ITEM_IDS[guideId]);
      expect(checklist.version, guideId).toBe(`${guideId}-gate@${CURRENT_REVISION[guideId]}`);
      expect(checklist.contentStatus, guideId).toBe("draft");
      const rendered = checklist.itemIds.map((id) => INTERVIEW_GATE_ITEMS[id]);
      expect(rendered, guideId).toEqual(GATE_SNAPSHOTS[checklist.version]);
    }
    expect(Object.keys(GATE_SNAPSHOTS).sort()).toEqual([
      ...INTERVIEW_GUIDE_IDS.map((guideId) => `${guideId}-gate@${CURRENT_REVISION[guideId]}`),
      ...RETIRED_VERSIONS,
    ].sort());
  });

  it("4: gives every interview guide a checklist and no other key", () => {
    expect(Object.keys(INTERVIEW_GATE_CHECKLISTS).sort()).toEqual([...INTERVIEW_GUIDE_IDS].sort());
  });
});
