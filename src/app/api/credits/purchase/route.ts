import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { createStripeClient } from "@/lib/stripe";
import { CREDIT_PACKS } from "@/lib/credits/types";
import { creditsWaivedForRequest } from "@/lib/credits/tenant-waiver";
import { D1Database } from "@/lib/cloudflare-types";
import { BUILD_VERSION } from "@/lib/build-version";
import type { CreditPackId } from "@/lib/stripe/types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const VALID_PACK_IDS: CreditPackId[] = ["single", "starter", "professional", "enterprise"];

function noCacheHeaders(): Headers {
  const headers = new Headers();
  headers.set(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate",
  );
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("X-Build-Version", BUILD_VERSION);
  return headers;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return NextResponse.json(
        { success: false, error: "Service temporarily unavailable" },
        { status: 500, headers: noCacheHeaders() },
      );
    }

    // A waived site has no purchase surface: answer 404 before auth and before Stripe.
    if (await creditsWaivedForRequest(request, env)) {
      return NextResponse.json(
        { success: false, error: "not_found" },
        { status: 404, headers: noCacheHeaders() },
      );
    }

    // Authenticate user
    const authResult = await getCurrentUser(request, env);
    if (!authResult) {
      return NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401, headers: noCacheHeaders() },
      );
    }

    // Parse and validate request body
    let body: { packId?: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid JSON in request body" },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    const packId = body.packId as CreditPackId;
    if (!packId || !VALID_PACK_IDS.includes(packId)) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid packId. Must be one of: ${VALID_PACK_IDS.join(", ")}`,
        },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    // Verify pack exists
    const pack = CREDIT_PACKS[packId];
    if (!pack) {
      return NextResponse.json(
        { success: false, error: "Credit pack not found" },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    // Create Stripe client
    let stripeClient;
    try {
      stripeClient = createStripeClient();
    } catch (error) {
      console.error(JSON.stringify({
        event: "credits_purchase_stripe_init_error",
        error: error instanceof Error ? error.message : "unknown",
        timestamp: new Date().toISOString(),
      }));
      return NextResponse.json(
        { success: false, error: "Payment system temporarily unavailable" },
        { status: 503, headers: noCacheHeaders() },
      );
    }

    // Build URLs
    const origin = new URL(request.url).origin;
    const successUrl = `${origin}/purchase/credits-success?session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${origin}/purchase/cancel`;

    // Create checkout session
    const result = await stripeClient.createCreditPackCheckout({
      packId,
      email: authResult.user.email,
      userId: authResult.user.id,
      successUrl,
      cancelUrl,
    });

    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.error || "Failed to create checkout" },
        { status: 500, headers: noCacheHeaders() },
      );
    }

    return NextResponse.json(
      {
        success: true,
        checkoutUrl: result.checkoutUrl,
        sessionId: result.sessionId,
      },
      { headers: noCacheHeaders() },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "credits_purchase_error",
      error: error instanceof Error ? error.message : "unknown",
      timestamp: new Date().toISOString(),
    }));
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500, headers: noCacheHeaders() },
    );
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed. Use POST." },
    { status: 405, headers: noCacheHeaders() },
  );
}
