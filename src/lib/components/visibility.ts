/**
 * power_components visibility (EBATT-688; ADR-026 rule kept as ADR-046 decision 4's one-release
 * compatibility mapping). Two views (SPEC S-5):
 * - "owner": the tenant's catalog_scope rule, verbatim. Write paths, the admin route and the CSV
 *   export read it, so the OD-21 round-trip is unchanged and a hidden row stays editable.
 * - "site": the scope rule, plus components whose product the site owner enabled, minus those it
 *   hid. With no org_overlays rows it selects exactly the "owner" rows.
 */
import type { CatalogScope } from "@/lib/api/tenant";
import { componentOverlayClauses, type SqlClause } from "@/lib/products/overlays";

export type ComponentView = "owner" | "site";

/** The ADR-026 rule (moved from queries.ts). tenant_plus_global is the pre-PW clause, verbatim. */
const VISIBLE: Record<CatalogScope, (tenantId: string) => SqlClause> = {
  global: () => ({ where: "pc.tenant_id IS NULL", binds: [] }),
  tenant_only: (tenantId) => ({ where: "pc.tenant_id = ?", binds: [tenantId] }),
  tenant_plus_global: (tenantId) => ({ where: "(pc.tenant_id IS NULL OR pc.tenant_id = ?)", binds: [tenantId] }),
};

/** WHERE fragment over `pc` for one tenant, scope and view; binds in placeholder order. */
export function componentVisibility(tenantId: string, scope: CatalogScope, view: ComponentView): SqlClause {
  const base = VISIBLE[scope](tenantId);
  if (view === "owner") return base;
  const { enabled, hidden } = componentOverlayClauses(tenantId);
  return {
    where: `(${base.where} OR ${enabled.where}) AND NOT ${hidden.where}`,
    binds: [...base.binds, ...enabled.binds, ...hidden.binds],
  };
}
