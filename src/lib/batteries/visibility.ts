/**
 * Battery catalogue visibility (EBATT-BUGFIX-1531, ADR-026).
 *
 * The one rule deciding which `batteries` rows a tenant may READ. Writes never
 * go through here: they keep binding only the caller's own tenant id.
 */
import {
  DEFAULT_TENANT_ID,
  resolveTenantById,
  tenantCatalogScope,
  type CatalogScope,
  type TenantConfig,
} from "@/lib/api/tenant";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

/** Who is reading, and under which ADR-026 catalogue scope. */
export type BatteryVisibility = { tenantId: string; scope: CatalogScope };

/** A WHERE fragment on the `b` alias of `batteries`, plus its binds in order. */
export type BatteryVisibilityClause = { where: string; binds: string[] };

const SINGLE_TENANT = "b.tenant_id = ?";
const TENANT_AND_GLOBAL = "b.tenant_id IN (?, ?)";

const CLAUSE: Record<CatalogScope, (tenantId: string) => BatteryVisibilityClause> = {
  global: () => ({ where: SINGLE_TENANT, binds: [DEFAULT_TENANT_ID] }),
  tenant_only: (tenantId) => ({ where: SINGLE_TENANT, binds: [tenantId] }),
  tenant_plus_global: (tenantId) =>
    tenantId === DEFAULT_TENANT_ID
      ? { where: SINGLE_TENANT, binds: [tenantId] }
      : { where: TENANT_AND_GLOBAL, binds: [tenantId, DEFAULT_TENANT_ID] },
};

/**
 * The read-visibility clause for battery queries.
 *
 * "Global" battery rows are the rows owned by `DEFAULT_TENANT_ID` (`'ebatt'`),
 * NOT rows with a NULL tenant: `batteries.tenant_id` is `TEXT NOT NULL DEFAULT
 * 'ebatt'` (migration 0043), and making it nullable needs a table rebuild that
 * fails on remote D1 because of the FK. The eBatt tenant's catalogue is the
 * platform catalogue. So:
 *
 * | scope                | where                  | binds                            |
 * |----------------------|------------------------|----------------------------------|
 * | `global`             | `b.tenant_id = ?`      | `[DEFAULT_TENANT_ID]`            |
 * | `tenant_only`        | `b.tenant_id = ?`      | `[tenantId]`                     |
 * | `tenant_plus_global` | `b.tenant_id IN (?, ?)`| `[tenantId, DEFAULT_TENANT_ID]`  |
 *
 * `tenant_plus_global` for `DEFAULT_TENANT_ID` itself collapses to `= ?` with
 * one bind, so the eBatt tenant gets exactly the pre-fix SQL under every scope.
 * Only ever used for reads (ADR-026; EBATT-BUGFIX-1531).
 */
export function visibleBatteryClause(v: BatteryVisibility): BatteryVisibilityClause {
  return CLAUSE[v.scope](v.tenantId);
}

/**
 * A cache-key fragment naming the rows `v` may read. Equal binds mean an equal
 * result set, so a cached battery read must carry this or one tenant's result
 * can be served to another.
 */
export function batteryVisibilityKey(v: BatteryVisibility): string {
  return visibleBatteryClause(v).binds.join(",");
}

/** The visibility of a Host-resolved tenant; an absent/unknown scope → DEFAULT_CATALOG_SCOPE. */
export function batteryVisibility(tenant: TenantConfig): BatteryVisibility {
  return { tenantId: tenant.id, scope: tenantCatalogScope(tenant) };
}

/** The env `resolveTenantById` reads (its own `TenantEnv` is not exported). */
export type BatteryVisibilityEnv = { DB: D1Database; AI_CACHE?: KVNamespace };

/**
 * The visibility of a caller that holds only a tenant id (session-authenticated
 * routes, AI tools, workflow executors). The scope comes from the tenant row via
 * `resolveTenantById` (KV-cached for 1 h when `AI_CACHE` is bound).
 *
 * The caller's own id is kept even when the tenant row is missing or inactive:
 * `resolveTenantById` then falls back to a hard-coded eBatt config, whose
 * `DEFAULT_CATALOG_SCOPE` (`tenant_plus_global`) reads the caller's own rows plus
 * the global catalogue — never another tenant's rows.
 */
export async function batteryVisibilityForTenantId(
  tenantId: string,
  env: BatteryVisibilityEnv,
): Promise<BatteryVisibility> {
  const tenant = await resolveTenantById(tenantId, env);
  return { tenantId, scope: tenantCatalogScope(tenant) };
}

/**
 * A once-per-factory resolver: the first call starts the lookup, later calls
 * share it, and a rejected lookup is not memoised (the next call retries).
 */
export function lazyBatteryVisibility(
  tenantId: string,
  env: BatteryVisibilityEnv,
): () => Promise<BatteryVisibility> {
  let pending: Promise<BatteryVisibility> | undefined;
  return () =>
    (pending ??= batteryVisibilityForTenantId(tenantId, env).catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}
