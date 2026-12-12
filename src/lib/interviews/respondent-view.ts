/**
 * What a respondent may see of a bank set (EBATT-710 Sprint 5, PRD §7.4). An allow-list, never a
 * spread, so a field added to InterviewQuestionEntry later cannot leak to a respondent. Must never
 * import content/question-tags.ts (the transitive test in respondent-view.test.ts asserts it).
 * contentStatus is the set's wording status (amendment A3) and is not a tag.
 */
import type { InterviewBankContentStatus, InterviewBankGuideId } from "./content/bank-entry";
import type { InterviewBankSet } from "./content/question-bank";

export interface RespondentQuestion {
  id: string;
  order: number;
  rev: number;
  text: string;
  core: boolean;
}

export interface RespondentBankView {
  view: "respondent";
  guideId: InterviewBankGuideId;
  version: string;
  artefacts: string | null;
  contentStatus: InterviewBankContentStatus;
  questions: readonly RespondentQuestion[];
}

export function respondentBankView(set: InterviewBankSet): RespondentBankView {
  return {
    view: "respondent",
    guideId: set.guideId,
    version: set.version,
    artefacts: set.artefacts,
    contentStatus: set.contentStatus,
    questions: set.questions.map((entry) => ({
      id: entry.id,
      order: entry.order,
      rev: entry.rev,
      text: entry.text,
      core: entry.core,
    })),
  };
}
