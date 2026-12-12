/**
 * Shared steps for the operator routes under /api/v1/admin/interviews/ (EBATT-701, PRD §7.1, §7.9).
 * The platform guard is deliberately NOT here: the admin-route census reads requirePlatformRole from
 * each route.ts (src/__tests__/admin-route-census.test.ts), so every route calls it literally.
 */
import type { NextRequest } from "next/server";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import { DEFAULT_TENANT_ID, resolveTenant } from "@/lib/api/tenant";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

/** The bindings an interview route reads, from the Cloudflare context. */
export interface InterviewRouteEnv {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
  /** Read by the invitation send route only (EBATT-707); a missing key makes every send report false. */
  RESEND_API_KEY?: string;
  /** EBATT-733 test seam, read by the send route only: the e2e capture server's loopback origin. Unset in production. */
  RESEND_API_BASE?: string;
}

/** The env from the opennext Cloudflare context; a missing D1 binding is a 503, not a crash. */
export function interviewRouteEnv(requestId: string): InterviewRouteEnv | Response {
  // any: the opennext context is reached through a Symbol key (.claude/rules/project-stack.md)
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as InterviewRouteEnv | undefined;
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  return env;
}

/** Interview routes are served on the home site only (PRD §7.1); any other tenant host is 404. */
export async function refuseOffHomeSite(
  request: NextRequest,
  env: InterviewRouteEnv,
  requestId: string,
): Promise<Response | null> {
  const tenant = await resolveTenant(request, env);
  if (tenant.id === DEFAULT_TENANT_ID) return null;
  return apiError("validation_error", "Not found", { status: 404, requestId });
}

/** Authenticates and requires a cookie session: an API key proves no verified address (PRD §6). */
export async function requireOperatorSession(
  request: NextRequest,
  env: InterviewRouteEnv,
  requestId: string,
): Promise<AuthContext | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  if (auth.context.authMethod !== "session") {
    return apiError("authorization_error", "Interview routes accept a signed-in session only", {
      status: 403,
      requestId,
      details: { code: "session_required" },
    });
  }
  return auth.context;
}

/** Env → home site → cookie session, in that order. Each route.ts then calls requirePlatformRole literally. */
export async function resolveInterviewSession(
  request: NextRequest,
  requestId: string,
): Promise<{ env: InterviewRouteEnv; context: AuthContext } | Response> {
  const env = interviewRouteEnv(requestId);
  if (env instanceof Response) return env;
  const offSite = await refuseOffHomeSite(request, env, requestId);
  if (offSite) return offSite;
  const context = await requireOperatorSession(request, env, requestId);
  if (context instanceof Response) return context;
  return { env, context };
}
