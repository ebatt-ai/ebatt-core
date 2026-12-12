/**
 * GET/PUT /api/v1/engineering-charges/defaults (EBATT-901; plan §5.2, §7, §13 NR_S2). The site's
 * vendor keeps one optional default amount, currency and terms. A site has one owner organisation
 * (tenants.owner_org_id); only that org's owner or admin reads or writes it. GET without siteId
 * answers only when the acting org owns exactly one site, so /seller/engineering-charge needs no
 * site id of its own. Everything else is 404 X-1; a member or viewer of the owning org is 403 X-2.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import {
  readChargeDefaults, resolveVendorSite, saveChargeDefaults,
} from "@/lib/engineering-charge/defaults";
import {
  ENGINEERING_CHARGE_MAX_MINOR, ENGINEERING_CHARGE_TEXT_MAX, isEngineeringChargeWriter,
} from "@/lib/engineering-charge/types";
import { PRICE_CURRENCIES } from "@/lib/quotes/response-schemas";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const STANDARD = "EBATT-901";
const SITE_ID = z.string().min(1).max(128);
const defaultsBody = z.object({
  siteId: SITE_ID,
  amountMinor: z.number().int().min(1).max(ENGINEERING_CHARGE_MAX_MINOR).nullable().optional(),
  currency: z.enum(PRICE_CURRENCIES).nullable().optional(),
  terms: z.string().trim().max(ENGINEERING_CHARGE_TEXT_MAX).nullable().optional(),
}).strict().refine((body) => (body.amountMinor == null) === (body.currency == null), {
  message: "amountMinor and currency are set together",
  path: ["currency"],
});

const notFound = (requestId: string): Response =>
  apiError("validation_error", CHARGE_ERRORS.notFound, { status: 404, requestId });

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const raw = request.nextUrl.searchParams.get("siteId");
  let requestedSite: string | undefined;
  if (raw !== null) {
    const parsedSite = SITE_ID.safeParse(raw);
    if (!parsedSite.success) {
      return apiError("validation_error", CHARGE_ERRORS.body, { requestId });
    }
    requestedSite = parsedSite.data;
  }
  const orgId = auth.context.actor?.org?.id;
  if (orgId === undefined) return notFound(requestId);
  const site = await resolveVendorSite(env.DB, orgId, requestedSite);
  if (site === null) return notFound(requestId);
  if (!isEngineeringChargeWriter(auth.context.actor?.membershipRole)) {
    return apiError("authorization_error", CHARGE_ERRORS.role, { status: 403, requestId });
  }
  const defaults = await readChargeDefaults(env.DB, site.id, orgId);
  return apiSuccess({ site, defaults }, { standard: STANDARD, requestId });
}

export async function PUT(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const parsed = defaultsBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("validation_error", CHARGE_ERRORS.body, { requestId });
  const orgId = auth.context.actor?.org?.id;
  if (orgId === undefined) return notFound(requestId);
  const site = await resolveVendorSite(env.DB, orgId, parsed.data.siteId);
  if (site === null) return notFound(requestId);
  if (!isEngineeringChargeWriter(auth.context.actor?.membershipRole)) {
    return apiError("authorization_error", CHARGE_ERRORS.role, { status: 403, requestId });
  }
  const saved = await saveChargeDefaults(env.DB, {
    siteId: site.id,
    vendorOrgId: orgId,
    amountMinor: parsed.data.amountMinor ?? null,
    currency: parsed.data.currency ?? null,
    vendorTerms: parsed.data.terms && parsed.data.terms.length > 0 ? parsed.data.terms : null,
    updatedBy: auth.context.userId,
  });
  if (!saved.ok) return notFound(requestId);
  return apiSuccess({ defaults: saved.defaults }, { standard: STANDARD, requestId });
}
