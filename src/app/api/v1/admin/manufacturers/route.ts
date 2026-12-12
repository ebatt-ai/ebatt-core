/**
 * GET /api/v1/admin/manufacturers — List manufacturer profiles (paginated, status filter)
 * POST /api/v1/admin/manufacturers — Create manufacturer profile + first portal user
 * Requires admin role minimum.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  listManufacturerProfiles,
  createManufacturerWithUser,
  getManufacturersWithoutProfiles,
} from "@/lib/admin/manufacturer-queries";
import { getPendingRegistrations } from "@/lib/manufacturer-auth/registration-queries";
import {
  adminManufacturerListQuerySchema,
  adminCreateManufacturerSchema,
} from "@/lib/quotes/schemas";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function getEnv(): Env | null {
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
  return cfCtx?.DB ? cfCtx : null;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = getEnv();
    if (!env) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    }

    const url = new URL(request.url);

    // If ?dropdown=true, return manufacturers without profiles for the create form
    if (url.searchParams.get("dropdown") === "true") {
      const manufacturers = await getManufacturersWithoutProfiles(env.DB);
      const responseTimeMs = Math.round(performance.now() - startTime);
      return apiSuccess({ manufacturers }, { standard: "EBATT-040", requestId, responseTimeMs });
    }

    // If ?registrations=pending, return pending registrations for admin approval section
    if (url.searchParams.get("registrations") === "pending") {
      const registrations = await getPendingRegistrations(env.DB);
      const responseTimeMs = Math.round(performance.now() - startTime);
      return apiSuccess({ registrations }, { standard: "EBATT-041", requestId, responseTimeMs });
    }

    const parsed = adminManufacturerListQuerySchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const result = await listManufacturerProfiles(env.DB, parsed.data);
    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(result, { standard: "EBATT-040", requestId, responseTimeMs });
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_list_manufacturers_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = getEnv();
    if (!env) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    }

    const body = await request.json();
    const parsed = adminCreateManufacturerSchema.safeParse(body);

    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const result = await createManufacturerWithUser(env.DB, parsed.data);
    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(result, { standard: "EBATT-040", requestId, responseTimeMs, status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // Application-level errors (duplicate profile, manufacturer not found)
    if (message.includes("not found") || message.includes("already has a profile")) {
      return apiError("validation_error", message, { status: 409, requestId });
    }

    console.error(JSON.stringify({
      event: "admin_create_manufacturer_error",
      requestId,
      error: message,
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
