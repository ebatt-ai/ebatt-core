/**
 * POST /api/v1/admin/public-issues/sync — F05's on-demand sync (EBATT-934). The route runs the
 * same reconcile the 03:00 UTC task runs; `{"full": true}` ignores every last_synced_at for the
 * first load. authenticateRequest → requirePlatformRole(admin) is the boundary; the shipped
 * envelope carries counts only, never a title or body. A missing token is a 503 with
 * success:false, not a 200 with zero counts that would read as "nothing changed".
 *
 * An incremental sync re-redacts and re-classifies only issues GitHub reports as updated since
 * `last_synced_at`. After any change to `redaction_terms`, to tenant, organisation or manufacturer
 * names, or to a source's `notice_live_at` or `backlog_released`, stored rows change only on a full
 * read: send `{"full": true}`, or set that source's `last_synced_at` to NULL so the next nightly
 * reads every issue.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { reconcilePublicIssues } from "@/lib/public-issues/reconcile";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  GITHUB_ISSUES_READ_TOKEN?: string;
  GITHUB_API_BASE?: string;
}

const syncBodySchema = z.object({ full: z.boolean().optional() }).strict();
const NOT_CONFIGURED = "GitHub issue sync is not configured: GITHUB_ISSUES_READ_TOKEN is unset.";

function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Partial<Env> | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  return env as Env;
}

async function resolveOperator(request: NextRequest, env: Env, requestId: string): Promise<true | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: 403, requestId });
  }
  return true;
}

/** A5: the body parse lives here so POST stays inside the 50-line gate; whitespace-only is `{}`. */
async function parseSyncBody(request: NextRequest, requestId: string): Promise<{ full: boolean } | Response> {
  const raw = await request.text();
  let body: unknown = {};
  if (raw.trim() !== "") {
    try {
      body = JSON.parse(raw);
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }
  }
  const parsed = syncBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid sync request", {
      requestId,
      details: {
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
    });
  }
  return { full: parsed.data.full === true };
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;

    const body = await parseSyncBody(request, requestId);
    if (body instanceof Response) return body;

    const result = await reconcilePublicIssues(env.DB, {
      token: env.GITHUB_ISSUES_READ_TOKEN ?? process.env.GITHUB_ISSUES_READ_TOKEN ?? null,
      apiBase: env.GITHUB_API_BASE ?? process.env.GITHUB_API_BASE ?? null,
      full: body.full,
    });
    if (!result.configured) {
      console.log(JSON.stringify({ event: "public_issues_sync", configured: false, requestId }));
      return apiError("internal_error", NOT_CONFIGURED, { status: 503, requestId });
    }
    return apiSuccess(result, {
      standard: "EBATT-934",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "public_issues_sync_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
