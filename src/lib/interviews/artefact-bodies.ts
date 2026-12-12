/**
 * Interview artefact route contracts and result shapes (EBATT-727 Sprint 2, SPEC §4.3). Route
 * contracts, not stored records (the rule of respondent-bodies.ts): no `$def`, no table row, and
 * every result names its fields so a column added later cannot leak. Zod only, so `/interview` may
 * `import type` from here.
 *
 * Amendment A6 makes `confirmShare` a REQUIRED `"true"`: a multipart value is always a string, and
 * the upload route (Sprint 3) maps a missing or non-`"true"` value to 400 `share_not_confirmed`.
 * That is a recorded deviation from SPEC §4.3's type annotation.
 */
import { z } from "zod";
import type { InterviewArtefactStatus } from "./vocab";

/** A description longer than this is a 400 `invalid_body`; a blank one is refused too. */
export const ARTEFACT_DESCRIPTION_MAX_CHARS = 500;
/** One artefact id: `iart_` and a UUID (migration 0101's row id). */
export const ARTEFACT_ID = /^iart_[0-9a-f-]{36}$/;

/** A bank question id (content/bank-entry.ts:48). */
const QUESTION_ID = /^(A[1-7]|CC)\.\d{2}$/;

/** The multipart text fields of `POST /me/artefacts`; `.strict()` refuses any other field. */
export const artefactUploadFieldsSchema = z
  .object({
    questionId: z.string().regex(QUESTION_ID).optional(),
    description: z.string().trim().min(1).max(ARTEFACT_DESCRIPTION_MAX_CHARS).optional(),
    confirmShare: z.literal("true"),
  })
  .strict();
export type ArtefactUploadFields = z.infer<typeof artefactUploadFieldsSchema>;

/** The JSON body of `DELETE /me/artefacts`; `.strict()` is the contract. */
export const artefactDeleteSchema = z.object({ artefactId: z.string().regex(ARTEFACT_ID) }).strict();
export type ArtefactDeleteBody = z.infer<typeof artefactDeleteSchema>;

/** One file as its uploader sees it: no key, hash, response id or uploader. */
export interface RespondentArtefactView {
  id: string;
  questionId: string | null;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  description: string | null;
  status: InterviewArtefactStatus;
  createdAt: string;
}

/** `GET /me/artefacts`: the questions that ask for a file (`asked`), the rows, and the limits. */
export interface ArtefactListResult {
  asked: { guideId: string; artefacts: string }[];
  artefacts: RespondentArtefactView[];
  limits: { maxBytes: number; maxFiles: number };
}

/** `DELETE /me/artefacts`: `pendingDeletion` is true when R2 refused the object delete. */
export interface ArtefactDeleteResult { artefactId: string; deleted: boolean; pendingDeletion: boolean }
