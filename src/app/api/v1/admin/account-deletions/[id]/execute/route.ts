/**
 * POST /api/v1/admin/account-deletions/[id]/execute (EBATT-898 Sprint 3).
 * Operator staff only: takes the preview's token and the account email typed back, then runs
 * the deletion batch. Every refusal answers a fixed status and reason without writing; only
 * the rolled-back outcome logs, and no message carries the typed email or the account id.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { executeDeletion, type ExecuteOutcome } from "@/lib/account-deletion/execute";
import type { RefusalCode } from "@/lib/account-deletion/types";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }
interface RouteParams { params: Promise<{ id: string }> }
// The runtime stores the Workers bindings under this symbol and exposes no typed accessor;
// this is the established project pattern (preview/route.ts:20).
const getEnv = (): Env | undefined =>
  (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;

const BODY = z.object({
  token: z.string().min(1).max(128),
  emailTyped: z.string().trim().toLowerCase().email().max(254),
  override: z.object({
    openOrder: z.boolean().default(false), unspentCredits: z.boolean().default(false),
  }).default({ openOrder: false, unspentCredits: false }),
});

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
  return authorization.authorized
    ? { context: auth.context }
    : apiError("authorization_error", authorization.error, { status: 403, requestId });
}

function outcomeResponse(outcome: ExecuteOutcome, requestId: string): Response {
  const reason = (value: string, status: number, message: string, codes?: RefusalCode[]): Response =>
    apiError("validation_error", message, {
      status,
      requestId,
      details: codes ? { reason: value, codes } : { reason: value },
    });

  switch (outcome.kind) {
    case "done":
      return apiSuccess(outcome.result, { standard: "EBATT-898", requestId });
    case "not_found":
      return reason("not_found", 404, "Deletion not found");
    case "token_invalid":
      return reason("token_invalid", 403, "Invalid deletion token");
    case "expired":
      return reason("preview_expired", 409, "The preview has expired");
    case "email_mismatch":
      return reason("email_mismatch", 422, "The typed email does not match the account");
    case "refused":
      return reason("refused", 409, "The account cannot be deleted", outcome.codes);
    case "override_required":
      return reason("override_required", 409, "An override is required", outcome.codes);
    case "stale":
      return reason("preview_stale", 409, "The preview is stale; preview the account again");
    case "rolled_back":
      return reason("batch_rolled_back", 409, "The deletion batch was rolled back");
  }
}

export async function POST(request: NextRequest, route: RouteParams): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const guarded = await guardOperator(request, env, requestId);
  if (guarded instanceof Response) return guarded;

  const parsed = BODY.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError("validation_error", "A valid token and account email are required", { requestId });
  }

  const deletionId = (await route.params).id;
  const outcome = await executeDeletion(env.DB, { deletionId, ...parsed.data });
  if (outcome.kind === "rolled_back") {
    console.error(JSON.stringify({
      event: "account_deletion_batch_rolled_back", requestId, deletionId,
      errorName: outcome.errorName, foreignKey: outcome.foreignKey,
    }));
  }
  return outcomeResponse(outcome, requestId);
}

export async function GET(): Promise<Response> {
  return apiError("validation_error", "Not found", { status: 404 });
}
