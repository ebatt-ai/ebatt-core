import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { createStripeClient, StripeError, StripeErrorCode } from "@/lib/stripe";
import { BUILD_VERSION } from "@/lib/build-version";

export const dynamic = "force-dynamic";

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

function buildCreditPackResponse(
  session: Stripe.Checkout.Session,
): NextResponse {
  return NextResponse.json(
    {
      success: true,
      sessionId: session.id,
      paymentStatus: session.payment_status,
      purchaseType: "credit_pack",
      packId: session.metadata?.pack_id,
      creditsGranted: parseInt(
        session.metadata?.credits_to_grant || "0",
        10,
      ),
      amountTotal: session.amount_total,
      currency: session.currency,
      customerEmail:
        session.customer_email || session.metadata?.customer_email,
      metadata: session.metadata,
      createdAt: session.created,
    },
    { headers: noCacheHeaders() },
  );
}

// EBATT-581: credit packs are the only checkout; no other session's data is returned.
function buildNotCreditPackResponse(): NextResponse {
  return NextResponse.json(
    { success: false, error: "Not a credit pack checkout session" },
    { status: 404, headers: noCacheHeaders() },
  );
}

interface VerifyPaymentRequest {
  sessionId: string;
}

function validateVerifyData(data: unknown): {
  isValid: boolean;
  errors: string[];
  parsed?: VerifyPaymentRequest;
} {
  const errors: string[] = [];
  const d = data as Record<string, unknown>;

  // Validate session ID
  if (!d.sessionId || typeof d.sessionId !== "string") {
    errors.push("Session ID is required");
  } else if (!(d.sessionId as string).startsWith("cs_")) {
    errors.push("Invalid session ID format");
  }

  if (errors.length === 0) {
    return {
      isValid: true,
      errors: [],
      parsed: {
        sessionId: d.sessionId as string,
      },
    };
  }

  return { isValid: false, errors };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    // Parse request body
    let body: unknown;
    try {
      body = await request.json();
    } catch (_error) {
      return NextResponse.json(
        { success: false, error: "Invalid JSON in request body" },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    // Validate request data
    const validation = validateVerifyData(body);
    if (!validation.isValid) {
      return NextResponse.json(
        {
          success: false,
          error: "Validation failed",
          details: validation.errors,
        },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    const data = validation.parsed!;

    // Create Stripe client
    let stripeClient;
    try {
      stripeClient = createStripeClient();
    } catch (_error) {
      return NextResponse.json(
        {
          success: false,
          error: "Payment verification system temporarily unavailable",
        },
        { status: 503, headers: noCacheHeaders() },
      );
    }

    // Retrieve checkout session
    try {
      const session = await stripeClient.getCheckoutSession(data.sessionId);

      // Credit packs are the only checkout (EBATT-581).
      if (session.metadata?.purchase_type === "credit_pack") {
        return buildCreditPackResponse(session);
      }

      return buildNotCreditPackResponse();
    } catch (error) {
      if (error instanceof StripeError) {
        if (error.code === StripeErrorCode.AUTHENTICATION_ERROR) {
          return NextResponse.json(
            {
              success: false,
              error: "Payment system authentication failed",
            },
            { status: 503, headers: noCacheHeaders() },
          );
        }

        if (error.code === StripeErrorCode.VALIDATION_ERROR) {
          return NextResponse.json(
            {
              success: false,
              error: "Invalid session ID",
            },
            { status: 400, headers: noCacheHeaders() },
          );
        }

        const statusCode = error.statusCode || 500;
        return NextResponse.json(
          {
            success: false,
            error: error.message,
            code: error.code,
          },
          { status: statusCode, headers: noCacheHeaders() },
        );
      }

      return NextResponse.json(
        {
          success: false,
          error: "Failed to verify payment status",
        },
        { status: 500, headers: noCacheHeaders() },
      );
    }
  } catch (_error) {
    return NextResponse.json(
      {
        success: false,
        error: "Internal server error",
      },
      { status: 500, headers: noCacheHeaders() },
    );
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get("session_id");

  if (!sessionId) {
    return NextResponse.json(
      {
        success: false,
        error: "Missing session_id query parameter",
      },
      { status: 400, headers: noCacheHeaders() },
    );
  }

  const validation = validateVerifyData({ sessionId });
  if (!validation.isValid) {
    return NextResponse.json(
      {
        success: false,
        error: "Validation failed",
        details: validation.errors,
      },
      { status: 400, headers: noCacheHeaders() },
    );
  }

  const data = validation.parsed!;

  try {
    let stripeClient;
    try {
      stripeClient = createStripeClient();
    } catch (_error) {
      return NextResponse.json(
        {
          success: false,
          error: "Payment verification system temporarily unavailable",
        },
        { status: 503, headers: noCacheHeaders() },
      );
    }

    const session = await stripeClient.getCheckoutSession(data.sessionId);

    // Credit packs are the only checkout (EBATT-581).
    if (session.metadata?.purchase_type === "credit_pack") {
      return buildCreditPackResponse(session);
    }

    return buildNotCreditPackResponse();
  } catch (error) {
    if (error instanceof StripeError) {
      const statusCode = error.statusCode || 500;
      return NextResponse.json(
        {
          success: false,
          error: error.message,
          code: error.code,
        },
        { status: statusCode, headers: noCacheHeaders() },
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: "Failed to verify payment status",
      },
      { status: 500, headers: noCacheHeaders() },
    );
  }
}
