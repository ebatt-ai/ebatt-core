/**
 * Whether a buyer may ask a site's vendor for an engineering charge on one RFQ (EBATT-894;
 * plan §5.1). The plan's four conditions — the request tenant's `engineeringCharge` setting, the
 * RFQ's origin site, the owner org's active C5 grant, a live `site_owner` invitation — plus two
 * this spec adds: the RFQ is still open to the vendor, and the buyer is not the vendor. Never
 * reads quote_requests: the caller passes the row it read through getQuoteRequestById.
 */
import type { TenantConfig } from "@/lib/api/tenant";
import type { D1Database } from "@/lib/cloudflare-types";
import type { QuoteRequestRow } from "@/lib/quotes/queries";
import { loadSiteOwnerFacts } from "@/lib/quotes/routing";
import { tenantSiteSettings } from "@/lib/tenant/site-settings";

export type UnavailableReason =
  | "setting_off"
  | "other_site"
  | "rfq_not_open"
  | "no_buyer_org"
  | "no_c5"
  | "buyer_is_vendor"
  | "no_site_owner_invitation";

export type ChargeAvailability =
  | { available: true; vendorOrgId: string }
  | { available: false; reason: UnavailableReason };

/** loadRfqForSeller's open set (quote-create.ts:94): the vendor can quote only these. */
export const CHARGEABLE_RFQ_STATUSES: readonly string[] = ["submitted", "sent", "responses_received"];
/** ADR-045: Engineering Services. */
const ENGINEERING_SERVICES = "C5";

export interface AvailabilityFacts {
  settingOn: boolean;
  tenantId: string;
  rfq: Pick<QuoteRequestRow, "siteId" | "orgId" | "status">;
  ownerOrgId: string | null;
  ownerHasC5: boolean;
  invitationLive: boolean;
}

const no = (reason: UnavailableReason): ChargeAvailability => ({ available: false, reason });

export function decideAvailability(f: AvailabilityFacts): ChargeAvailability {
  if (!f.settingOn) return no("setting_off");
  if (f.rfq.siteId !== f.tenantId) return no("other_site");
  if (!CHARGEABLE_RFQ_STATUSES.includes(f.rfq.status)) return no("rfq_not_open");
  if (f.rfq.orgId === null) return no("no_buyer_org");
  if (f.ownerOrgId === null || !f.ownerHasC5) return no("no_c5");
  if (f.rfq.orgId === f.ownerOrgId) return no("buyer_is_vendor");
  if (!f.invitationLive) return no("no_site_owner_invitation");
  return { available: true, vendorOrgId: f.ownerOrgId };
}

// rfq_invitations is not an org-owned table (scripts/lib/org-scope-baseline.ts:18-27).
const LIVE_INVITATION_SQL = `SELECT 1 AS live FROM rfq_invitations
 WHERE rfq_id = ?1 AND invitee_org_id = ?2 AND reason = 'site_owner'
   AND status NOT IN ('declined', 'expired')`;

/** Off (every site today, always on ebatt.ai): no D1 read at all. Errors propagate (fail closed). */
export async function loadChargeAvailability(
  db: D1Database,
  tenant: TenantConfig,
  rfq: Pick<QuoteRequestRow, "id" | "siteId" | "orgId" | "status">,
): Promise<ChargeAvailability> {
  const settingOn = tenantSiteSettings(tenant).engineeringCharge;
  if (!settingOn) return no("setting_off");
  const owner = await loadSiteOwnerFacts(db, tenant.id);
  const live = owner.orgId === null
    ? null
    : await db.prepare(LIVE_INVITATION_SQL).bind(rfq.id, owner.orgId).first<{ live: number }>();
  return decideAvailability({
    settingOn,
    tenantId: tenant.id,
    rfq,
    ownerOrgId: owner.orgId,
    ownerHasC5: owner.capabilities.includes(ENGINEERING_SERVICES),
    invitationLive: live !== null,
  });
}
