/**
 * GET /api/v1/admin/interviews/artefacts/[id]/download (EBATT-727 Sprint 4, PRD §7.9, §7.10).
 * Home site → cookie session (an API key is 403 session_required) → requirePlatformRole(…, "admin")
 * → PROJECT_DOCS bound (503) → a stored file of an active respondent → its object → the bytes.
 * Never a public or signed URL. The one success line names the event, request id, operator and
 * artefact only; a throw path is `reviewRouteFailure`'s `{ event, requestId, errorName }` (A7).
 */
import type { NextRequest } from "next/server";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import { resolveInterviewSession } from "@/lib/interviews/route-context";
import { reviewRefusal, reviewRouteFailure } from "@/lib/interviews/review-route";
import { interviewArtefactBucket, openArtefactObject } from "@/lib/interviews/artefact-storage";
import { findStoredArtefact } from "@/lib/interviews/artefact-queries";
import { artefactExtension } from "@/lib/interviews/artefact-files";

export const dynamic = "force-dynamic";

interface RouteParams { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, route: RouteParams): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const bucket = interviewArtefactBucket();
    if (bucket === null) {
      return apiError("internal_error", "File storage is unavailable", {
        status: 503, requestId, details: { code: "storage_unavailable" },
      });
    }
    const artefact = await findStoredArtefact(session.env.DB, (await route.params).id);
    const object = artefact === null ? null : await openArtefactObject(bucket, artefact.r2Key);
    if (artefact === null || object === null) {
      return reviewRefusal(requestId, 404, "artefact_not_found", "File not found");
    }
    console.log(JSON.stringify({
      event: "interview_artefact_download", requestId,
      operatorUserId: session.context.userId, artefactId: artefact.id,
    }));
    return new Response(object.body, {
      status: 200,
      headers: {
        "Content-Type": artefact.contentType,
        "Content-Disposition": `attachment; filename="${artefact.id}.${artefactExtension(artefact.contentType) ?? "bin"}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch (error) {
    return reviewRouteFailure("interview_artefact_download_error", requestId, error);
  }
}
