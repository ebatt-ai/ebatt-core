/**
 * POST /api/v1/calculate/raps
 * ADR-078 CYC-1 cycling-duty (RAPS) sizing endpoint (EBATT-941, spec §4.6).
 */
import { NextRequest, type NextResponse } from "next/server";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { rapsInputSchema } from "@/lib/calculations/shared/raps-schema";
import {
  RapsSizingInputError,
  type RapsLeadAcidProduct,
  type RapsSizingResult,
} from "@/lib/calculations/shared/raps-types";
import { sizeRaps } from "@/lib/calculations/server/raps/size-raps";
import { D1Database } from "@/lib/cloudflare-types";
import {
  consumeAnonCalcQuota,
  type AnonQuotaVerdict,
} from "@/lib/quota/anon-calc-quota";
import { getBatteryById } from "@/lib/batteries/queries";
import { batteryVisibilityForTenantId } from "@/lib/batteries/visibility";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";
import { scheduleBackground } from "@/lib/schedule-background";
import { recordUsageEvent, usageContextFromAuth } from "@/lib/usage/record";
import { isSyntheticRequest } from "@/lib/usage/synthetic";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

/**
 * The catalogue row the CYC-1 100-hour resolver reads. Module-private on
 * purpose: a Next.js `route.ts` may only export route symbols plus `dynamic`,
 * so an extra export fails the build's route-type check (spec §4.6).
 */
function toLeadAcidProduct(found: {
  battery: BatteryRow;
  discharge_rates: DischargeRateMap;
}): RapsLeadAcidProduct {
  const { battery } = found;
  if (battery.chemistry !== "VRLA" && battery.chemistry !== "VLA") {
    throw new RapsSizingInputError(
      `Catalogue battery ${battery.model_name} is ${battery.chemistry}; CYC-1 sizes VRLA, VLA and LFP only`,
    );
  }
  return {
    modelName: battery.model_name,
    chemistry: battery.chemistry,
    nominalCapacityAh: battery.nominal_capacity_ah,
    capacityRateHours: battery.rating_basis?.capacity_rate_hours ?? null,
    dischargeRates: found.discharge_rates,
  };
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

    // Authenticate (anon-allowed). Hard failures — CORS 403, bad API key 401,
    // API-key 429 — propagate unchanged (auth-middleware.ts:211-215).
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

    // Anonymous callers spend a durable free-use quota. Session and API-key
    // callers are unmetered here (API keys have their own limiter). Consumed
    // BEFORE body parse so a malformed body cannot probe the engine for free.
    // `quota.limit` rather than ANON_CALC_FREE_USES: the latter is hard-bound
    // to the ieee485 scope (anon-calc-quota.ts:71).
    if (anonId) {
      quota = await consumeAnonCalcQuota(env.DB, anonId, "raps");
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

    const validation = rapsInputSchema.safeParse(body);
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

    const { chemistry, batteryId, ratedAh100h } = validation.data;

    // The catalogue read runs only when the body has no entered 100-hour
    // figure. A miss is not an error: the module then refuses for lack of a
    // 100-hour capacity, exactly as it would with no id (SPEC §4.6).
    let result: RapsSizingResult;
    try {
      let leadAcidProduct: RapsLeadAcidProduct | null = null;
      if (
        chemistry !== "lithium" &&
        ratedAh100h === undefined &&
        batteryId !== undefined
      ) {
        const visibility = await batteryVisibilityForTenantId(
          auth.context.tenantId,
          env,
        );
        const found = await getBatteryById(env.DB, visibility, batteryId);
        if (found) leadAcidProduct = toLeadAcidProduct(found);
      }

      result = sizeRaps({ ...validation.data, leadAcidProduct });
    } catch (error) {
      // The engine (and the catalogue mapping) refuse an unsizeable body with
      // an exact text. Keep the anon cookie/quota headers on that 400.
      if (error instanceof RapsSizingInputError) {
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
        kind: "calc.raps",
        synthetic: isSyntheticRequest(request.headers),
      }),
      "usage_event_schedule_failed",
    );

    return withAnonHeaders(
      apiSuccess(result, {
        standard: "CYC-1 (AS/NZS 4509.2:2010)",
        requestId,
        responseTimeMs,
      }),
    );
  } catch (error) {
    // Defence: the inner catch already owns the header-preserving refusal.
    if (error instanceof RapsSizingInputError) {
      return apiError("validation_error", error.message, { requestId });
    }
    console.error(JSON.stringify({
      event: "raps_calculation_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
