/**
 * POST /api/v1/admin/catalogue/reviews — the reviewer action (EBATT-711 Sprint 4, spec §4.5).
 *
 * OD-36 / DV-6: a review status rises only through a named operator action that records evidence,
 * and only a signed-in operator admin may take it. `resolveReviewer` requires a platform role and an
 * operator-org membership, then refuses the API-key path; the write is Sprint 3's
 * `applyCatalogueReview`, which repeats the operator rule inside the database and refuses a stale
 * read. The evidence pre-check composes the products module's join fragment instead of naming the
 * registry table here (EBATT-687's confinement test scans this file's raw text; plan D2).
 *
 * Sprint 5 adds GET /api/v1/admin/catalogue/reviews?table=…&id=…, which reads one row's review
 * history (spec §4.6) under the same session-only operator resolver: the history carries evidence
 * and reviewer emails, so it is never served on the API-key path.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR, requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { isReviewableTable } from "@/lib/catalogue-review/descriptors";
import { getReviewHistory } from "@/lib/catalogue-review/history";
import type { ReviewRequest } from "@/lib/catalogue-review/schemas";
import { reviewRequestSchema } from "@/lib/catalogue-review/schemas";
import {
  applyCatalogueReview,
  type CatalogueReviewInput,
  type CatalogueReviewOutcome,
  type ReviewEvidence,
} from "@/lib/catalogue-review/review-write";
import { productDocumentEvidenceJoinSql } from "@/lib/products/registry-writer";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const SESSION_ONLY_ERROR = "The reviewer action needs a signed-in operator session; API keys are refused.";
const STALE_MESSAGE =
  "A row changed or no longer exists since you read it; nothing was written. Read the row again.";
const EVIDENCE_MISSING_MESSAGE =
  "verified needs an evidence title, a document date and a source; the stored document lacks one";
const HISTORY_QUERY_ERROR = "table and id are required";

/** CF Workers env; a missing D1 binding is a 503, not a crash (the review-queue route pattern). */
function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  return env;
}

/** authenticateRequest → requirePlatformRole (one line, census) → session only (DV-6). */
async function resolveReviewer(
  request: NextRequest,
  env: Env,
  requestId: string,
): Promise<{ userId: string; email: string } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: 403, requestId });
  }
  if (auth.context.authMethod !== "session") {
    return apiError("authorization_error", SESSION_ONLY_ERROR, { status: 403, requestId });
  }
  return { userId: auth.context.userId, email: auth.context.email };
}

/**
 * Does the evidence document exist? The registry table is named only by the products module
 * (EBATT-687 A3): an inline read here would red products-sql-confinement.test.ts, which scans raw
 * text. `(SELECT 1 AS one)` is the join's left side, so the fragment yields a valid statement.
 */
async function evidenceDocumentExists(db: D1Database, documentId: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT d.id FROM (SELECT 1 AS one) AS probe ${productDocumentEvidenceJoinSql("?1")} WHERE d.id IS NOT NULL`)
    .bind(documentId)
    .first<{ id: string }>();
  return row !== null;
}

/** The parsed body as the write path's input: every evidence key present, absent ones null. */
function toReviewInput(
  request: ReviewRequest,
  reviewer: { userId: string; email: string },
): CatalogueReviewInput {
  const evidence: ReviewEvidence = {
    documentId: request.evidence?.documentId ?? null,
    title: request.evidence?.title ?? null,
    documentDate: request.evidence?.documentDate ?? null,
    sourceUrl: request.evidence?.sourceUrl ?? null,
    sha256: request.evidence?.sha256 ?? null,
  };
  return { table: request.table, status: request.status, rows: request.rows, evidence, note: request.note ?? null, reviewer };
}

/** Each `applyCatalogueReview` outcome mapped to the shipped envelope (plan D5). */
function outcomeResponse(
  outcome: CatalogueReviewOutcome,
  request: ReviewRequest,
  requestId: string,
  responseTimeMs: number,
): Response {
  if (outcome.kind === "stale") return apiError("validation_error", STALE_MESSAGE, { status: 409, requestId });
  if (outcome.kind === "forbidden") return apiError("authorization_error", OPERATOR_ONLY_ERROR, { status: 403, requestId });
  if (outcome.kind === "evidence_missing") return apiError("validation_error", EVIDENCE_MISSING_MESSAGE, { requestId });
  return apiSuccess(
    { table: request.table, status: request.status, reviewed: outcome.reviewed },
    { standard: "EBATT-711", requestId, responseTimeMs },
  );
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const reviewer = await resolveReviewer(request, env, requestId);
    if (reviewer instanceof Response) return reviewer;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }
    const parsed = reviewRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid review request", {
        requestId,
        details: {
          issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        },
      });
    }
    const input = toReviewInput(parsed.data, reviewer);
    if (input.evidence.documentId !== null && !(await evidenceDocumentExists(env.DB, input.evidence.documentId))) {
      return apiError("validation_error", "Evidence document not found", { requestId });
    }
    const outcome = await applyCatalogueReview(env.DB, input);
    return outcomeResponse(outcome, parsed.data, requestId, Math.round(performance.now() - startTime));
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "catalogue_review_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

/**
 * GET /api/v1/admin/catalogue/reviews?table={table}&id={rowId} — one row's review history
 * (spec §4.6). Same resolver as POST, so a 503/401/403 wins over a malformed query exactly as it
 * does there; then an unknown table or empty id is a 400, and the read is Sprint 5's
 * `getReviewHistory`.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const reviewer = await resolveReviewer(request, env, requestId);
    if (reviewer instanceof Response) return reviewer;

    const table = request.nextUrl.searchParams.get("table") ?? "";
    const id = (request.nextUrl.searchParams.get("id") ?? "").trim();
    if (!isReviewableTable(table) || id === "") {
      return apiError("validation_error", HISTORY_QUERY_ERROR, { requestId });
    }
    const history = await getReviewHistory(env.DB, table, id);
    return apiSuccess(history, {
      standard: "EBATT-711",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "catalogue_review_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
