/**
 * POST /api/v1/spatial/optimize
 * Layout optimization: generates ranked battery placement candidates.
 *
 * EBATT-386 Sprint 2: anon-allowed and METERED. This is the one route that
 * spends an anonymous visitor's Design Studio budget — /api/v1/racks/optimize
 * is anon-allowed but free, so one "Generate Layout" click costs exactly one
 * unit in all three studio modes (cabinet, rack, DC). Mirrors
 * src/app/api/v1/calculate/ieee485/route.ts (EBATT-363 Sprint 2).
 * EBATT-614: `firstUnit: { mount: "wall" }` dispatches to the wall-mount layout.
 * EBATT-623: `enclosures` places the equipment cabinet, then its battery enclosures around its keep-out (one metered use).
 */
import { NextRequest, type NextResponse } from "next/server";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { optimizationInputSchema } from "@/lib/spatial/schemas";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import { optimizeEnclosureLayout } from "@/lib/spatial/enclosure-layout";
import type { D1Database } from "@/lib/cloudflare-types";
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
     * id, so the quota silently never engages. That includes the validation-error
     * exits, not just the 200 and the 429. The pre-auth 503 and the outer catch
     * are deliberately not wrapped — `auth` is not in scope there.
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
    if (anonId) {
      quota = await consumeAnonCalcQuota(env.DB, anonId, "spatial");
      if (!quota.allowed) {
        return withAnonHeaders(
          apiError(
            "rate_limit_exceeded",
            // The verdict's limit, NOT a module constant — this is what makes
            // the X-Anon-Quota-Limit header true for this scope.
            `Free layout limit reached (${quota.limit} layouts). Sign in to continue.`,
            { status: 429, requestId },
          ),
        );
      }
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withAnonHeaders(
        apiError("validation_error", "Invalid JSON body", { requestId }),
      );
    }

    const validation = optimizationInputSchema.safeParse(body);
    if (!validation.success) {
      return withAnonHeaders(
        apiError("validation_error", "Invalid optimization input", {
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

    // EBATT-623: `enclosures` places the cabinet alone, then the enclosures around its keep-out (still one metered use);
    // else EBATT-614: a wall-mounted first unit takes the wall-mount layout; absent ⇒ the battery engine, unchanged.
    const { enclosures } = validation.data;
    const result = enclosures
      ? optimizeEnclosureLayout({ ...validation.data, enclosures })
      : validation.data.firstUnit?.mount === "wall"
        ? optimizeWallMountLayout(validation.data)
        : optimizeLayout(validation.data);
    const responseTimeMs = Math.round(performance.now() - startTime);

    // One usage event after a real success; never awaited (EBATT-883 A1).
    scheduleBackground(
      recordUsageEvent(env.DB, {
        ...usageContextFromAuth(auth),
        kind: "calc.spatial",
        synthetic: isSyntheticRequest(request.headers),
      }),
      "usage_event_schedule_failed",
    );

    return withAnonHeaders(
      apiSuccess(result, {
        standard: "EBATT-006B",
        requestId,
        responseTimeMs,
      }),
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "spatial_optimize_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
