/**
 * The validation-interview question bank (EBATT-710 Sprint 1, PRD §7.4). One entry per question of
 * docs/multi-tenancy/01-TENANT-ARCHETYPES.md §5; bank-a1-a3.ts, bank-a4-a7.ts and bank-common.ts
 * carry the entries. `text` is the respondent-visible wording: it is the document's line with the
 * list number (and, for A4.08–A4.11, the leading tag marker) removed, word for word. It is never a
 * tag, an H-id or a K-id; hypothesis tags live in the server-only question-tags.ts (Sprint 2).
 *
 * Ids are stable: `<guide>.<nn>`, two digits, never renumbered or reused. A wording change is a new
 * `rev`; a removal sets `retired` to the first set number it is absent from.
 *
 * Amendment A3: every set this spec ships is contentStatus "draft" until the owner approves it, and
 * approval is a new set version, never an edit in place (the content/gate-checklists.ts pattern).
 * The wording status sits on the set, not on an entry, and gets no schema $def: bank content is
 * content, not a schema record (SPEC §2, "Content types are not schema records").
 */
import type { InterviewGuideId } from "../vocab";

/** Guides that carry a question bank. NS joins with IC_S16 (registration survey). */
export type InterviewBankGuideId = Exclude<InterviewGuideId, "NS">;
/** A question belongs to a guide, or to CC: the common closing question asked at the end of every guide. */
export type InterviewQuestionGroup = InterviewBankGuideId | "CC";

/** A set's wording status (amendment A3); owner approval is a new set version, never an edit. */
export type InterviewBankContentStatus = "draft" | "owner_approved";
/** Every set this spec ships carries this. */
export const INTERVIEW_BANK_CONTENT_STATUS = "draft" satisfies InterviewBankContentStatus;

/** One bank entry (PRD §7.4). text is the respondent-visible wording: never a tag, never an H-id. */
export interface InterviewQuestionEntry {
  id: string;
  group: InterviewQuestionGroup;
  order: number;
  /** The set number of its guide that it entered in. */
  since: number;
  /** The first set number it is absent from; undefined while live. */
  retired?: number;
  rev: number;
  text: string;
  core: boolean;
}

/** Per-guide metadata copied from 01 §5: the "Artefacts:" line word for word, or null (A6). */
export interface InterviewGuideMeta {
  guideId: InterviewBankGuideId;
  artefacts: string | null;
}

const QUESTION_ID = /^(A[1-7]|CC)\.(\d{2})$/;

/** One core question; group and order come from the id so a line cannot disagree with itself. */
export function q(id: string, rev: number, text: string, since = 1): InterviewQuestionEntry {
  const match = QUESTION_ID.exec(id);
  if (!match) throw new Error(`invalid interview question id ${id}`);
  return Object.freeze({
    id, group: match[1] as InterviewQuestionGroup, order: Number(match[2]), since, rev, text, core: true,
  });
}
