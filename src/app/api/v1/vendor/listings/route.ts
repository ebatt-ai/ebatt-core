/**
 * POST /api/v1/vendor/listings — create a vendor listing (status='pending').
 * GET  /api/v1/vendor/listings — list the authenticated manufacturer's own listings.
 * Auth: manufacturer session cookie (ebatt_mfr_session). Owner-scoped via manufacturerId.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  vendorListingCreateSchema,
  vendorListingFilterSchema,
} from "@/lib/vendor-listings/listings-schemas";
import {
  createListing,
  listListings,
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

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = getEnv();
    if (!env) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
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
    const parsed = vendorListingCreateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "validation_failed", {
        status: 400, requestId,
        details: { issues: parsed.error.issues },
      });
    }
    const listing = await createListing(env.DB, auth.context.manufacturerId, parsed.data);
    return apiSuccess({ listing }, { standard: "EBATT-228b", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_listings_post_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = getEnv();
    if (!env) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    const url = new URL(request.url);
    const rawFilter: Record<string, unknown> = {};
    const country = url.searchParams.get("country");
    const region = url.searchParams.get("region");
    const category = url.searchParams.get("category");
    const status = url.searchParams.get("status");
    const limit = url.searchParams.get("limit");
    const offset = url.searchParams.get("offset");
    if (country !== null) rawFilter.countryCode = country;
    if (region !== null) rawFilter.regionCode = region;
    if (category !== null) rawFilter.category = category;
    if (status !== null) rawFilter.status = status;
    if (limit !== null) rawFilter.limit = Number(limit);
    if (offset !== null) rawFilter.offset = Number(offset);
    const parsed = vendorListingFilterSchema.safeParse(rawFilter);
    if (!parsed.success) {
      return apiError("validation_error", "validation_failed", {
        status: 400, requestId,
        details: { issues: parsed.error.issues },
      });
    }
    const listings = await listListings(env.DB, auth.context.manufacturerId, parsed.data);
    return apiSuccess({ listings, total: listings.length }, { standard: "EBATT-228b", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "vendor_listings_get_error", requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
