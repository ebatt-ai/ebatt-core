/**
 * GET    /api/v1/vendor/listings/[id] — fetch one listing owned by the authed manufacturer.
 * PUT    /api/v1/vendor/listings/[id] — update one listing (partial body via vendorListingUpdateSchema).
 * DELETE /api/v1/vendor/listings/[id] — soft-delete one listing.
 * Cross-owner access returns 404 (existence-leak guard, spec §2.1).
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { vendorListingUpdateSchema } from "@/lib/vendor-listings/listings-schemas";
import {
  getListingById,
  updateListing,
  softDeleteListing,
} from "@/lib/vendor-listings/listings-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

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

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = getEnv();
    if (!env) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    const listing = await getListingById(env.DB, id, auth.context.manufacturerId);
    if (!listing) {
      return apiError("validation_error", "Listing not found", { status: 404, requestId });
    }
    return apiSuccess({ listing }, { standard: "EBATT-228b", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_listing_get_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = getEnv();
    if (!env) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    if (!checkRateLimit(auth.context.manufacturerUserId)) {
      return apiError("rate_limit_exceeded", "Too many requests. Please try again in a minute.", { status: 429, requestId });
    }
    let body: unknown;
    try { body = await request.json(); } catch {
      return apiError("validation_error", "Invalid JSON body", { status: 400, requestId });
    }
    const parsed = vendorListingUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "validation_failed", {
        status: 400, requestId,
        details: { issues: parsed.error.issues },
      });
    }
    const listing = await updateListing(env.DB, id, auth.context.manufacturerId, parsed.data);
    if (!listing) {
      return apiError("validation_error", "Listing not found", { status: 404, requestId });
    }
    return apiSuccess({ listing }, { standard: "EBATT-228b", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_listing_put_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = getEnv();
    if (!env) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    const result = await softDeleteListing(env.DB, id, auth.context.manufacturerId);
    if (!result.deleted) {
      return apiError("validation_error", "Listing not found", { status: 404, requestId });
    }
    return apiSuccess({ deleted: true }, { standard: "EBATT-228b", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_listing_delete_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
