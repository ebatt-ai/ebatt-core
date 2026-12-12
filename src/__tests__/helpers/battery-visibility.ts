/**
 * Battery read-visibility fixtures for tests (EBATT-BUGFIX-1531).
 *
 * The read functions require a `BatteryVisibility`. For the eBatt tenant every
 * scope yields the pre-1531 SQL (`b.tenant_id = ?` binding `["ebatt"]`), so
 * these fixtures change no query a test asserts on.
 */
import type { CatalogScope } from "@/lib/api/tenant";
import type { BatteryVisibility } from "@/lib/batteries/visibility";

/** A tenant's visibility; the scope defaults to the migration-0081 column default. */
export function visibilityOf(
  tenantId: string,
  scope: CatalogScope = "tenant_plus_global",
): BatteryVisibility {
  return { tenantId, scope };
}

/** The eBatt tenant: the platform catalogue. */
export const EBATT_VISIBILITY: BatteryVisibility = visibilityOf("ebatt");
