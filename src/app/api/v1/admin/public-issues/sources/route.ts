/**
 * GET|PUT /api/v1/admin/public-issues/sources — the operator source panel (EBATT-951 Sprint 4,
 * SPEC §4.7, A1 and A11). `saveSource` owns the identity freeze: the route only maps its typed
 * failure to a 409, so there is no second check to drift. A release PUT is refused before any
 * write unless `securityLabelled: true` accompanies it. The platform guard is literal in this
 * file because the admin-route census reads it here.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  listSources,
  releaseBacklog,
  saveSource,
  type SaveSourceResult,
} from "@/lib/public-issues/operator";
import { resolveAdminRequest, type OperatorRouteEnv } from "@/lib/public-issues/route-context";

export const dynamic = "force-dynamic";

const identityText = z.string().trim().min(1).max(100)
  .regex(/^[A-Za-z0-9_.-]+$/)
  .refine((value) => value !== "." && value !== "..", { message: "Path segment" });
const sourceBodySchema = z.object({
  source: z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9_-]+$/),
  owner: identityText,
  repo: identityText,
  prefix: z.string().trim().regex(/^[A-Za-z0-9]{1,20}$/),
  noticeLiveAt: z.string().datetime().nullable(),
  releaseBacklog: z.literal(true).optional(),
  securityLabelled: z.literal(true).optional(),
}).strict().refine((body) => body.releaseBacklog !== true || body.securityLabelled === true, {
  message: "Releasing the backlog requires the security-labelling confirmation",
  path: ["securityLabelled"],
});

async function authorize(request: NextRequest, requestId: string): Promise<OperatorRouteEnv | Response> {
  const resolved = await resolveAdminRequest(request, requestId);
  if (resolved instanceof Response) return resolved;
  const authorization = requirePlatformRole(resolved.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status, requestId,
    });
  }
  return resolved.env;
}

function invalid(requestId: string, message: string, error: z.ZodError): Response {
  return apiError("validation_error", message, {
    requestId,
    details: {
      issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    },
  });
}

/** Every typed A1 refusal is a 409 `validation_error`; a release is never attempted. */
function refused(failure: Extract<SaveSourceResult, { ok: false }>, requestId: string): Response {
  if (failure.reason === "identity_frozen") {
    return apiError("validation_error", "A source's owner, repo and prefix are fixed after creation", {
      status: 409, requestId, details: { reason: failure.reason, fields: failure.fields },
    });
  }
  const subject = failure.reason === "repository_conflict" ? "Repository" : "Prefix";
  return apiError("validation_error", `${subject} is already used by source ${failure.conflictSource}`, {
    status: 409, requestId, details: { reason: failure.reason, conflictSource: failure.conflictSource },
  });
}

function failed(requestId: string, error: unknown): Response {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "public_issues_sources_error", requestId, error: message }));
  return apiError("internal_error", "An unexpected error occurred", { requestId });
}

function success(result: unknown, requestId: string, startTime: number): Response {
  const responseTimeMs = Math.round(performance.now() - startTime);
  return apiSuccess(result, { standard: "EBATT-951", requestId, responseTimeMs });
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = await authorize(request, requestId);
    if (env instanceof Response) return env;
    const sources = await listSources(env.DB);
    return success({ sources }, requestId, startTime);
  } catch (error) {
    return failed(requestId, error);
  }
}

export async function PUT(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = await authorize(request, requestId);
    if (env instanceof Response) return env;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Body must be JSON", { requestId });
    }
    const parsed = sourceBodySchema.safeParse(body);
    if (!parsed.success) return invalid(requestId, "Invalid source", parsed.error);
    const { source, owner, repo, prefix, noticeLiveAt, releaseBacklog: release } = parsed.data;
    const saved = await saveSource(env.DB, { source, owner, repo, prefix, noticeLiveAt });
    if (!saved.ok) return refused(saved, requestId);
    if (release === true && !(await releaseBacklog(env.DB, source))) {
      return apiError("validation_error", "Source not found", { status: 409, requestId });
    }
    return success({ saved: true }, requestId, startTime);
  } catch (error) {
    return failed(requestId, error);
  }
}
