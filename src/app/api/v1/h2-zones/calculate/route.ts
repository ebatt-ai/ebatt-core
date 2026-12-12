/**
 * POST /api/v1/h2-zones/calculate
 * Calculate H2 concentration zones for battery room visualization.
 * Auth-gated (session or API key). Rate-limited (20/min/user).
 *
 * Query param: ?mode=summary omits raw grid cells from response.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { h2VisualizationInputSchema } from "@/lib/h2-visualization/schemas";
import { calculateConcentrationZones } from "@/lib/h2-visualization/zone-calculator";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const h2ZonesRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

function checkH2ZonesRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = h2ZonesRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    h2ZonesRateMap.set(userId, { count: 1, windowStart: now });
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

    if (!checkH2ZonesRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "H2 zone calculation rate limit: 20 per minute", {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const validation = h2VisualizationInputSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid H2 zone calculation input", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const input = validation.data;

    // Cross-field validation: battery zone must fit within room
    if (input.batteryZone.x + input.batteryZone.width > input.room.length) {
      return apiError("validation_error", "Battery zone exceeds room length: batteryZone.x + batteryZone.width must be <= room.length", {
        requestId,
      });
    }
    if (input.batteryZone.y + input.batteryZone.depth > input.room.width) {
      return apiError("validation_error", "Battery zone exceeds room width: batteryZone.y + batteryZone.depth must be <= room.width", {
        requestId,
      });
    }

    const result = calculateConcentrationZones(input);
    const responseTimeMs = Math.round(performance.now() - startTime);

    // Summary mode: omit raw grid cells to reduce payload size
    const mode = request.nextUrl.searchParams.get("mode");
    if (mode === "summary") {
      const { grid, ...rest } = result;
      return apiSuccess(
        {
          ...rest,
          grid: {
            rows: grid.rows,
            cols: grid.cols,
            cellSize: grid.cellSize,
            maxConcentration: grid.maxConcentration,
            minConcentration: grid.minConcentration,
          },
        },
        {
          standard: "EBATT-016",
          requestId,
          responseTimeMs,
        },
      );
    }

    return apiSuccess(result, {
      standard: "EBATT-016",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "h2_zone_calculation_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
