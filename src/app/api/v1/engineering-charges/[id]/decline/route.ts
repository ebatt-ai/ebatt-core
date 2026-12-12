/**
 * POST /api/v1/engineering-charges/{id}/decline (EBATT-903; plan §6–§7, §13 NR_S3). One body,
 * two actions: `decline` moves offered → declined; `withdraw` moves requested|waived → withdrawn.
 * The buyer-side authorisation and the 404/403/409 mapping are the accept route's.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import { declineCharge, withdrawCharge } from "@/lib/engineering-charge/buyer-actions";

export const dynamic = "force-dynamic";
interface Env { DB: D1Database; }
const STANDARD = "EBATT-903";
const ID_MAX = 128;
const declineBody = z.object({ action: z.enum(["decline", "withdraw"]) }).strict();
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
  const parsed = declineBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("validation_error", CHARGE_ERRORS.body, { requestId });
  const { id } = await params;
  if (id.length === 0 || id.length > ID_MAX) return notFound(requestId);
  const caller = { actor: auth.context.actor, userId: auth.context.userId, email: auth.context.email };
  const result = parsed.data.action === "decline"
    ? await declineCharge(env.DB, caller, id)
    : await withdrawCharge(env.DB, caller, id);
  if (result.ok) return apiSuccess(result.read, { standard: STANDARD, requestId });
  if (result.reason === "not_found") return notFound(requestId);
  if (result.reason === "forbidden") {
    return apiError("authorization_error", CHARGE_ERRORS.role, { status: 403, requestId });
  }
  return apiError("validation_error", CHARGE_ERRORS.state, {
    status: 409, requestId, details: { code: "illegal_state" },
  });
}
