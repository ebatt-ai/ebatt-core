/**
 * POST /api/v1/engineering-charges/{id}/progress (EBATT-903; plan §6–§7, §13 NR_S3). The vendor
 * records receipt (copies the accepted amount and currency) or closes the request with the note
 * shown to the buyer. Only `owner`/`admin` may; a buyer-side caller, a foreign org and an unknown
 * id are 404 (A7); a member/viewer is 403 X-2. NR_S4 adds `delivered`.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import { closeCharge, deliverCharge, receiveCharge } from "@/lib/engineering-charge/vendor-actions";
import { ENGINEERING_CHARGE_TEXT_MAX } from "@/lib/engineering-charge/types";

export const dynamic = "force-dynamic";
interface Env { DB: D1Database; }
const STANDARD = "EBATT-903";
const ID_MAX = 128;
const progressBody = z.object({
  step: z.enum(["received", "delivered", "closed"]),
  quoteId: z.string().trim().min(1).max(ID_MAX).optional(),
  note: z.string().trim().max(ENGINEERING_CHARGE_TEXT_MAX).optional(),
}).strict().superRefine((body, ctx) => {
  if (body.step === "closed" && (body.note === undefined || body.note.length === 0)) {
    ctx.addIssue({ code: "custom", message: "note is required to close", path: ["note"] });
  }
  if (body.step !== "closed" && body.note !== undefined) {
    ctx.addIssue({ code: "custom", message: "note is only accepted with closed", path: ["note"] });
  }
  if (body.step === "delivered" && body.quoteId === undefined) {
    ctx.addIssue({ code: "custom", message: "quoteId is required to deliver", path: ["quoteId"] });
  }
  if (body.step !== "delivered" && body.quoteId !== undefined) {
    ctx.addIssue({ code: "custom", message: "quoteId is only accepted with delivered", path: ["quoteId"] });
  }
});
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
  const parsed = progressBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("validation_error", CHARGE_ERRORS.body, { requestId });
  const { id } = await params;
  if (id.length === 0 || id.length > ID_MAX) return notFound(requestId);
  const step = parsed.data.step;
  const result = step === "received"
    ? await receiveCharge(env.DB, auth.context.actor, auth.context.userId, id)
    : step === "delivered"
      ? await deliverCharge(env.DB, auth.context.actor, auth.context.userId, {
          chargeId: id, quoteId: parsed.data.quoteId ?? "",
        })
      : await closeCharge(env.DB, auth.context.actor, auth.context.userId, {
          chargeId: id, note: parsed.data.note ?? "",
        });
  if (result.ok) return apiSuccess(result.read, { standard: STANDARD, requestId });
  if (result.reason === "not_found" || result.reason === "quote_not_found") {
    return notFound(requestId);
  }
  if (result.reason === "forbidden") {
    return apiError("authorization_error", CHARGE_ERRORS.role, { status: 403, requestId });
  }
  if (result.reason === "credit_missing") {
    return apiError(
      "validation_error",
      result.expectedCurrency === undefined
        ? CHARGE_ERRORS.creditMissing
        : CHARGE_ERRORS.creditCurrency(result.expectedCurrency),
      { status: 409, requestId, details: { code: "credit_missing" } },
    );
  }
  return apiError("validation_error", CHARGE_ERRORS.state, {
    status: 409, requestId,
    details: { code: result.reason === "credit_present" ? "credit_present" : "illegal_state" },
  });
}
