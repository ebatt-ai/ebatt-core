/**
 * PATCH /api/v1/admin/manufacturers/[id] — Update a manufacturer's profile
 * status and/or vendor type (at least one required). Requires admin role minimum.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { updateProfileStatus, updateManufacturerVendorType } from "@/lib/admin/manufacturer-queries";
import { adminUpdateManufacturerSchema } from "@/lib/quotes/schemas";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) {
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

    const { id } = await params;
    const profileId = parseInt(id, 10);
    if (isNaN(profileId) || profileId <= 0) {
      return apiError("validation_error", "Invalid profile ID", { status: 400, requestId });
    }

    const body = await request.json();
    const parsed = adminUpdateManufacturerSchema.safeParse(body);

    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    let totalChanges = 0;
    const updated: { profileStatus?: string; vendorType?: string } = {};

    if (parsed.data.profileStatus !== undefined) {
      const r = await updateProfileStatus(env.DB, profileId, parsed.data.profileStatus);
      totalChanges += r.changes;
      updated.profileStatus = parsed.data.profileStatus;
    }
    if (parsed.data.vendorType !== undefined) {
      const r = await updateManufacturerVendorType(env.DB, profileId, parsed.data.vendorType);
      totalChanges += r.changes;
      updated.vendorType = parsed.data.vendorType;
    }

    if (totalChanges === 0) {
      return apiError("validation_error", "Manufacturer profile not found", { status: 404, requestId });
    }

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { profileId, ...updated },
      { standard: "EBATT-040", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_update_manufacturer_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
