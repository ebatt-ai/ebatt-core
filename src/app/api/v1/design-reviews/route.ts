import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { sendResendEmail } from "@/lib/comms/resend";
import { getDesignReviewOffer } from "@/lib/design-review/offer";
import {
  insertDesignReviewOrder,
  listDesignReviewOrdersForUser,
  toDesignReviewOrderView,
} from "@/lib/design-review/queries";
import { DESIGN_REVIEW_SCOPES } from "@/lib/design-review/types";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  RESEND_API_KEY?: string;
  EXPERT_NOTIFICATION_EMAIL?: string;
}

const FROM_ADDRESS = "eBatt.ai <noreply@ebatt.ai>";
/** One message for every not-on-sale POST, so the failing gate is not leaked. */
const NOT_FOUND_MESSAGE = "Not found";

const createBody = z.object({
  scope: z.enum(DESIGN_REVIEW_SCOPES),
  termsAccepted: z.literal(true),
  notes: z.string().max(2000).optional(),
});

function resolveEnv(): Env | undefined {
  return (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
}

/** Best-effort operator notice. Never throws and never affects the order outcome. */
async function notifyNewOrder(env: Env, orderId: string, requesterEmail: string): Promise<void> {
  if (!env.EXPERT_NOTIFICATION_EMAIL || !env.RESEND_API_KEY) {
    console.warn(JSON.stringify({
      event: "design_review_notice_skipped",
      reason: !env.EXPERT_NOTIFICATION_EMAIL ? "no_recipient_env_var" : "no_resend_api_key",
      orderId,
    }));
    return;
  }
  const sent = await sendResendEmail({
    apiKey: env.RESEND_API_KEY,
    from: FROM_ADDRESS,
    to: env.EXPERT_NOTIFICATION_EMAIL,
    subject: `[Reviewed design] New order ${orderId}`,
    text:
      `A new reviewed-design order was placed.\n\n` +
      `Reference: ${orderId}\nRequester: ${requesterEmail}\n\n` +
      `Open /admin-13 → Orders to review it.`,
  });
  if (!sent) {
    console.warn(JSON.stringify({ event: "design_review_notice_failed", orderId }));
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = resolveEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  // The offer is NOT consulted: an order placed before a switch-off stays visible.
  const rows = await listDesignReviewOrdersForUser(env.DB, auth.context.userId);
  return apiSuccess(
    { orders: rows.map(toDesignReviewOrderView) },
    { standard: "EBATT-882", requestId },
  );
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  // Gate first, before the DB, auth or body: while off the route is invisible.
  const offer = getDesignReviewOffer();
  if (!offer.onSale) {
    return apiError("validation_error", NOT_FOUND_MESSAGE, { status: 404, requestId });
  }

  const env = resolveEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }

  const body = await request.json().catch(() => null);
  const parsed = createBody.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid request body", { requestId });
  }

  const orderId = await insertDesignReviewOrder(env.DB, {
    userId: auth.context.userId,
    orgId: auth.context.actor?.org?.id ?? null,
    scope: parsed.data.scope,
    priceMinor: offer.priceMinor,
    currency: offer.currency,
    termsVersion: offer.termsVersion,
    termsAcceptedAt: new Date().toISOString(),
    notes: parsed.data.notes ?? null,
  });
  await notifyNewOrder(env, orderId, auth.context.email);
  return apiSuccess({ orderId }, { standard: "EBATT-882", requestId, status: 201 });
}
