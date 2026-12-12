/**
 * GET /api/v1/user-batteries/[id] — Single battery with discharge rates.
 * DELETE /api/v1/user-batteries/[id] — Delete battery + discharge rates.
 * Auth-gated (any authenticated user), owner-only.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getUserBatteryById, deleteUserBattery } from "@/lib/user-batteries/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// In-memory rate limiter: 20 reads per minute, 10 deletes per minute
const readRateMap = new Map<string, { count: number; windowStart: number }>();
const deleteRateMap = new Map<string, { count: number; windowStart: number }>();

function checkRateLimit(
  map: Map<string, { count: number; windowStart: number }>,
  userId: string,
  max: number,
): boolean {
  const now = Date.now();
  const entry = map.get(userId);

  if (!entry || now - entry.windowStart > 60_000) {
    map.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= max) return false;
  entry.count++;
  return true;
}

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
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

    if (!checkRateLimit(readRateMap, auth.context.userId, 20)) {
      return apiError("rate_limit_exceeded", "Rate limit: 20 requests per minute", {
        requestId,
      });
    }

    const { id } = await context.params;
    const battery = await getUserBatteryById(env.DB, id, auth.context.userId);

    if (!battery) {
      return apiError("validation_error", "Battery not found", {
        status: 404,
        requestId,
      });
    }

    return apiSuccess(battery, { standard: "EBATT-048", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "user_battery_detail_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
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

    if (!checkRateLimit(deleteRateMap, auth.context.userId, 10)) {
      return apiError("rate_limit_exceeded", "Rate limit: 10 deletes per minute", {
        requestId,
      });
    }

    const { id } = await context.params;
    const deleted = await deleteUserBattery(env.DB, id, auth.context.userId);

    if (!deleted) {
      return apiError("validation_error", "Battery not found", {
        status: 404,
        requestId,
      });
    }

    return apiSuccess(
      { deleted: true, id },
      { standard: "EBATT-048", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "user_battery_delete_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
