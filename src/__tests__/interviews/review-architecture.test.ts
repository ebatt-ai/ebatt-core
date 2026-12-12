/**
 * EBATT-721 amendment A8 (SPEC §Operator amendments): no module or route this spec writes reaches a
 * model, and the static scan is never a pass over nothing. Nothing in IC_S8 calls, suggests,
 * pre-fills or derives a verdict; the owner records it. A static text scan, no D1 and no mocks: the
 * patterns live only here, under `src/__tests__/`, so they never enter the admin-route census
 * population (`admin-route-census.test.ts`).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
/** A8: every module and route this spec writes. Later sprints append their own files. */
/** EBATT-730 (IC_S12): its console review surfaces; each sprint appends inside this array only. */
const REVIEW_SURFACES_730 = [
  // EBATT-730 Sprint 1: the review request library and the response list.
  "src/lib/interviews/operator-review-api.ts",
  "src/components/admin-interviews/ResponseList.tsx",
  // EBATT-730 Sprint 2: the response read.
  "src/components/admin-interviews/ResponseDetail.tsx",
  // EBATT-730 Sprint 3: the answers and the file list.
  "src/components/admin-interviews/ResponseAnswers.tsx",
  "src/components/admin-interviews/ArtefactList.tsx",
  // EBATT-730 Sprint 4: the record-sheet controls.
  "src/components/admin-interviews/RecordSheetFields.tsx",
  // EBATT-730 Sprint 5: the confirming-call and record-sheet form.
  "src/components/admin-interviews/ReviewForm.tsx",
  // EBATT-730 Sprint 6: the evidence request library (verdict helpers).
  "src/lib/interviews/operator-evidence-api.ts",
  // EBATT-730 Sprint 7: the verdict form.
  "src/components/admin-interviews/VerdictForm.tsx",
  // EBATT-730 Sprint 8: the evidence board.
  "src/components/admin-interviews/EvidenceBoard.tsx",
  // EBATT-730 Sprint 9: the cohort export.
  "src/components/admin-interviews/EvidenceExport.tsx",
];

/** EBATT-731 (IC_S13): its live-entry surfaces; each sprint appends inside this array only. */
const REVIEW_SURFACES_731 = [
  // EBATT-731 Sprint 1: the live-entry request library.
  "src/lib/interviews/operator-entry-api.ts",
  // EBATT-731 Sprint 2: the respondent fieldset.
  "src/components/admin-interviews/LiveEntryRespondent.tsx",
  // EBATT-731 Sprint 3: the answer fieldset and the form's two reads.
  "src/components/admin-interviews/LiveEntryAnswers.tsx",
  "src/components/admin-interviews/useLiveEntrySources.ts",
  // EBATT-731 Sprint 4: the form's drafts and its POST.
  "src/components/admin-interviews/useLiveEntrySubmit.ts",
  // EBATT-731 Sprint 5: the form.
  "src/components/admin-interviews/LiveEntryForm.tsx",
];

/** EBATT-732 (IC_S15): its console surfaces; each sprint appends inside this array only. */
const REVIEW_SURFACES_732 = [
  // Sprint 2: the AI conversation view.
  "src/components/admin-interviews/TranscriptView.tsx",
];

const REVIEW_SURFACES = [
  "src/lib/interviews/review-route.ts",
  "src/lib/interviews/review-queries.ts",
  "src/app/api/v1/admin/interviews/responses/route.ts",
  // EBATT-721 Sprint 2 (A8): the detail read and its route.
  "src/lib/interviews/response-detail.ts",
  "src/app/api/v1/admin/interviews/responses/[id]/route.ts",
  // EBATT-721 Sprint 3 (A8): the review write and its route.
  "src/lib/interviews/review-writer.ts",
  "src/app/api/v1/admin/interviews/responses/[id]/review/route.ts",
  // EBATT-721 Sprint 4 (A8): the verdict write and its route.
  "src/lib/interviews/verdict-queries.ts",
  "src/app/api/v1/admin/interviews/responses/[id]/verdicts/route.ts",
  // EBATT-721 Sprint 5 (A8): the evidence board and its route.
  "src/lib/interviews/evidence-tally.ts",
  "src/app/api/v1/admin/interviews/evidence/route.ts",
  // EBATT-726 Sprint 1 (A2): the operator live-entry writer.
  "src/lib/interviews/operator-entry.ts",
  // EBATT-726 Sprint 2 (A2): the entry-body schema.
  "src/lib/interviews/operator-entry-schema.ts",
  // EBATT-726 Sprint 3 (A2): the export query and its CSV helpers.
  "src/lib/interviews/export-csv.ts",
  "src/lib/interviews/export.ts",
  // EBATT-726 Sprint 4 (A2): the cohort export route.
  "src/app/api/v1/admin/interviews/export/route.ts",
  // EBATT-728 Sprint 1 (A4(b)): the operator console request library and page.
  "src/lib/interviews/operator-api.ts",
  "src/app/admin-interviews/page.tsx",
  // EBATT-728 Sprint 2 (A4(b)): the console shell and the cohort list.
  "src/components/admin-interviews/ConsoleClient.tsx",
  "src/components/admin-interviews/CohortList.tsx",
  // EBATT-728 Sprint 3 (A4(b)): the create-cohort form.
  "src/components/admin-interviews/CohortCreateForm.tsx",
  // EBATT-728 Sprint 4 (A4(b)): the cohort detail.
  "src/components/admin-interviews/CohortDetail.tsx",
  // EBATT-728 Sprint 5 (A4(b)): the read-only launch-gate panel.
  "src/components/admin-interviews/GateChecklist.tsx",
  // EBATT-728 Sprint 6 (A4(b)): the launch-gate actions.
  "src/components/admin-interviews/GateActions.tsx",
  // EBATT-728 Sprint 7 (A4(b)): the add-invitations form.
  "src/components/admin-interviews/InvitationAddForm.tsx",
  // EBATT-728 Sprint 8 (A4(b)): the invitation table.
  "src/components/admin-interviews/InvitationTable.tsx",
  ...REVIEW_SURFACES_730,
  ...REVIEW_SURFACES_731,
  ...REVIEW_SURFACES_732,
];
const FORBIDDEN = /@\/lib\/ai\/|@ai-sdk\/|@anthropic-ai\//;

/**
 * A2(d) (EBATT-726): the live-entry writer and the export module carry no hypothesis tag, so neither
 * may import `content/question-tags.ts` (the operator-only module). Sprint 3 appended `export.ts`.
 */
const TAG_FREE_SURFACES = [
  "src/lib/interviews/operator-entry.ts",
  "src/lib/interviews/export.ts",
];
const TAGS_IMPORT = /content\/question-tags/;

describe("EBATT-721 A8: no review surface reaches a model", () => {
  it("should name only files that exist", () => {
    expect(REVIEW_SURFACES.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
  });

  it("should import no AI module or SDK", () => {
    const hits = REVIEW_SURFACES
      .filter((file) => FORBIDDEN.test(readFileSync(join(ROOT, file), "utf-8")))
      .sort();
    expect(hits).toEqual([]);
  });

  it("EBATT-726 A2(d): the tag-free surfaces should import no content/question-tags", () => {
    const hits = TAG_FREE_SURFACES
      .filter((file) => TAGS_IMPORT.test(readFileSync(join(ROOT, file), "utf-8")))
      .sort();
    expect(hits).toEqual([]);
  });
});
