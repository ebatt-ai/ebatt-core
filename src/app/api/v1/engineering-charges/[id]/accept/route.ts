/**
 * POST /api/v1/engineering-charges/{id}/accept (EBATT-903; plan §6–§7, §13 NR_S3). The buyer
 * accepts the offered amount and currency with the consent and wording it saw. A non-party, an
 * unknown id and an invisible RFQ are 404 (A7); a buyer viewer is 403 X-2; a stale amount or
 * currency is 409 charge_changed with S-19; any other refused state is 409 X-3.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  ENGINEERING_CHARGE_WORDING_VERSION, BUYER_COPY, CHARGE_ERRORS,
} from "@/lib/engineering-charge/copy";
import { acceptCharge } from "@/lib/engineering-charge/buyer-actions";
import { ENGINEERING_CHARGE_MAX_MINOR } from "@/lib/engineering-charge/types";
import { PRICE_CURRENCIES } from "@/lib/quotes/response-schemas";

export const dynamic = "force-dynamic";
interface Env { DB: D1Database; }
const STANDARD = "EBATT-903";
const ID_MAX = 128;
const acceptBody = z.object({
  amountMinor: z.number().int().min(1).max(ENGINEERING_CHARGE_MAX_MINOR),
  currency: z.enum(PRICE_CURRENCIES),
  wordingVersion: z.literal(ENGINEERING_CHARGE_WORDING_VERSION),
  contactConsent: z.literal(true),
}).strict();
const notFound = (requestId: string): Response =>
  apiError("validation_error", CHARGE_ERRORS.notFound, { status: 404, requestId });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const parsed = acceptBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("validation_error", CHARGE_ERRORS.body, { requestId });
  const { id } = await params;
  if (id.length === 0 || id.length > ID_MAX) return notFound(requestId);
  const result = await acceptCharge(env.DB, {
    actor: auth.context.actor, userId: auth.context.userId, email: auth.context.email,
  }, {
    chargeId: id, amountMinor: parsed.data.amountMinor, currency: parsed.data.currency,
    wordingVersion: parsed.data.wordingVersion,
  });
  if (result.ok) return apiSuccess(result.read, { standard: STANDARD, requestId });
  switch (result.reason) {
    case "not_found":
      return notFound(requestId);
    case "forbidden":
      return apiError("authorization_error", CHARGE_ERRORS.role, { status: 403, requestId });
    case "charge_changed": {
      const name = result.read?.charge?.vendorDisplayName;
      return apiError(
        "validation_error",
        name === undefined ? CHARGE_ERRORS.state : BUYER_COPY.chargeChanged(name),
        { status: 409, requestId, details: { code: "charge_changed" } },
      );
    }
    default:
      return apiError("validation_error", CHARGE_ERRORS.state, {
        status: 409, requestId, details: { code: "illegal_state" },
      });
  }
}
