/**
 * GET /api/v1/admin/public-issues — the operator list (EBATT-951, SPEC §4.3). Authenticate,
 * then the platform guard `requirePlatformRole(…, "admin")` seen by the admin-route census, then
 * a validated query reaches `listPublicIssues`. The shipped envelope carries rows and total only.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { listPublicIssues } from "@/lib/public-issues/operator";
import { resolveAdminRequest } from "@/lib/public-issues/route-context";

export const dynamic = "force-dynamic";

const visibilitySchema = z.enum([
  "all", "shown", "held_security", "held_filter", "held_backlog", "hidden_spam",
]);
const listQuerySchema = z.object({
  visibility: visibilitySchema.default("all"),
  ref: z.string().regex(/^[A-Za-z0-9-]{1,40}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const resolved = await resolveAdminRequest(request, requestId);
    if (resolved instanceof Response) return resolved;
    const authorization = requirePlatformRole(resolved.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const parsed = listQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid list query", {
        requestId,
        details: {
          issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        },
      });
    }
    const filter = { visibility: parsed.data.visibility, limit: parsed.data.limit };
    const list = await listPublicIssues(
      resolved.env.DB,
      parsed.data.ref === undefined ? filter : { ...filter, ref: parsed.data.ref },
    );
    return apiSuccess(list, {
      standard: "EBATT-951",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "public_issues_list_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
