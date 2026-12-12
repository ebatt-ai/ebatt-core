/**
 * GET /api/v1/user-batteries
 * List the authenticated user's uploaded batteries (paginated).
 * Auth-gated (any authenticated user), rate-limited (20/min/user).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getUserBatteries } from "@/lib/user-batteries/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// In-memory rate limiter: 20 requests per minute per user
const listRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 20;

function checkListRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = listRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    listRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
    const env: Env = { DB: cfCtx?.DB };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkListRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Rate limit: 20 requests per minute", {
        requestId,
      });
    }

    const batteries = await getUserBatteries(env.DB, auth.context.userId);

    return apiSuccess(
      { batteries, total: batteries.length },
      { standard: "EBATT-048", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "user_battery_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
