/**
 * POST, GET and DELETE /api/v1/interviews/me/artefacts (EBATT-727 Sprint 3-4, SPEC §4.5, PRD §7.10).
 *
 * POST order, and nothing may reorder it: respondent chain → PROJECT_DOCS 503 → declared length
 * 411/413 → state 409 consent_required / 403 upload_not_consented / 409 response_complete →
 * multipart 400 file_required / 400 share_not_confirmed / 400 invalid_body / 413/415 file rule →
 * question 400 question_not_in_set → file cap 409 artefact_limit_reached → R2 put → guarded INSERT
 * → 201, or 409 artefact_not_stored with the object deleted again. GET: chain → state 409/403 → 200
 * with the pinned questions that ask for a file (`asked`), the caller's own rows and the limits.
 * DELETE runs chain → PROJECT_DOCS 503 → state 409/403 → body 400 invalid_body → own row 404
 * artefact_not_found → R2 delete → row delete (`deleted`), or `delete_pending` when R2 refused;
 * a row that is gone by then is 404 too (A7).
 *
 * A caller who did not consent to `upload` gets 403 upload_not_consented at the state check and
 * nothing is stored; since EBATT-727 Sprint 6 offers the mode, that is the no-panel path. This
 * route has no log call of its own: `withRespondent` owns the one `{ event, requestId, errorName }`
 * line (A3).
 *
 * A7: `readUpload` keeps the `File` itself and never copies the whole upload; only the sniff head
 * is read here, and `artefactSha256` / `putArtefactObject` take that Blob. A6: a missing or
 * non-`"true"` `confirmShare` answers 400 share_not_confirmed before the strict schema runs.
 */
import type { NextRequest } from "next/server";
import type { R2Bucket } from "@/lib/cloudflare-types";
import { apiError, apiSuccess } from "@/lib/api/response";
import { withRespondent, type RespondentCaller } from "@/lib/interviews/respondent-route";
import { loadRespondentState, type RespondentState } from "@/lib/interviews/respondent-state";
import { respondentBankView } from "@/lib/interviews/respondent-view";
import {
  ARTEFACT_SNIFF_BYTES,
  INTERVIEW_ARTEFACT_MAX_BYTES,
  INTERVIEW_ARTEFACT_MAX_FILES,
  classifyArtefactFile,
  type ArtefactFileProblem,
} from "@/lib/interviews/artefact-files";
import {
  artefactSha256,
  deleteArtefactObjects,
  interviewArtefactBucket,
  interviewArtefactKey,
  putArtefactObject,
} from "@/lib/interviews/artefact-storage";
import {
  artefactDeleteSchema,
  artefactUploadFieldsSchema,
  type ArtefactDeleteBody,
  type ArtefactDeleteResult,
  type ArtefactListResult,
} from "@/lib/interviews/artefact-bodies";
import {
  deleteOwnArtefactRow,
  findOwnArtefact,
  insertArtefact,
  listOwnArtefacts,
  markOwnArtefactPending,
  newArtefactId,
} from "@/lib/interviews/artefact-queries";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-727";
/** A multipart envelope adds field and boundary bytes (admin/catalogue/evidence/route.ts:24-25). */
const MULTIPART_OVERHEAD_BYTES = 65_536;
type ArtefactRefusalStatus = 400 | 403 | 404 | 409 | 411 | 413 | 415 | 503;
const FILE_REFUSALS: Readonly<Record<ArtefactFileProblem, readonly [ArtefactRefusalStatus, string]>> = {
  file_empty: [400, "That file is empty"],
  file_too_large: [413, "Files may be 20 MB at most"],
  file_type_not_accepted: [415, "Upload a PDF, an image (PNG, JPEG or WebP), a CSV, an XLSX or a DOCX file"],
};

/** The machine code in error.details.code (PRD §6 API); 403 and 503 keep their envelope types. */
function artefactRefusal(requestId: string, status: ArtefactRefusalStatus, code: string, message: string): Response {
  const type = status === 403 ? "authorization_error" : status === 503 ? "internal_error" : "validation_error";
  return apiError(type, message, { status, requestId, details: { code } });
}

/** Consent stage 409, no `upload` in the current consent 403, and for a write a complete interview 409. */
function uploadAccess(state: RespondentState, requestId: string, write: boolean): { respondentId: string } | Response {
  if (state.stage === "consent" || state.respondent === null) {
    return artefactRefusal(requestId, 409, "consent_required", "Accept the current consent notice first");
  }
  if (!state.consent?.modes.includes("upload")) {
    return artefactRefusal(requestId, 403, "upload_not_consented", "You did not choose to upload files for this interview");
  }
  if (write && state.stage === "complete") {
    return artefactRefusal(requestId, 409, "response_complete", "This interview is already complete");
  }
  return { respondentId: state.respondent.id };
}

/** Before the body is read: a declared, integer length within the file cap plus the envelope. */
function lengthRefusal(request: NextRequest, requestId: string): Response | null {
  const declared = request.headers.get("content-length")?.trim() ?? "";
  if (!/^\d+$/.test(declared)) {
    return artefactRefusal(requestId, 411, "length_required", "Send the file as multipart form data with a content length");
  }
  if (Number(declared) > INTERVIEW_ARTEFACT_MAX_BYTES + MULTIPART_OVERHEAD_BYTES) {
    return artefactRefusal(requestId, 413, "file_too_large", FILE_REFUSALS.file_too_large[1]);
  }
  return null;
}

/** A validated upload as the route stores it; A7 holds the File itself, never a byte copy. */
interface Upload {
  file: Blob;
  fileName: string;
  contentType: string;
  questionId: string | null;
  description: string | null;
}

/** One `file`, optional `questionId` and `description`, and the required share confirmation. */
async function readUpload(request: NextRequest, requestId: string): Promise<Upload | Response> {
  const form = await request.formData().catch((): null => null);
  const files = form?.getAll("file") ?? [];
  const file = files[0];
  if (!form || files.length !== 1 || typeof file === "string") {
    return artefactRefusal(requestId, 400, "file_required", "Attach exactly one file in the field named file");
  }
  const fields: Record<string, string> = {};
  for (const [name, value] of form.entries()) if (name !== "file") fields[name] = typeof value === "string" ? value : "";
  if (fields.confirmShare !== "true") {
    return artefactRefusal(requestId, 400, "share_not_confirmed", "Confirm that you may share this file");
  }
  const parsed = artefactUploadFieldsSchema.safeParse(fields);
  if (!parsed.success) {
    return artefactRefusal(requestId, 400, "invalid_body", "Only questionId, description and confirmShare may accompany the file");
  }
  const head = new Uint8Array(await file.slice(0, ARTEFACT_SNIFF_BYTES).arrayBuffer());
  const verdict = classifyArtefactFile({ name: file.name, type: file.type, size: file.size, head });
  if (!verdict.ok) {
    const [status, message] = FILE_REFUSALS[verdict.problem];
    return artefactRefusal(requestId, status, verdict.problem, message);
  }
  return {
    file, fileName: verdict.fileName, contentType: verdict.contentType,
    questionId: parsed.data.questionId ?? null, description: parsed.data.description ?? null,
  };
}

/** The JSON `{ artefactId }` body; anything else (malformed JSON, `{}`, a bare UUID, an extra key) is 400. */
async function readDeleteBody(request: NextRequest, requestId: string): Promise<ArtefactDeleteBody | Response> {
  const raw: unknown = await request.json().catch((): null => null);
  const parsed = artefactDeleteSchema.safeParse(raw);
  return parsed.success
    ? parsed.data
    : artefactRefusal(requestId, 400, "invalid_body", "The body is { artefactId } and nothing else");
}

/** Decision 6: the in-progress pinned response holding the question; undefined when none does. */
function responseFor(state: RespondentState, questionId: string | null): string | null | undefined {
  if (questionId === null) return null;
  return state.pinned.find((entry) => entry.status === "in_progress"
    && entry.set.questions.some((question) => question.id === questionId))?.responseId;
}

/** Put, then the guarded INSERT; the object is deleted again whenever no row was written. */
async function storeUpload(
  caller: RespondentCaller, bucket: R2Bucket, respondentId: string, responseId: string | null, upload: Upload,
): Promise<Response> {
  const db = caller.env.DB;
  if ((await listOwnArtefacts(db, respondentId)).length >= INTERVIEW_ARTEFACT_MAX_FILES) {
    return artefactRefusal(caller.requestId, 409, "artefact_limit_reached", "You have uploaded the most files this interview takes");
  }
  const id = newArtefactId();
  const r2Key = interviewArtefactKey(respondentId, id);
  const sha256 = await artefactSha256(upload.file);
  await putArtefactObject(bucket, r2Key, upload.file, upload.contentType);
  let stored = false;
  try {
    stored = await insertArtefact(db, {
      id, respondentId, responseId, questionId: upload.questionId, r2Key, fileName: upload.fileName,
      contentType: upload.contentType, sizeBytes: upload.file.size, sha256,
      description: upload.description, uploadedBy: caller.context.userId,
    });
  } finally {
    if (!stored) await deleteArtefactObjects(bucket, [{ id, r2Key }]);
  }
  if (!stored) {
    return artefactRefusal(caller.requestId, 409, "artefact_not_stored", "The file was not stored: the interview changed while it uploaded");
  }
  const view = (await listOwnArtefacts(db, respondentId)).find((row) => row.id === id);
  return apiSuccess(view, { status: 201, standard: STANDARD, requestId: caller.requestId,
    responseTimeMs: Math.round(performance.now() - caller.startTime) });
}

export async function POST(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_artefacts_post_error", async (caller) => {
    const bucket = interviewArtefactBucket();
    if (bucket === null) return artefactRefusal(caller.requestId, 503, "storage_unavailable", "File upload is unavailable");
    const tooLong = lengthRefusal(request, caller.requestId);
    if (tooLong) return tooLong;
    const state = await loadRespondentState(caller.env.DB, caller.invitation);
    const access = uploadAccess(state, caller.requestId, true);
    if (access instanceof Response) return access;
    const upload = await readUpload(request, caller.requestId);
    if (upload instanceof Response) return upload;
    const responseId = responseFor(state, upload.questionId);
    if (responseId === undefined) {
      return artefactRefusal(caller.requestId, 400, "question_not_in_set", "That question is not in this interview");
    }
    return storeUpload(caller, bucket, access.respondentId, responseId, upload);
  });
}

/** GET needs no bucket: the questions that ask for a file, the caller's rows and the limits. */
export async function GET(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_artefacts_get_error", async (caller) => {
    const state = await loadRespondentState(caller.env.DB, caller.invitation);
    const access = uploadAccess(state, caller.requestId, false);
    if (access instanceof Response) return access;
    const asked = state.pinned.flatMap((entry) => {
      const view = respondentBankView(entry.set);
      return view.artefacts === null ? [] : [{ guideId: view.guideId, artefacts: view.artefacts }];
    });
    const result: ArtefactListResult = {
      asked,
      artefacts: await listOwnArtefacts(caller.env.DB, access.respondentId),
      limits: { maxBytes: INTERVIEW_ARTEFACT_MAX_BYTES, maxFiles: INTERVIEW_ARTEFACT_MAX_FILES },
    };
    return apiSuccess(result, { standard: STANDARD, requestId: caller.requestId,
      responseTimeMs: Math.round(performance.now() - caller.startTime) });
  });
}

/** DELETE: the caller's own row only; R2 first, then the row, and a refused delete leaves it pending. */
export async function DELETE(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_artefacts_delete_error", async (caller) => {
    const bucket = interviewArtefactBucket();
    if (bucket === null) return artefactRefusal(caller.requestId, 503, "storage_unavailable", "File upload is unavailable");
    const state = await loadRespondentState(caller.env.DB, caller.invitation);
    const access = uploadAccess(state, caller.requestId, true);
    if (access instanceof Response) return access;
    const body = await readDeleteBody(request, caller.requestId);
    if (body instanceof Response) return body;
    const db = caller.env.DB;
    const row = await findOwnArtefact(db, access.respondentId, body.artefactId);
    if (row === null) return artefactRefusal(caller.requestId, 404, "artefact_not_found", "File not found");
    const removal = await deleteArtefactObjects(bucket, [row]);
    const deleted = removal.removedIds.length === 1 && await deleteOwnArtefactRow(db, access.respondentId, row.id);
    const pendingDeletion = !deleted && await markOwnArtefactPending(db, access.respondentId, row.id);
    if (!deleted && !pendingDeletion) {
      return artefactRefusal(caller.requestId, 404, "artefact_not_found", "File not found");
    }
    const result: ArtefactDeleteResult = { artefactId: row.id, deleted, pendingDeletion };
    return apiSuccess(result, { standard: STANDARD, requestId: caller.requestId,
      responseTimeMs: Math.round(performance.now() - caller.startTime) });
  });
}
