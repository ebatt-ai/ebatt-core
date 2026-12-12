/**
 * POST /api/v1/admin/account-deletions/preview (EBATT-889 Sprint 4).
 * Operator staff only: resolves an account by email and returns the deletion
 * scope counts, refusals, one-time token and external-systems checklist. The
 * only write is one `account_deletions` row. GET answers 404 so a wrong verb is
 * not mistaken for the log route.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { createPreview } from "@/lib/account-deletion/preview";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }
const getEnv = (): Env | undefined =>
  (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;

const BODY = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  subjectKind: z.enum(["user", "manufacturer_user"]).default("user"),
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
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status,
      requestId,
    });
  }
  return { context: auth.context };
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const guarded = await guardOperator(request, env, requestId);
  if (guarded instanceof Response) return guarded;

  const parsed = BODY.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError(
      "validation_error",
      "email must be a valid email address and subjectKind must be user or manufacturer_user",
      { requestId },
    );
  }

  const outcome = await createPreview(env.DB, {
    email: parsed.data.email,
    operatorUserId: guarded.context.userId,
    subjectKind: parsed.data.subjectKind,
  });
  if (outcome.kind === "not_found") {
    return apiError("validation_error", "Account not found", { status: 404, requestId });
  }
  if (outcome.kind === "ambiguous") {
    return apiError("validation_error", "More than one account matches", { status: 409, requestId });
  }
  return apiSuccess(outcome.preview, { standard: "EBATT-889", requestId });
}

export async function GET(): Promise<Response> {
  return apiError("validation_error", "Not found", { status: 404 });
}
