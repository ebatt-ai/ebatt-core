/**
 * Organisation overlays (EBATT-688, MT-P2-S2; ADR-046 decision 4; 02-DOMAIN-MODEL.md:46).
 * The SQL that applies a site owner's overlay to a power_components read aliased `pc`. It lives
 * here because it joins `products` (products-sql-confinement.test.ts).
 * The org is the site's owner (tenants.owner_org_id), read inside the statement, never the acting
 * org: an overlay curates what a site shows and never decides data ownership
 * (src/lib/orgs/actor-context.ts:6-7). A NULL owner matches no row, so the scope rule applies.
 */
import { visibleProductClause } from "./queries";

/** The four 0/1 columns of org_overlays (migration 0098). */
export const ORG_OVERLAY_FLAGS = ["enabled", "recommended", "default_for_category", "hidden"] as const;
export type OrgOverlayFlag = (typeof ORG_OVERLAY_FLAGS)[number];

/** recommended and default_for_category are stored only in EBATT-688 (SPEC S-6). */
type ReadFlag = Extract<OrgOverlayFlag, "enabled" | "hidden">;

/** A WHERE fragment and its binds, in placeholder order. */
export interface SqlClause {
  where: string;
  binds: string[];
}

const NO_CLAUSE: SqlClause = { where: "1 = 1", binds: [] };

/**
 * EXISTS over the site owner's overlay rows on the outer `pc` row's product with `flag` set.
 * One template literal on purpose: the org-scope guard judges each literal on its own and must see
 * `FROM org_overlays ov` and `ov.org_id` together.
 */
function overlayExists(tenantId: string, flag: ReadFlag, product: SqlClause): SqlClause {
  return {
    where: `EXISTS (SELECT 1 FROM org_overlays ov JOIN products p ON p.id = ov.product_id
      WHERE ov.org_id = (SELECT t.owner_org_id FROM tenants t WHERE t.id = ?) AND ov.${flag} = 1
      AND p.spec_table = 'power_components' AND p.spec_id = pc.id AND ${product.where})`,
    binds: [tenantId, ...product.binds],
  };
}

/**
 * The site owner's overlay on `pc`. `enabled`: the owner enabled the row's product and that
 * product passes the anonymous registry rule, so an overlay never widens visibility (SPEC S-4).
 * `hidden`: the owner hid it. Callers compose `(scope rule OR enabled) AND NOT hidden`.
 * The `hidden` term reads `products` without `visibleProductClause` on purpose: it only subtracts
 * rows, so it can never expose one (SPEC Amendment 3).
 */
export function componentOverlayClauses(tenantId: string): { enabled: SqlClause; hidden: SqlClause } {
  const anonymous = visibleProductClause({ authenticated: false, orgId: null });
  return {
    enabled: overlayExists(tenantId, "enabled", anonymous),
    hidden: overlayExists(tenantId, "hidden", NO_CLAUSE),
  };
}
