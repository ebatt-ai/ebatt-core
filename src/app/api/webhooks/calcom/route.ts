/**
 * POST /api/webhooks/calcom (EBATT-283 Sprint 3)
 *
 * Unauthenticated-by-session, HMAC-gated receiver for the self-hosted cal.com
 * booking webhook (book.ethospower.ai). Records a confirmed booking against the
 * originating expert_requests row (EBATT-225) so the /projects card (S6) and
 * the /expert-queue detail (S6) can surface the scheduled call.
 *
 * Flow (mirrors src/app/api/checkout/webhook/route.ts, but Web Crypto):
 *   1. read the RAW body with request.text() (NOT .json()) — the HMAC is over
 *      the exact signed bytes, and a NextRequest body can only be read once.
 *   2. verify x-cal-signature-256 via verifyCalcomSignature → 401 on failure,
 *      no DB write.
 *   3. JSON.parse + calcomWebhookSchema (after verify, so an unauthenticated
 *      payload never reaches the parser) → 400 on bad shape.
 *   4. resolve the expert_requests row: payload.metadata.expertRequestId first,
 *      then findExpertRequestByBookingUid(uid) fallback (reschedule/cancel may
 *      carry no metadata — SPEC §4.4).
 *   5. linkBookingToExpertRequest (idempotent on the row id).
 *   6. 200 { received: true } on success, INCLUDING idempotent replays AND a
 *      booking with no resolvable row (acknowledged, never 500'd, never creates
 *      a row from webhook input — SPEC §5/§7).
 *
 * A missing/empty CALCOM_WEBHOOK_SECRET is a server-config error (503), NOT a
 * silent verify=false (reviewer S2 low finding): crypto.subtle.importKey would
 * reject an empty key, and a 401 would mislead cal.com into thinking its
 * signature was wrong when the secret is missing on our side.
 *
 * <!-- UNVERIFIED (SPEC §4.4 / §9): the header name `x-cal-signature-256` and
 * the lowercase-hex HMAC-SHA256-of-raw-body scheme are version-dependent on the
 * self-hosted book.ethospower.ai instance and must be confirmed by the operator
 * before this route is accepted. If cal.com prefixes/uppercases the digest,
 * verifyCalcomSignature (S2) needs a normalize step. -->
 */
import { NextRequest, NextResponse } from "next/server";
import {
  verifyCalcomSignature,
  calcomWebhookSchema,
  startTimeToUnixSeconds,
  type CalcomWebhookEvent,
} from "@/lib/expert/calcom";
import {
  linkBookingToExpertRequest,
  findExpertRequestByBookingUid,
} from "@/lib/expert/queries";
import type { BookingStatus } from "@/lib/expert/types";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  /** cal.com HMAC shared secret. Set via `wrangler secret put CALCOM_WEBHOOK_SECRET`. */
  CALCOM_WEBHOOK_SECRET?: string;
}

/** cal.com triggerEvent → our `booking_status` column value. */
const STATUS_BY_EVENT: Record<CalcomWebhookEvent["triggerEvent"], BookingStatus> = {
  BOOKING_CREATED: "booked",
  BOOKING_RESCHEDULED: "rescheduled",
  BOOKING_CANCELLED: "cancelled",
};

const SIGNATURE_HEADER = "x-cal-signature-256";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // Env access (mirror atlas-ingest/route.ts:48-49). DB + secret are config —
    // their absence is a 503, never a misleading 401.
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env | undefined;
    if (!env?.DB) {
      console.error(JSON.stringify({ event: "calcom_webhook_no_db", requestId }));
      return NextResponse.json(
        { error: "Service temporarily unavailable" },
        { status: 503 },
      );
    }
    if (!env.CALCOM_WEBHOOK_SECRET) {
      console.error(JSON.stringify({ event: "calcom_webhook_no_secret", requestId }));
      return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
    }

    // RAW body — verifyCalcomSignature computes the HMAC over these exact bytes.
    const rawBody = await request.text();
    const signature = request.headers.get(SIGNATURE_HEADER);

    const verified = await verifyCalcomSignature(
      rawBody,
      signature,
      env.CALCOM_WEBHOOK_SECRET,
    );
    if (!verified) {
      console.warn(JSON.stringify({ event: "calcom_webhook_bad_signature", requestId }));
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    // Parse + validate AFTER verify.
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    // cal.com's "Ping test" health-check carries triggerEvent "PING" and no
    // booking payload. Acknowledge it (200) once the signature is verified, so
    // the operator's webhook test shows green; it carries nothing to link.
    if (
      parsedJson !== null &&
      typeof parsedJson === "object" &&
      (parsedJson as { triggerEvent?: unknown }).triggerEvent === "PING"
    ) {
      console.log(JSON.stringify({ event: "calcom_webhook_ping", requestId }));
      return NextResponse.json({ received: true });
    }

    const result = calcomWebhookSchema.safeParse(parsedJson);
    if (!result.success) {
      return NextResponse.json({ error: "Invalid webhook payload" }, { status: 400 });
    }
    const { triggerEvent, payload } = result.data;

    // Resolve the expert_requests row: booking metadata first, then uid fallback.
    const metaId = payload.metadata?.expertRequestId;
    let expertRequestId = metaId && metaId.length > 0 ? metaId : null;
    if (!expertRequestId) {
      const found = await findExpertRequestByBookingUid(env, payload.uid);
      expertRequestId = found?.id ?? null;
    }

    // No resolvable row → acknowledge (200), never 500, never create a row.
    if (!expertRequestId) {
      console.warn(
        JSON.stringify({ event: "calcom_webhook_no_match", requestId, uid: payload.uid }),
      );
      return NextResponse.json({ received: true });
    }

    // A valid BOOKING_CREATED always carries a parseable startTime (SPEC §8.A);
    // an unparseable one is the defensive branch — acknowledge without writing,
    // since linkBookingToExpertRequest requires a numeric scheduled_at.
    const scheduledAt = startTimeToUnixSeconds(payload.startTime);
    if (scheduledAt === null) {
      console.warn(
        JSON.stringify({ event: "calcom_webhook_bad_start_time", requestId, uid: payload.uid }),
      );
      return NextResponse.json({ received: true });
    }

    const { changed } = await linkBookingToExpertRequest(env, {
      expertRequestId,
      bookingUid: payload.uid,
      scheduledAt,
      status: STATUS_BY_EVENT[triggerEvent],
    });

    console.log(
      JSON.stringify({
        event: "calcom_webhook_linked",
        requestId,
        triggerEvent,
        uid: payload.uid,
        changed,
      }),
    );

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "calcom_webhook_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return NextResponse.json({ error: "Internal webhook error" }, { status: 500 });
  }
}

/** cal.com only POSTs; every other verb is rejected (SPEC §5 — non-POST → 405). */
function methodNotAllowed(): NextResponse {
  return NextResponse.json(
    { error: "Method not allowed. cal.com webhooks must use POST." },
    { status: 405 },
  );
}

export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const PATCH = methodNotAllowed;
