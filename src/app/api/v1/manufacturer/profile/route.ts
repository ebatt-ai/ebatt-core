/**
 * GET /api/v1/manufacturer/profile — View own manufacturer profile.
 * PATCH /api/v1/manufacturer/profile — Update own profile (manufacturer admin role only).
 * Both routes use manufacturer session auth via ebatt_mfr_session cookie.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { updateManufacturerProfileSchema } from "@/lib/quotes/schemas";
import {
  getManufacturerProfile,
  updateManufacturerProfile,
} from "@/lib/quotes/profile-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// --- In-memory rate limiter for PATCH (10 req / 60s per manufacturerUserId) ---

const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);
  if (!entry || now >= entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count++;
  return true;
}

function getEnv(): Env | null {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
    ?.env as Env | undefined;
  return env?.DB ? (env as Env) : null;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = getEnv();
    if (!env) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503, requestId,
      });
    }

    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status, requestId,
      });
    }

    const profile = await getManufacturerProfile(env.DB, auth.context.manufacturerId);
    if (!profile) {
      return apiError("validation_error", "No profile found for your manufacturer account", {
        status: 404, requestId,
      });
    }

    return apiSuccess(
      { profile, role: auth.context.role },
      { standard: "EBATT-040", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "manufacturer_profile_get_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function PATCH(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = getEnv();
    if (!env) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503, requestId,
      });
    }

    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status, requestId,
      });
    }

    // Only manufacturer admin role can update profile
    if (auth.context.role !== "admin") {
      return apiError(
        "authorization_error",
        "Only manufacturer admins can update the company profile.",
        { status: 403, requestId },
      );
    }

    if (!checkRateLimit(auth.context.manufacturerUserId)) {
      return apiError("rate_limit_exceeded", "Too many requests. Please try again in a minute.", {
        status: 429, requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", {
        status: 400, requestId,
      });
    }

    const parseResult = updateManufacturerProfileSchema.safeParse(body);
    if (!parseResult.success) {
      return apiError("validation_error", "Invalid request body", {
        status: 400, requestId,
        details: { errors: parseResult.error.flatten().fieldErrors },
      });
    }

    const result = await updateManufacturerProfile(
      env.DB,
      auth.context.manufacturerId,
      parseResult.data,
    );

    if (result.changes === 0) {
      return apiError("validation_error", "No profile found for your manufacturer account", {
        status: 404, requestId,
      });
    }

    return apiSuccess(
      { updated: true, changes: result.changes },
      { standard: "EBATT-040", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "manufacturer_profile_patch_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
