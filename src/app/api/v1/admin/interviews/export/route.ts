/**
 * GET /api/v1/admin/interviews/export (EBATT-726 Sprint 4; SPEC §4.5, decisions 5, 7 and 9; A1, A3).
 * Home site → cookie session (API key 403 session_required) → requirePlatformRole(…, "super_admin") →
 * strict query (400 invalid_query; A1 makes cohortId required) → the cohort exists (404 cohort_not_found)
 * → the A3-budgeted export (409 export_too_large with { limit, charLimit }) → a JSON envelope or a
 * text/csv attachment. One audit line of ids, the format and the count; never an answer, an identity or
 * a body. Nothing here calls a model or writes to R2.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCohort } from "@/lib/interviews/cohort-queries";
import {
  EXPORT_FILE_NAME, INTERVIEW_EXPORT_STANDARD, MODEL_SUMMARY_NOTE,
  interviewExportCsv, loadInterviewExport,
} from "@/lib/interviews/export";
import { csvAttachment } from "@/lib/interviews/export-csv";
import { reviewRefusal, reviewRouteFailure } from "@/lib/interviews/review-route";
import { resolveInterviewSession } from "@/lib/interviews/route-context";

export const dynamic = "force-dynamic";

const ID_MAX = 64;

/** A1: cohortId is required, so one download never spans cohorts. Strict: an unknown key is a 400. */
const exportQuery = z.object({
  cohortId: z.string().min(1).max(ID_MAX),
  format: z.enum(["json", "csv"]).default("json"),
  includeIdentity: z.enum(["true", "false"]).default("false"),
}).strict();

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "super_admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const query = exportQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!query.success) {
      return reviewRefusal(requestId, 400, "invalid_query",
        "Parameters are cohortId, format and includeIdentity");
    }
    const { cohortId, format } = query.data;
    const includeIdentity = query.data.includeIdentity === "true";
    if ((await getCohort(session.env.DB, cohortId)) === null) {
      return reviewRefusal(requestId, 404, "cohort_not_found", "Cohort not found");
    }
    const outcome = await loadInterviewExport(session.env.DB, { cohortId, includeIdentity });
    if (outcome.kind === "too_large") {
      return reviewRefusal(requestId, 409, "export_too_large",
        "This cohort's answers exceed one export's limits",
        { limit: outcome.limit, charLimit: outcome.charLimit });
    }
    console.log(JSON.stringify({
      event: "interview_export", requestId, operatorUserId: session.context.userId,
      cohortId, format, includeIdentity, rowCount: outcome.rows.length,
    }));
    if (format === "csv") {
      return csvAttachment(interviewExportCsv(outcome.columns, outcome.rows), EXPORT_FILE_NAME);
    }
    return apiSuccess({
      columns: outcome.columns, rows: outcome.rows, rowCount: outcome.rows.length,
      includeIdentity, modelSummaryNote: MODEL_SUMMARY_NOTE,
    }, {
      standard: INTERVIEW_EXPORT_STANDARD, requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    return reviewRouteFailure("interview_export_error", requestId, error);
  }
}
