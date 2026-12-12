/**
 * PATCH /api/v1/admin/public-issues/[ref] — the operator's row decision (EBATT-951, SPEC §4.4).
 * The body is parsed and the ref validated before any write; a `false` from either setter means
 * the row vanished and is a 404. The 200 result is the row after the update. The platform guard is
 * literal in this file because the admin-route census reads it here.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getPublicIssue, setDetailShown, setOperatorOverride } from "@/lib/public-issues/operator";
import { resolveAdminRequest } from "@/lib/public-issues/route-context";

export const dynamic = "force-dynamic";

const REF_PATTERN = /^[A-Za-z0-9-]{1,40}$/;
const rowBodySchema = z.object({
  operatorOverride: z.enum(["show", "hide"]).nullable().optional(),
  detailShown: z.boolean().optional(),
}).strict().refine((body) => body.operatorOverride !== undefined || body.detailShown !== undefined, {
  message: "Nothing to update",
});

function unknownReference(requestId: string): Response {
  return apiError("validation_error", "Unknown reference", { status: 404, requestId });
}

/** Parse and validate the row body before any write (SPEC §4.4). */
async function parseRowBody(
  request: NextRequest,
  requestId: string,
): Promise<z.infer<typeof rowBodySchema> | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("validation_error", "Body must be JSON", { requestId });
  }
  const parsed = rowBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid row update", {
      requestId,
      details: {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."), message: issue.message,
        })),
      },
    });
  }
  return parsed.data;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ ref: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const resolved = await resolveAdminRequest(request, requestId);
    if (resolved instanceof Response) return resolved;
    const authorization = requirePlatformRole(resolved.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, {
        status: authorization.status, requestId,
      });
    }
    const { ref } = await params;
    if (!REF_PATTERN.test(ref)) return unknownReference(requestId);
    const body = await parseRowBody(request, requestId);
    if (body instanceof Response) return body;
    if (body.operatorOverride !== undefined) {
      const stored = await setOperatorOverride(resolved.env.DB, ref, body.operatorOverride);
      if (!stored) return unknownReference(requestId);
    }
    if (body.detailShown !== undefined) {
      const stored = await setDetailShown(resolved.env.DB, ref, body.detailShown);
      if (!stored) return unknownReference(requestId);
    }
    const row = await getPublicIssue(resolved.env.DB, ref);
    if (row === null) return unknownReference(requestId);
    return apiSuccess(row, {
      standard: "EBATT-951", requestId, responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ event: "public_issues_update_error", requestId, error: message }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
