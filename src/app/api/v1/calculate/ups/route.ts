/**
 * POST /api/v1/calculate/ups
 * UPS-1 duty sized from a module's constant-power table (EBATT-943, spec §4.6/§5 S5).
 */
import { NextRequest, type NextResponse } from "next/server";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { upsSizingInputSchema } from "@/lib/calculations/shared/ups-schema";
import {
  UPS_STANDARD_LABEL,
  type UpsSizingResult,
} from "@/lib/calculations/shared/ups-sizing-types";
import {
  sizeUpsFromCatalogue,
  UpsSizingInputError,
} from "@/lib/calculations/server/ups/sizing-from-catalogue";
import { batteryVisibilityForTenantId } from "@/lib/batteries/visibility";
import { D1Database } from "@/lib/cloudflare-types";
import {
  consumeAnonCalcQuota,
  type AnonQuotaVerdict,
} from "@/lib/quota/anon-calc-quota";
import { scheduleBackground } from "@/lib/schedule-background";
import { recordUsageEvent, usageContextFromAuth } from "@/lib/usage/record";
import { isSyntheticRequest } from "@/lib/usage/synthetic";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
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

    // Authenticate (anon-allowed). Hard failures propagate unchanged.
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const anonId = auth.anon ? auth.context.anonId : null;
    const anonCookieToSet = auth.anon ? auth.anonCookieToSet : undefined;
    let quota: AnonQuotaVerdict | null = null;

    /**
     * Attach the anon Set-Cookie and quota headers to EVERY post-auth response.
     * A response that omits the cookie makes the next request mint a fresh anon
     * id, so the quota silently never engages. That includes the validation and
     * engine-refusal exits (the inner catch), not just the 200 and the 429. The
     * pre-auth 503 and the outer catch are deliberately not wrapped — `auth` is
     * not in scope there.
     */
    const withAnonHeaders = (res: NextResponse): NextResponse => {
      if (anonCookieToSet) res.headers.append("Set-Cookie", anonCookieToSet);
      if (quota) {
        res.headers.set("X-Anon-Quota-Limit", String(quota.limit));
        res.headers.set("X-Anon-Quota-Remaining", String(quota.remaining));
      }
      return res;
    };

    // Anonymous callers spend a durable free-use quota. Consumed BEFORE body
    // parse so a malformed body cannot probe the engine for free. `quota.limit`
    // rather than ANON_CALC_FREE_USES: the latter is bound to the ieee485 scope.
    if (anonId) {
      quota = await consumeAnonCalcQuota(env.DB, anonId, "ups");
      if (!quota.allowed) {
        return withAnonHeaders(
          apiError(
            "rate_limit_exceeded",
            `Free calculator limit reached (${quota.limit} calculations). Sign up to continue.`,
            { status: 429, requestId },
          ),
        );
      }
    }

    // Parse and validate input
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withAnonHeaders(
        apiError("validation_error", "Invalid JSON in request body", {
          requestId,
        }),
      );
    }

    const validation = upsSizingInputSchema.safeParse(body);
    if (!validation.success) {
      return withAnonHeaders(
        apiError("validation_error", "Input validation failed", {
          requestId,
          details: {
            issues: validation.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
        }),
      );
    }

    // The catalogue read and the sizing method refuse an unsizeable product
    // with an exact text. Keep the anon cookie/quota headers on that 400 (T1).
    let result: UpsSizingResult;
    try {
      const visibility = await batteryVisibilityForTenantId(
        auth.context.tenantId,
        env,
      );
      result = await sizeUpsFromCatalogue(env.DB, visibility, validation.data);
    } catch (error) {
      if (error instanceof UpsSizingInputError) {
        return withAnonHeaders(
          apiError("validation_error", error.message, { requestId }),
        );
      }
      throw error;
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    // One usage event after a real success; never awaited (EBATT-883 A1).
    scheduleBackground(
      recordUsageEvent(env.DB, {
        ...usageContextFromAuth(auth),
        kind: "calc.ups",
        synthetic: isSyntheticRequest(request.headers),
      }),
      "usage_event_schedule_failed",
    );

    return withAnonHeaders(
      apiSuccess(result, {
        standard: UPS_STANDARD_LABEL,
        requestId,
        responseTimeMs,
      }),
    );
  } catch (error) {
    // Defence: the inner catch already owns the header-preserving refusal.
    if (error instanceof UpsSizingInputError) {
      return apiError("validation_error", error.message, { requestId });
    }
    console.error(JSON.stringify({
      event: "ups_calculation_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
