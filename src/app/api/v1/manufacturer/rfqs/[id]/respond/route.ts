/**
 * POST /api/v1/manufacturer/rfqs/:id/respond — Submit a quote response.
 * Manufacturer session auth via ebatt_mfr_session cookie.
 * Role check: sales_rep or admin only (viewer cannot respond).
 * Rate limited: 10 requests per 60 seconds per manufacturer user.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { createQuoteResponseSchema } from "@/lib/quotes/schemas";
import { getManufacturerRfqById } from "@/lib/quotes/manufacturer-queries";
import {
  checkExistingResponse,
  lookupBatteryByModelName,
  getBatterySnapshot,
  createQuoteResponse,
  getQuoteOwnerInfo,
  getManufacturerName,
} from "@/lib/quotes/response-queries";
import { sendResponseReceivedEmail } from "@/lib/quotes/email-templates";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// --- In-memory rate limiter (10 req / 60s per manufacturerUserId) ---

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

  if (entry.count >= RATE_LIMIT) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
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

    // Authenticate manufacturer session
    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Role check: viewer cannot respond
    if (auth.context.role === "viewer") {
      return apiError(
        "authorization_error",
        "Viewers cannot submit quote responses. Contact your admin for sales_rep or admin access.",
        { status: 403, requestId },
      );
    }

    // Rate limit
    if (!checkRateLimit(auth.context.manufacturerUserId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please try again in a minute.",
        { status: 429, requestId },
      );
    }

    // Parse body
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", {
        status: 400,
        requestId,
      });
    }

    // Zod validate — strip server-computed fields from input
    const parseResult = createQuoteResponseSchema
      .omit({ batteryId: true, batterySnapshotJson: true })
      .safeParse(body);

    if (!parseResult.success) {
      return apiError("validation_error", "Invalid request body", {
        status: 400,
        requestId,
        details: { errors: parseResult.error.flatten().fieldErrors },
      });
    }

    const data = parseResult.data;
    const { id: quoteRequestId } = await params;
    const { manufacturerId, manufacturerUserId } = auth.context;

    // Idempotency check — has this manufacturer already responded?
    const existing = await checkExistingResponse(
      env.DB,
      quoteRequestId,
      manufacturerId,
    );
    if (existing) {
      return apiError(
        "validation_error",
        "You have already submitted a response to this RFQ.",
        { status: 409, requestId, details: { existingResponseId: existing.id } },
      );
    }

    // Authorization check — is this manufacturer matched to this RFQ?
    const rfq = await getManufacturerRfqById(
      env.DB,
      quoteRequestId,
      manufacturerId,
    );
    if (!rfq) {
      return apiError("validation_error", "RFQ not found", {
        status: 404,
        requestId,
      });
    }

    // Deterministic total price calculation
    const totalPriceAmount = data.unitPriceAmount * data.quantityOffered;

    // Get manufacturer name for snapshot
    const manufacturerName =
      (await getManufacturerName(env.DB, manufacturerId)) ?? "Unknown Manufacturer";

    // Battery lookup — match by model name in catalog
    const batteryMatch = await lookupBatteryByModelName(
      env.DB,
      data.offeredModelName,
    );

    // Refuse a response naming a withdrawn catalogue battery (EBATT-992)
    if (batteryMatch?.deactivated_at != null) {
      return apiError(
        "validation_error",
        "This battery is no longer offered in the catalogue. Choose an active model.",
        { status: 409, requestId },
      );
    }

    // Build immutable battery snapshot
    const snapshot = await getBatterySnapshot(
      env.DB,
      batteryMatch?.id ?? null,
      {
        offeredModelName: data.offeredModelName,
        offeredChemistry: data.offeredChemistry,
        offeredCapacityAh: data.offeredCapacityAh,
        offeredVoltage: data.offeredVoltage,
        manufacturerName,
      },
    );

    // Create the response
    const response = await createQuoteResponse(env.DB, {
      quoteRequestId,
      manufacturerId,
      manufacturerUserId,
      data: {
        ...data,
        batteryId: batteryMatch?.id ?? null,
        batterySnapshotJson: JSON.stringify(snapshot),
      },
      totalPriceAmount,
      batteryId: batteryMatch?.id ?? null,
      batterySnapshotJson: JSON.stringify(snapshot),
    });

    // Must await — Cloudflare Workers terminate unawaited promises after response
    try {
      const owner = await getQuoteOwnerInfo(env.DB, quoteRequestId);
      if (owner) {
        await sendResponseReceivedEmail(owner.email, {
          engineerName: owner.firstName,
          quoteTitle: owner.title,
          quoteId: quoteRequestId,
          manufacturerName,
        });
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "response_email_send_error",
          requestId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(
      { response },
      { standard: "EBATT-040", requestId, responseTimeMs, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "manufacturer_respond_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
