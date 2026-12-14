/**
 * POST /api/v1/user-batteries/confirm
 * Confirm AI-extracted battery data and save to user_batteries table.
 * Auth-gated (any authenticated user), rate-limited (10/min/user).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { confirmExtractionSchema } from "@/lib/user-batteries/schemas";
import {
  getUserExtractionById,
  updateUserExtractionStatus,
  getUserBatteryCount,
  saveUserBatteries,
  MAX_USER_BATTERIES,
} from "@/lib/user-batteries/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// In-memory rate limiter: 10 confirmations per minute per user
const confirmRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 10;

function checkConfirmRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = confirmRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    confirmRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(request: NextRequest): Promise<Response> {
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

    // Auth check
    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Rate limit
    if (!checkConfirmRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Confirmation rate limit: 10 per minute", {
        requestId,
      });
    }

    // Parse and validate request body
    const body = await request.json();
    const validation = confirmExtractionSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: validation.error.issues },
      });
    }

    const { extractionId, manufacturer, batteries, dischargeRates } = validation.data;

    // Verify extraction exists, belongs to user, and is in 'review' status
    const extraction = await getUserExtractionById(
      env.DB,
      extractionId,
      auth.context.userId,
    );

    if (!extraction) {
      return apiError("validation_error", "Extraction not found or access denied", {
        status: 404,
        requestId,
      });
    }

    if (extraction.status !== "review") {
      return apiError(
        "validation_error",
        `Cannot confirm extraction in '${extraction.status}' status. Must be in 'review' status.`,
        { requestId },
      );
    }

    // Battery count limit: current + new <= MAX
    const currentCount = await getUserBatteryCount(env.DB, auth.context.userId);
    if (currentCount + batteries.length > MAX_USER_BATTERIES) {
      const available = MAX_USER_BATTERIES - currentCount;
      return apiError(
        "validation_error",
        `Battery limit exceeded. You have ${currentCount}/${MAX_USER_BATTERIES} batteries. Can add ${available} more, but ${batteries.length} were submitted.`,
        { requestId },
      );
    }

    // Save batteries + discharge rates
    const warnings: string[] = [];
    const batteryIds = await saveUserBatteries(
      env.DB,
      auth.context.userId,
      extractionId,
      manufacturer ?? null,
      batteries,
      dischargeRates,
      extraction.r2_key,
      warnings,
    );

    // Update extraction status to 'confirmed'
    await updateUserExtractionStatus(env.DB, extractionId, {
      status: "confirmed",
    });

    return apiSuccess(
      {
        savedCount: batteryIds.length,
        batteryIds,
        extractionId,
        ...(warnings.length > 0 ? { warnings } : {}),
      },
      { standard: "EBATT-048", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "user_battery_confirm_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
