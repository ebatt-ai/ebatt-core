/**
 * POST /api/v1/validate/battery
 * Validate battery data against EBATT-033 rules without importing.
 * Auth-gated (session or API key). Rate-limited (20/min/user).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { validateBatteryDataSchema } from "@/lib/validation/schemas";
import { validateData } from "@/lib/validation/engine";
import { getRulesForCategories } from "@/lib/validation/rules";
import type { ValidationCategory, ValidationContext } from "@/lib/validation/types";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// In-memory rate limiter (resets on worker restart)
const validateRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 20;

function checkValidateRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = validateRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    validateRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkValidateRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Validation rate limit: 20 per minute", {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const parsed = validateBatteryDataSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }

    const { data, categories } = parsed.data;
    const ruleCategories: ValidationCategory[] = categories ?? ["battery", "discharge_rate"];
    const rules = getRulesForCategories(ruleCategories);

    // Build context for D1-dependent rules
    const context: ValidationContext = {};
    try {
      const modelsResult = await env.DB
        .prepare("SELECT model_name FROM batteries")
        .all<{ model_name: string }>();
      if (modelsResult.results) {
        context.existingModels = new Set(modelsResult.results.map((r) => r.model_name));
      }

      const mfgResult = await env.DB
        .prepare("SELECT name FROM manufacturers")
        .all<{ name: string }>();
      if (mfgResult.results) {
        context.existingManufacturers = mfgResult.results.map((r) => r.name);
      }
    } catch {
      // Graceful degradation: D1-dependent rules will skip
    }

    const result = await validateData(
      data as Record<string, unknown>[],
      rules,
      context,
    );

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-033",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "battery_validation_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
