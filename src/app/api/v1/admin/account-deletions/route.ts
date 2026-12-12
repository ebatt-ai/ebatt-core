/**
 * GET /api/v1/admin/account-deletions (EBATT-889 Sprint 4).
 * Operator staff only: lists the deletion log rows, newest first. The view
 * carries no email, name or subject id. POST answers 404 so a wrong verb is
 * not mistaken for the preview route.
 */
import { NextRequest } from "next/server";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { listDeletions } from "@/lib/account-deletion/log-queries";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }
const getEnv = (): Env | undefined =>
  (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;

async function guardOperator(
  request: NextRequest,
  env: Env,
  requestId: string,
): Promise<{ context: AuthContext } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status,
      requestId,
    });
  }
  return { context: auth.context };
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const guarded = await guardOperator(request, env, requestId);
  if (guarded instanceof Response) return guarded;

  const deletions = await listDeletions(env.DB);
  return apiSuccess({ deletions }, { standard: "EBATT-889", requestId });
}

export async function POST(): Promise<Response> {
  return apiError("validation_error", "Not found", { status: 404 });
}
