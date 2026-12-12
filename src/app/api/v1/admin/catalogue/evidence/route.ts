/**
 * POST /api/v1/admin/catalogue/evidence — store an evidence document (EBATT-714 Sprint 2, spec §4.3).
 * A signed-in operator admin uploads a PDF (multipart) or an https URL (JSON, mirrored through the
 * Atlas guards); the resolver runs first, so a 401/403/503 wins and the API-key path writes nothing.
 * A2: the multipart branch checks content-length before `formData()`. A6: media type is split on ";".
 * Sprint 6 adds GET, which lists the newest stored documents for the action form's select (§4.3).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";
import { evidenceMetadataSchema, evidenceUrlRequestSchema, type EvidenceMetadata } from "@/lib/products/evidence-types";
import { listEvidenceDocuments, storeMirroredEvidence, storeUploadedEvidence, type EvidenceStoreOutcome } from "@/lib/products/evidence-store";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database; DATASHEET_STORAGE: R2Bucket }

const SESSION_ONLY_ERROR = "Catalogue evidence needs a signed-in operator session; API keys are refused.";
const CONTENT_TYPE_ERROR = "Send multipart/form-data with a PDF file, or JSON with an https url";
const UPLOAD_SIZE_ERROR = "The upload's content-length is missing, not an integer, or over the upload limit";
/** A multipart envelope adds field and boundary bytes; A2's bound is the file cap plus this. */
const MULTIPART_OVERHEAD_BYTES = 65_536;

/** CF Workers env via the AsyncLocalStorage context, never globalThis bindings; a missing binding → 503. */
function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Partial<Env> | undefined;
  if (!env?.DB || !env.DATASHEET_STORAGE) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  return { DB: env.DB, DATASHEET_STORAGE: env.DATASHEET_STORAGE };
}

/** authenticateRequest → requirePlatformRole (one line: census) → session only. */
async function resolveOperator(request: NextRequest, env: Env, requestId: string): Promise<{ userId: string } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) return apiError("authorization_error", authorization.error, { status: 403, requestId });
  if (auth.context.authMethod !== "session") return apiError("authorization_error", SESSION_ONLY_ERROR, { status: 403, requestId });
  return { userId: auth.context.userId };
}

/** The multipart way in; a string is the 400 message. Nothing is stored on a string return. */
async function readUpload(request: NextRequest): Promise<{ metadata: EvidenceMetadata; bytes: ArrayBuffer } | string> {
  const form = await request.formData().catch((): null => null);
  if (form === null) return "Invalid multipart body";
  const file = form.get("file");
  if (!file || typeof file === "string") return "A PDF file is required (multipart field: file)";
  if (file.size > MAX_UPLOAD_BYTES) return `The file exceeds ${MAX_UPLOAD_BYTES} bytes`;
  const field = (name: string): string | undefined => {
    const value = form.get(name);
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
  };
  const parsed = evidenceMetadataSchema.safeParse({
    documentType: field("documentType"), title: field("title"), issuer: field("issuer"), issuedDate: field("issuedDate"),
  });
  if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
  return { metadata: parsed.data, bytes: await file.arrayBuffer() };
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;

    const mediaType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    let outcome: EvidenceStoreOutcome;
    if (mediaType === "multipart/form-data") {
      const declared = request.headers.get("content-length");
      const oversize = declared === null || !/^\d+$/.test(declared.trim()) || Number(declared) > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES;
      if (oversize) return apiError("validation_error", UPLOAD_SIZE_ERROR, { requestId });
      const upload = await readUpload(request);
      if (typeof upload === "string") return apiError("validation_error", upload, { requestId });
      outcome = await storeUploadedEvidence(env.DB, env.DATASHEET_STORAGE, upload.metadata, upload.bytes);
    } else if (mediaType === "application/json") {
      let body: unknown = undefined;
      try { body = await request.json(); } catch { return apiError("validation_error", "Invalid JSON body", { requestId }); }
      const parsed = evidenceUrlRequestSchema.safeParse(body);
      if (!parsed.success) {
        return apiError("validation_error", "Invalid evidence request", {
          requestId,
          details: { issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) },
        });
      }
      outcome = await storeMirroredEvidence(env.DB, env.DATASHEET_STORAGE, parsed.data);
    } else {
      return apiError("validation_error", CONTENT_TYPE_ERROR, { requestId });
    }

    if (outcome.kind === "invalid") return apiError("validation_error", outcome.message, { requestId });
    if (outcome.kind === "unreachable") return apiError("validation_error", outcome.message, { status: 422, requestId });
    const { document } = outcome;
    console.info(JSON.stringify({ event: "catalogue_evidence_stored", requestId, userId: operator.userId, documentId: document.id, sha256: document.sha256 }));
    return apiSuccess({ document }, { standard: "EBATT-714", requestId, responseTimeMs: Math.round(performance.now() - startTime), status: 201 });
  } catch (error) {
    console.error(JSON.stringify({ event: "catalogue_evidence_error", requestId, error: error instanceof Error ? error.message : String(error) }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

/**
 * GET /api/v1/admin/catalogue/evidence — the newest stored evidence documents (spec §4.3). Same
 * resolver as POST, so a 503/401/403 wins; the list feeds the action form's document select.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;
    const documents = await listEvidenceDocuments(env.DB);
    return apiSuccess({ documents }, { standard: "EBATT-714", requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  } catch (error) {
    console.error(JSON.stringify({ event: "catalogue_evidence_error", requestId, error: error instanceof Error ? error.message : String(error) }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
