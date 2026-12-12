/**
 * POST /api/v1/racks/optimize
 * Rack configuration optimization: ranked open-frame rack candidates
 * (EBATT-298, PRD FR-202). Engine is server-only; frames come from D1 here.
 *
 * EBATT-386 Sprint 2: anon-allowed but anon-FREE. It mints/echoes the anon
 * cookie and nothing else — deliberately NO consumeAnonCalcQuota and NO
 * X-Anon-Quota-* headers. See the comment above withAnonCookie below.
 */
import { NextRequest, type NextResponse } from "next/server";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { rackOptimizeInputSchema } from "@/lib/calculations/shared/rack-config-schemas";
import { rackFrameFromCabinetRow } from "@/lib/calculations/shared/rack-config-types";
import { optimizeRackConfigurations } from "@/lib/calculations/server/engine-rack-config";
import { listCabinets } from "@/lib/cabinets/queries";
import type { D1Database } from "@/lib/cloudflare-types";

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

    const anonCookieToSet = auth.anon ? auth.anonCookieToSet : undefined;

    /**
     * Cookie only — this route is anon-allowed but anon-FREE.
     *
     * It deliberately does NOT import or call consumeAnonCalcQuota: one
     * rack-mode "Generate Layout" click issues two requests, this one
     * (useLayoutGeneration.ts runRackGenerate) and then
     * /api/v1/spatial/optimize (runRackPlacement). Metering both would bill one
     * user action twice and quietly halve anonymous rack users' allowance.
     * Charging happens on spatial/optimize only.
     *
     * For the same reason there are no X-Anon-Quota-* headers here — emitting
     * them without consuming anything would claim a metering that did not
     * happen.
     *
     * Minting the cookie here still matters: in rack mode this route fires
     * FIRST, so without it the visitor would arrive at spatial/optimize with no
     * anon id. Applied to every post-auth response for the same reason the
     * ieee485 route wraps its validation exits — a response that drops the
     * cookie makes the next request mint a fresh id.
     */
    const withAnonCookie = (res: NextResponse): NextResponse => {
      if (anonCookieToSet) res.headers.append("Set-Cookie", anonCookieToSet);
      return res;
    };

    // Parse and validate input
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withAnonCookie(
        apiError("validation_error", "Invalid JSON in request body", {
          requestId,
        }),
      );
    }

    const validation = rackOptimizeInputSchema.safeParse(body);
    if (!validation.success) {
      return withAnonCookie(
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

    // Fetch open-frame catalog rows and decode into engine inputs. An empty
    // catalog (or all rows failing decode) flows through the engine as a 200
    // with candidates: [] — a data condition, not an error (spec §4.4).
    const rows = await listCabinets(env.DB, undefined, true); // open-frame only
    const frames = rows
      .map(rackFrameFromCabinetRow)
      .filter((f): f is NonNullable<typeof f> => f !== null);

    const result = optimizeRackConfigurations(validation.data, frames);

    const responseTimeMs = Math.round(performance.now() - startTime);

    return withAnonCookie(
      apiSuccess(result, {
        standard: "IEEE 484 / NEC 480",
        requestId,
        responseTimeMs,
      }),
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "rack_optimize_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
