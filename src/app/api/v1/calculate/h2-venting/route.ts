/**
 * POST /api/v1/calculate/h2-venting
 * EN 50272-2 hydrogen venting calculation endpoint.
 */
import { NextRequest, type NextResponse } from "next/server";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { h2VentingInputSchema } from "@/lib/calculations/shared/schemas";
import { calculateHydrogenVenting } from "@/lib/calculations/server/engine-h2-venting";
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

    // Authenticate (anon-allowed, EBATT-478). Hard failures — CORS 403, bad API
    // key 401, API-key 429 — propagate unchanged (auth-middleware.ts:211-215).
    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Captured up front so the helper below does not depend on control-flow
    // narrowing surviving into a closure.
    const anonId = auth.anon ? auth.context.anonId : null;
    const anonCookieToSet = auth.anon ? auth.anonCookieToSet : undefined;
    let quota: AnonQuotaVerdict | null = null;

    /**
     * Attach the anon Set-Cookie and quota headers to EVERY post-auth response.
     * A response that omits the cookie makes the next request mint a fresh anon
     * id, so the quota silently never engages — the counter resets forever and
     * every unit test still passes. That is why the validation-error exits are
     * wrapped too, not just the 200 and the 429. The pre-auth 503 and the outer
     * catch are deliberately not wrapped — `auth` is not in scope there.
     */
    const withAnonHeaders = (res: NextResponse): NextResponse => {
      if (anonCookieToSet) res.headers.append("Set-Cookie", anonCookieToSet);
      if (quota) {
        res.headers.set("X-Anon-Quota-Limit", String(quota.limit));
        res.headers.set("X-Anon-Quota-Remaining", String(quota.remaining));
      }
      return res;
    };

    // Anonymous callers spend a durable free-use quota. Session and API-key
    // callers are unmetered here (API keys have their own limiter). Consumed
    // BEFORE body parse so a malformed body cannot probe the engine for free
    // (spec §9.3). `quota.limit` rather than ANON_CALC_FREE_USES: the latter is
    // hard-bound to the ieee485 scope (anon-calc-quota.ts:53-56).
    if (anonId) {
      quota = await consumeAnonCalcQuota(env.DB, anonId, "h2venting");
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

    const validation = h2VentingInputSchema.safeParse(body);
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

    // Run calculation
    const result = calculateHydrogenVenting(validation.data);

    const responseTimeMs = Math.round(performance.now() - startTime);

    // One usage event after a real success; never awaited (EBATT-883 A1).
    scheduleBackground(
      recordUsageEvent(env.DB, {
        ...usageContextFromAuth(auth),
        kind: "calc.h2venting",
        synthetic: isSyntheticRequest(request.headers),
      }),
      "usage_event_schedule_failed",
    );

    return withAnonHeaders(
      apiSuccess(result, {
        standard: "EN 50272-2",
        requestId,
        responseTimeMs,
      }),
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "h2_venting_calculation_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
