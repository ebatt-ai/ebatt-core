/**
 * Site-vendor-only scope (EBATT-896; programme branded-site-2026-12, item BS_S3; OD-48 O-1).
 * A site whose settings carry `siteVendorOnly` sends a quote request only to its owner org and
 * lists only that org's manufacturers. Off — the default, and always on `ebatt` — changes nothing.
 * Every D1 error propagates: the caller fails closed.
 */
import { apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { isOwnerRouted, type RoutingDecision } from "@/lib/quotes/routing";
import { tenantSiteSettings, type SiteSettings } from "@/lib/tenant/site-settings";

/** S-13 (PRD §9): the 409 message when a siteVendorOnly site cannot route to its owner. */
export const SITE_VENDOR_REFUSAL_MESSAGE =
  "This site cannot send quote requests at the moment. Nothing was sent.";

/** D1 binds at most 100 parameters per statement; the cost-analysis query binds three of its own. */
export const MAX_SITE_VENDOR_IDS = 90;

/** True when the site asks for vendor-only routing and the site's decision is not owner-routed. */
export function siteVendorOnlyRefusal(settings: SiteSettings, decision: RoutingDecision): boolean {
  return settings.siteVendorOnly && !isOwnerRouted(decision);
}

/** The 409 envelope for a refused submit or match. Logs the tenant and path only. */
export function siteVendorRefusalResponse(
  requestId: string,
  tenantId: string,
  path: "submit" | "match",
): Response {
  console.warn(JSON.stringify({ event: "site_vendor_only_refused", requestId, tenantId, path }));
  return apiError("validation_error", SITE_VENDOR_REFUSAL_MESSAGE, {
    status: 409,
    requestId,
    details: { reason: "site_vendor_only" },
  });
}

// The owner org must be active: a suspended owner yields no ids, so every listing is empty.
const SITE_VENDOR_IDS_SQL = `SELECT m.id AS id
  FROM manufacturers m
  JOIN tenants t ON t.owner_org_id = m.org_id
  JOIN organisations o ON o.id = t.owner_org_id AND o.status = 'active'
 WHERE t.id = ?1
  ORDER BY m.id
  LIMIT ${MAX_SITE_VENDOR_IDS}`;

/** The manufacturers owned by the site's active owner org. Errors propagate. */
export async function loadSiteVendorManufacturerIds(db: D1Database, siteId: string): Promise<number[]> {
  const { results } = await db.prepare(SITE_VENDOR_IDS_SQL).bind(siteId).all<{ id: number }>();
  return (results ?? []).map((row) => Number(row.id));
}

/** Null when the site does not ask for vendor-only (no D1 read); else the ids a listing may show. */
export async function siteVendorScope(
  db: D1Database,
  tenant: { id: string; siteSettings?: SiteSettings },
): Promise<readonly number[] | null> {
  if (!tenantSiteSettings(tenant).siteVendorOnly) return null;
  return loadSiteVendorManufacturerIds(db, tenant.id);
}
