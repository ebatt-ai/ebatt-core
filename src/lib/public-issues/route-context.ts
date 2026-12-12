/**
 * Shared first steps of F06's operator routes (EBATT-951). Env resolution and authentication
 * only: every route.ts calls requirePlatformRole literally, because the admin-route census reads
 * that call from each route file (src/__tests__/admin-route-census.test.ts:97) and must see the
 * platform guard. A missing DB binding is 503; a failed authentication keeps its own status.
 */
import type { NextRequest } from "next/server";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";

export interface OperatorRouteEnv {
  DB: D1Database;
  [key: string]: unknown;
}

export async function resolveAdminRequest(
  request: NextRequest,
  requestId: string,
): Promise<{ env: OperatorRouteEnv; context: AuthContext } | Response> {
  // any: the opennext context is reached through a Symbol key (.claude/rules/project-stack.md)
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as
    | Partial<OperatorRouteEnv>
    | undefined;
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const auth = await authenticateRequest(request, env as OperatorRouteEnv);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  return { env: env as OperatorRouteEnv, context: auth.context };
}
