import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  listAllDesignReviewOrders,
  updateDesignReviewOrderStatus,
} from "@/lib/design-review/admin-queries";
import { DESIGN_REVIEW_STATUSES } from "@/lib/design-review/types";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const patchBody = z.object({
  id: z.string().min(1),
  status: z.enum(DESIGN_REVIEW_STATUSES),
});

function resolveEnv(): Env | undefined {
  return (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
}

/** authenticateRequest → requirePlatformRole; null when the caller may proceed. */
async function guardOperator(
  request: NextRequest,
  env: Env,
  requestId: string,
): Promise<Response | null> {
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
  return null;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = resolveEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const denied = await guardOperator(request, env, requestId);
  if (denied) return denied;
  const orders = await listAllDesignReviewOrders(env.DB);
  return apiSuccess({ orders }, { standard: "EBATT-882", requestId });
}

export async function PATCH(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = resolveEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const denied = await guardOperator(request, env, requestId);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const parsed = patchBody.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid request body", { requestId });
  }
  const updated = await updateDesignReviewOrderStatus(
    env.DB,
    parsed.data.id,
    parsed.data.status,
  );
  if (!updated) {
    return apiError("validation_error", "Unknown order", { status: 404, requestId });
  }
  return apiSuccess(
    { id: parsed.data.id, status: parsed.data.status },
    { standard: "EBATT-882", requestId },
  );
}
