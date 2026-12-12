/**
 * GET/POST /api/v1/engineering-charges (EBATT-894; plan §7). A buyer on a branded site asks the
 * site's vendor for an engineering charge on one RFQ; either party reads it. eBatt is not a party
 * and no payment is taken (OD-5). A non-party, an unknown RFQ and an unavailable feature all
 * answer 404 "Not found" (A7). The buyer reads the RFQ only through getQuoteRequestById.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { projectScope } from "@/lib/data/project-scope";
import { loadChargeAvailability } from "@/lib/engineering-charge/availability";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import { insertChargeRequest, readBuyerCharge, readVendorCharge } from "@/lib/engineering-charge/store";
import { ENGINEERING_CHARGE_TEXT_MAX } from "@/lib/engineering-charge/types";
import { getQuoteRequestById } from "@/lib/quotes/queries";
import { QUOTE_WRITE_ROLES } from "@/lib/quotes/quote-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const STANDARD = "EBATT-894";
const RFQ_ID = z.string().min(1).max(128);
const createBody = z.object({
  rfqId: RFQ_ID,
  note: z.string().trim().max(ENGINEERING_CHARGE_TEXT_MAX).optional(),
}).strict();

function resolveEnv(): Env | undefined {
  return (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
}

const notFound = (requestId: string): Response =>
  apiError("validation_error", CHARGE_ERRORS.notFound, { status: 404, requestId });

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = resolveEnv();
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const rfqId = RFQ_ID.safeParse(request.nextUrl.searchParams.get("rfqId"));
  if (!rfqId.success) return apiError("validation_error", CHARGE_ERRORS.body, { requestId });

  const rfq = await getQuoteRequestById(env.DB, rfqId.data, projectScope(auth.context));
  if (rfq !== null) {
    const availability = await loadChargeAvailability(env.DB, requestTenant(auth), rfq);
    const read = rfq.orgId === null
      ? { viewer: "buyer" as const, charge: null, history: [] }
      : await readBuyerCharge(env.DB, rfq.id, rfq.orgId);
    return apiSuccess({
      available: availability.available,
      vendorDisplayName: requestTenant(auth).displayName,
      ...read,
    }, { standard: STANDARD, requestId });
  }
  // Not the buyer: the vendor path authorises on its charge or its site_owner invitation, any host.
  const orgId = auth.context.actor?.org?.id ?? null;
  const vendor = orgId === null ? null : await readVendorCharge(env.DB, rfqId.data, orgId);
  if (vendor === null) return notFound(requestId);
  return apiSuccess({ available: null, ...vendor }, { standard: STANDARD, requestId });
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = resolveEnv();
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const parsed = createBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("validation_error", CHARGE_ERRORS.body, { requestId });

  const rfq = await getQuoteRequestById(env.DB, parsed.data.rfqId, projectScope(auth.context));
  if (rfq === null) return notFound(requestId);
  // Availability before role, so an unavailable feature is invisible to every caller.
  const availability = await loadChargeAvailability(env.DB, requestTenant(auth), rfq);
  if (!availability.available || rfq.orgId === null || rfq.siteId === null) return notFound(requestId);
  const role = auth.context.actor?.membershipRole ?? "";
  if (!(QUOTE_WRITE_ROLES as readonly string[]).includes(role)) {
    return apiError("authorization_error", CHARGE_ERRORS.role, { status: 403, requestId });
  }
  const result = await insertChargeRequest(env.DB, {
    rfqId: rfq.id,
    siteId: rfq.siteId,
    vendorOrgId: availability.vendorOrgId,
    buyerOrgId: rfq.orgId,
    buyerUserId: auth.context.userId,
    note: parsed.data.note && parsed.data.note.length > 0 ? parsed.data.note : null,
  });
  if (!result.ok) {
    return apiError("validation_error", CHARGE_ERRORS.state, {
      status: 409, requestId, details: { code: result.error },
    });
  }
  return apiSuccess({ charge: result.charge }, { standard: STANDARD, requestId, status: 201 });
}
