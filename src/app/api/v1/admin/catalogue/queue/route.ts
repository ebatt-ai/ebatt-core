/**
 * GET /api/v1/admin/catalogue/queue — the reviewer console's read model (EBATT-714 Sprint 3,
 * spec §4.5). One table and status per request; the resolver runs before the query is parsed, so an
 * anonymous caller is refused 401 rather than told its query is invalid. The read model is queue.ts.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { getReviewQueue, reviewQueueQuerySchema } from "@/lib/catalogue-review/queue";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }

const SESSION_ONLY_ERROR = "The catalogue review queue needs a signed-in operator session; API keys are refused.";

/** CF Workers env via the AsyncLocalStorage context, never globalThis bindings; a missing binding → 503. */
function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Partial<Env> | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  return { DB: env.DB };
}

/** authenticateRequest → requirePlatformRole (one line: census) → session only. */
async function resolveOperator(request: NextRequest, env: Env, requestId: string): Promise<true | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) return apiError("authorization_error", authorization.error, { status: 403, requestId });
  if (auth.context.authMethod !== "session") return apiError("authorization_error", SESSION_ONLY_ERROR, { status: 403, requestId });
  return true;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;

    const parsed = reviewQueueQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid queue query", {
        requestId,
        details: { issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) },
      });
    }
    const queue = await getReviewQueue(env.DB, parsed.data);
    return apiSuccess(queue, { standard: "EBATT-714", requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  } catch (error) {
    console.error(JSON.stringify({ event: "catalogue_queue_error", requestId, error: error instanceof Error ? error.message : String(error) }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
