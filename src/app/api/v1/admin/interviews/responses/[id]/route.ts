/**
 * GET /api/v1/admin/interviews/responses/[id] (EBATT-721 Sprint 2, PRD §7.9; EBATT-868 Sprint 2).
 * Home site → cookie session (API key 403) → requirePlatformRole(…, "admin") → strict `format`
 * query → requirePlatformRole(…, "super_admin") only for the transcript exports → the detail, or
 * 404 response_not_found (also for a withdrawn respondent, whose rows are gone).
 *
 * `admin` reads the default JSON detail; `?format=detail` is the same detail. `?format=csv` and
 * `?format=json` return this response's transcript (not the cohort export) and additionally need
 * `super_admin` (A1). The super_admin gate runs before the loader, so an admin never causes the
 * seven-query read. One audit line of ids, the format and the count; never message text, an
 * identity or a cookie value (A2). Both exports are delivered as attachments with
 * `private, no-store` and `nosniff`; the JSON branch keeps the `apiSuccess` envelope body
 * (EBATT-875).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { csvAttachment } from "@/lib/interviews/export-csv";
import { getResponseDetail } from "@/lib/interviews/response-detail";
import { reviewRefusal, reviewRouteFailure, reviewSuccess } from "@/lib/interviews/review-route";
import { resolveInterviewSession } from "@/lib/interviews/route-context";
import {
  TRANSCRIPT_EXPORT_COLUMNS, TRANSCRIPT_EXPORT_FILE_NAME, TRANSCRIPT_EXPORT_STANDARD,
  transcriptExportCsv, transcriptExportRows,
} from "@/lib/interviews/transcript-export";

export const dynamic = "force-dynamic";

const detailQuery = z.object({ format: z.enum(["detail", "csv", "json"]).default("detail") });
const TRANSCRIPT_JSON_FILE_NAME = "interview-transcript.json";

interface RouteParams { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const query = detailQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!query.success) {
      return reviewRefusal(requestId, 400, "invalid_query", "format is detail, csv or json");
    }
    const { format } = query.data;
    if (format !== "detail") {
      const exportAuthorization = requirePlatformRole(session.context, "super_admin");
      if (!exportAuthorization.authorized) {
        return apiError("authorization_error", exportAuthorization.error, {
          status: exportAuthorization.status, requestId,
        });
      }
    }
    const detail = await getResponseDetail(session.env.DB, (await route.params).id);
    if (detail === null) return reviewRefusal(requestId, 404, "response_not_found", "Response not found");
    if (format === "csv") {
      console.log(JSON.stringify({
        event: "interview_transcript_export", requestId, operatorUserId: session.context.userId,
        responseId: detail.response.id, format, rowCount: detail.transcript.length,
      }));
      return csvAttachment(transcriptExportCsv(detail.transcript), TRANSCRIPT_EXPORT_FILE_NAME);
    }
    if (format === "json") {
      const rows = transcriptExportRows(detail.transcript);
      console.log(JSON.stringify({
        event: "interview_transcript_export", requestId, operatorUserId: session.context.userId,
        responseId: detail.response.id, format, rowCount: rows.length,
      }));
      const response = apiSuccess({ columns: TRANSCRIPT_EXPORT_COLUMNS, rows, rowCount: rows.length }, {
        standard: TRANSCRIPT_EXPORT_STANDARD, requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
      });
      response.headers.set("Content-Disposition", `attachment; filename="${TRANSCRIPT_JSON_FILE_NAME}"`);
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.set("X-Content-Type-Options", "nosniff");
      return response;
    }
    return reviewSuccess(detail, requestId, startTime);
  } catch (error) {
    return reviewRouteFailure("interview_response_read_error", requestId, error);
  }
}
