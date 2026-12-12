/**
 * POST /api/v1/engineering-charges/{id}/waive (EBATT-901; plan §6–§7, §13 NR_S2). The site's
 * vendor waives its engineering charge with a private basis and note. A buyer-side caller, a
 * foreign organisation and an unknown id answer 404 (A7); a member or viewer of the vendor
 * organisation answers 403 X-2; any other refused state answers 409 X-3.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import {
  ENGINEERING_CHARGE_TEXT_MAX, WAIVER_BASES,
} from "@/lib/engineering-charge/types";
import { waiveCharge } from "@/lib/engineering-charge/vendor-actions";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const STANDARD = "EBATT-901";
const ID_MAX = 128;
const waiveBody = z.object({
  basis: z.enum(WAIVER_BASES).optional(),
  note: z.string().trim().max(ENGINEERING_CHARGE_TEXT_MAX).optional(),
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
  const parsed = waiveBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("validation_error", CHARGE_ERRORS.body, { requestId });
  const { id } = await params;
  if (id.length === 0 || id.length > ID_MAX) return notFound(requestId);

  const result = await waiveCharge(env.DB, auth.context.actor, auth.context.userId, {
    chargeId: id,
    basis: parsed.data.basis ?? null,
    note: parsed.data.note && parsed.data.note.length > 0 ? parsed.data.note : null,
  });
  if (result.ok) return apiSuccess(result.read, { standard: STANDARD, requestId });
  if (result.reason === "not_found") return notFound(requestId);
  if (result.reason === "forbidden") {
    return apiError("authorization_error", CHARGE_ERRORS.role, { status: 403, requestId });
  }
  return apiError("validation_error", CHARGE_ERRORS.state, {
    status: 409, requestId, details: { code: "illegal_state" },
  });
}
