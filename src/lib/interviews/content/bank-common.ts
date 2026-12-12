/**
 * The common closing question, asked at the end of every guide (EBATT-710 Sprint 1). CC.01 is the
 * text between the double quotes of docs/multi-tenancy/01-TENANT-ARCHETYPES.md §5's
 * "**Common closing question (H9).**" line (:157 at 680dd8aa0), word for word.
 *
 * CC.01 carries since 1 and is part of every set of every guide. A later change to a common question
 * must therefore add a new set version to EVERY guide — never edit CC.01 in place (SPEC §2).
 *
 * Amendment A3: the common closing set is contentStatus "draft" like every guide set, and owner
 * approval is a new set version, never an edit in place.
 */
import { q, type InterviewQuestionEntry } from "./bank-entry";

export const COMMON_QUESTIONS: readonly InterviewQuestionEntry[] = [
  q("CC.01", 1, "If this saved you the time you just described, which would you rather pay: a yearly fee, a fee per lead you accept, or a percentage of orders won? What number makes it a no?"),
];
