import { NextRequest, NextResponse } from "next/server";
import {
  createStripeClient,
  StripeError,
  processWebhookWithIdempotency,
} from "@/lib/stripe";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    // Get the raw body as text for signature verification
    const body = await request.text();
    const signature = request.headers.get("stripe-signature");

    if (!signature) {
      return NextResponse.json(
        { error: "Missing stripe-signature header" },
        { status: 400 },
      );
    }

    // Create Stripe client
    let stripeClient;
    try {
      stripeClient = createStripeClient();
    } catch (_error) {
      return NextResponse.json(
        { error: "Payment webhook system unavailable" },
        { status: 503 },
      );
    }

    // Verify and parse webhook event
    let event;
    try {
      event = await stripeClient.verifyWebhook(body, signature);
    } catch (error) {
      if (error instanceof StripeError) {
        return NextResponse.json(
          { error: "Webhook verification failed" },
          { status: 401 },
        );
      }
      return NextResponse.json(
        { error: "Invalid webhook signature" },
        { status: 400 },
      );
    }

    // Process the webhook event with idempotency
    const result = await processWebhookWithIdempotency(event, stripeClient);

    if (result.success) {
      return NextResponse.json({
        received: true,
        eventId: event.id,
        eventType: event.type,
        processed: true,
        actions: result.actions,
      });
    } else {
      // Webhook processing failed

      return NextResponse.json({
        received: true,
        eventId: event.id,
        eventType: event.type,
        processed: false,
        error: result.error,
        actions: result.actions,
      });
    }
  } catch (error) {
    if (error instanceof StripeError) {
      const statusCode = error.statusCode || 500;
      return NextResponse.json(
        {
          received: false,
          error: error.message,
          code: error.code,
        },
        { status: statusCode },
      );
    }

    return NextResponse.json(
      {
        received: false,
        error: "Internal webhook processing error",
      },
      { status: 500 },
    );
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed. Webhooks must use POST." },
    { status: 405 },
  );
}

export async function PUT(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed. Webhooks must use POST." },
    { status: 405 },
  );
}

export async function DELETE(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed. Webhooks must use POST." },
    { status: 405 },
  );
}
