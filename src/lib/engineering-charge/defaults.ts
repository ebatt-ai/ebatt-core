/**
 * The vendor's optional site default (EBATT-901; plan §5.2, §13 NR_S2). A site has one owner
 * organisation (tenants.owner_org_id); only that org's owner or admin reads or writes its
 * default. A3 (binding): a site resolves only when it is branded and its owner has switched
 * engineeringCharge on — tenant `ebatt`, a site with `product_name` NULL and a switched-off site
 * all resolve to null, so the defaults page/route answer 404 until the operator switches it on.
 * The table is keyed by site_id, so the upsert refuses to overwrite a row that another
 * organisation owns (0 changes → not_found).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { parseSiteSettings } from "@/lib/tenant/site-settings";

export interface VendorSite {
  id: string;
  displayName: string;
}

export interface ChargeDefaultsView {
  siteId: string;
  amountMinor: number | null;
  currency: string | null;
  vendorTerms: string | null;
  updatedAt: string;
}

export interface DefaultsInput {
  siteId: string;
  vendorOrgId: string;
  amountMinor: number | null;
  currency: string | null;
  vendorTerms: string | null;
  updatedBy: string;
}

export type DefaultsWrite =
  | { ok: true; defaults: ChargeDefaultsView }
  | { ok: false; reason: "not_found" };

interface SiteRow {
  id: string;
  display_name: string;
  product_name: string | null;
  site_settings: string | null;
}

interface DefaultsRow {
  site_id: string;
  amount_minor: number | null;
  currency: string | null;
  vendor_terms: string | null;
  updated_at: string;
}

const SITE_SQL = `SELECT id, COALESCE(display_name, id) AS display_name, product_name, site_settings
  FROM tenants WHERE id = ?1 AND owner_org_id = ?2`;
const OWNED_SITES_SQL = `SELECT id, COALESCE(display_name, id) AS display_name, product_name, site_settings
  FROM tenants WHERE owner_org_id = ?1 ORDER BY id`;

/** A3: only a switched-on branded site; `ebatt`, a NULL product_name and an off switch are all null. */
function chargeEnabled(row: SiteRow): boolean {
  return parseSiteSettings(row.id, row.product_name, row.site_settings).engineeringCharge;
}

function toSite(row: SiteRow): VendorSite {
  return { id: row.id, displayName: row.display_name };
}

/** The site when `orgId` owns it and it is switched on; with `siteId` absent, only when exactly one owned site is on. */
export async function resolveVendorSite(
  db: D1Database,
  orgId: string,
  siteId?: string,
): Promise<VendorSite | null> {
  if (siteId !== undefined) {
    const row = await db.prepare(SITE_SQL).bind(siteId, orgId).first<SiteRow>();
    return row === null || !chargeEnabled(row) ? null : toSite(row);
  }
  const rows = (await db.prepare(OWNED_SITES_SQL).bind(orgId).all<SiteRow>()).results ?? [];
  const enabled = rows.filter(chargeEnabled);
  return enabled.length === 1 ? toSite(enabled[0]) : null;
}

const READ_SQL = `SELECT site_id, amount_minor, currency, vendor_terms, updated_at
  FROM engineering_charge_defaults WHERE site_id = ?1 AND vendor_org_id = ?2`;

function toView(row: DefaultsRow): ChargeDefaultsView {
  return {
    siteId: row.site_id,
    amountMinor: row.amount_minor,
    currency: row.currency,
    vendorTerms: row.vendor_terms,
    updatedAt: row.updated_at,
  };
}

export async function readChargeDefaults(
  db: D1Database,
  siteId: string,
  vendorOrgId: string,
): Promise<ChargeDefaultsView | null> {
  const row = await db.prepare(READ_SQL).bind(siteId, vendorOrgId).first<DefaultsRow>();
  return row === null ? null : toView(row);
}

const UPSERT_SQL = `INSERT INTO engineering_charge_defaults
  (site_id, vendor_org_id, amount_minor, currency, vendor_terms, updated_by, updated_at)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
ON CONFLICT(site_id) DO UPDATE SET
  amount_minor = excluded.amount_minor, currency = excluded.currency,
  vendor_terms = excluded.vendor_terms, updated_by = excluded.updated_by, updated_at = excluded.updated_at
WHERE engineering_charge_defaults.vendor_org_id = excluded.vendor_org_id`;

export async function saveChargeDefaults(
  db: D1Database,
  input: DefaultsInput,
  now: Date = new Date(),
): Promise<DefaultsWrite> {
  const result = await db.prepare(UPSERT_SQL).bind(
    input.siteId, input.vendorOrgId, input.amountMinor, input.currency,
    input.vendorTerms, input.updatedBy, now.toISOString(),
  ).run();
  if ((result.meta?.changes ?? 0) !== 1) return { ok: false, reason: "not_found" };
  const defaults = await readChargeDefaults(db, input.siteId, input.vendorOrgId);
  return defaults === null ? { ok: false, reason: "not_found" } : { ok: true, defaults };
}
