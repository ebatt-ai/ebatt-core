/**
 * POST /api/v1/admin/account-deletions/[id]/sweep (EBATT-900 Sprint 3).
 * Operator staff only: deletes the R2 objects queued by the execute batch, row by row,
 * and answers `complete` when the queue is empty. A failure leaves its row pending and
 * is retried by the next call. GET answers 404 so a wrong verb is not mistaken for it.
 */
import { NextRequest } from "next/server";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { pickDeletionBuckets } from "@/lib/account-deletion/r2-lanes";
import { sweepDeletion, type SweepOutcome } from "@/lib/account-deletion/r2-sweep";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS?: R2Bucket;
  DATASHEET_STORAGE?: R2Bucket;
  WORKFLOW_OUTPUTS?: R2Bucket;
}
interface RouteParams { params: Promise<{ id: string }> }

// The runtime stores the Workers bindings under this symbol and exposes no typed accessor;
// this is the established project pattern (preview/route.ts:20).
const getEnv = (): Env | undefined =>
  (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;

async function guardOperator(
  request: NextRequest, env: Env, requestId: string,
): Promise<{ context: AuthContext } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  return authorization.authorized
    ? { context: auth.context }
    : apiError("authorization_error", authorization.error, { status: 403, requestId });
}

function outcomeResponse(outcome: SweepOutcome, requestId: string): Response {
  if (outcome.kind === "done") {
    return apiSuccess(outcome.result, { standard: "EBATT-900", requestId });
  }
  if (outcome.kind === "not_found") {
    return apiError("validation_error", "Deletion not found", {
      status: 404, requestId, details: { reason: "not_found" },
    });
  }
  return apiError("validation_error", "The deletion has not been executed", {
    status: 409, requestId, details: { reason: "not_executed" },
  });
}

export async function POST(request: NextRequest, route: RouteParams): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const guarded = await guardOperator(request, env, requestId);
  if (guarded instanceof Response) return guarded;

  const deletionId = (await route.params).id;
  try {
    return outcomeResponse(
      await sweepDeletion(env.DB, deletionId, pickDeletionBuckets(env)),
      requestId,
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "account_deletion_sweep_failed", requestId,
      errorName: error instanceof Error ? error.name : "Error",
    }));
    return apiError("internal_error", "Sweep failed", { status: 500, requestId });
  }
}

export async function GET(): Promise<Response> {
  return apiError("validation_error", "Not found", { status: 404 });
}
