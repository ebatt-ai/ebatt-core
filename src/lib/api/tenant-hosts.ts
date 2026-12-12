/**
 * Every host a tenant answers on (EBATT-682 S4, ADR-060). `tenants.domain` stays the primary and
 * keeps resolving; `tenant_domains` (migration 0095) adds aliases. Pure with respect to tenant.ts
 * (type-only import, D1 passed in), so it carries no `server-only` and tests need no mock.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { TenantConfig } from "./tenant";

type TenantRow = Record<string, unknown>;

const HOSTS_SELECT =
  "SELECT t.*, (SELECT json_group_array(h.host) FROM tenant_domains h WHERE h.tenant_id = t.id) AS hosts_json\nFROM tenants t";

/** A Host matches the tenant's primary (`tenants.domain`) or any `tenant_domains` row; primary wins. */
export const TENANT_BY_HOST_SQL = `${HOSTS_SELECT}
WHERE t.is_active = 1
  AND (t.domain = ?1 OR t.id = (SELECT d.tenant_id FROM tenant_domains d WHERE d.host = ?1))
ORDER BY (t.domain = ?1) DESC
LIMIT 1`;

export const TENANT_BY_ID_SQL = `${HOSTS_SELECT}
WHERE t.id = ? AND t.is_active = 1`;

/** The pre-0095 statements, byte-for-byte; the fail-safe path when tenant_domains cannot be read. */
export const LEGACY_BY_HOST_SQL = "SELECT * FROM tenants WHERE domain = ? AND is_active = 1";
export const LEGACY_BY_ID_SQL = "SELECT * FROM tenants WHERE id = ? AND is_active = 1";

/**
 * Runs `sql` and, if it throws (e.g. "no such table" when the worker deployed before 0095),
 * logs one structured error and runs the legacy statement instead (A15-x). A failure of the
 * legacy statement propagates, exactly as before this sprint. The bound value is never logged.
 */
async function firstWithFallback(
  db: D1Database,
  sql: string,
  legacySql: string,
  value: string,
  lookup: "host" | "id",
): Promise<TenantRow | null> {
  try {
    return await db.prepare(sql).bind(value).first<TenantRow>();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ event: "tenant_domains_lookup_failed", lookup, message }));
    return db.prepare(legacySql).bind(value).first<TenantRow>();
  }
}

/** The active tenant row answering on `host` (primary or alias), with `hosts_json`. */
export function tenantRowByHost(db: D1Database, host: string): Promise<TenantRow | null> {
  return firstWithFallback(db, TENANT_BY_HOST_SQL, LEGACY_BY_HOST_SQL, host, "host");
}

/** The active tenant row with id `tenantId`, with `hosts_json`. */
export function tenantRowById(db: D1Database, tenantId: string): Promise<TenantRow | null> {
  return firstWithFallback(db, TENANT_BY_ID_SQL, LEGACY_BY_ID_SQL, tenantId, "id");
}

function warnHostsParseFailed(row: TenantRow): unknown[] {
  console.warn(JSON.stringify({ event: "tenant_hosts_parse_failed", tenantId: row.id }));
  return [];
}

function parseHostsJson(row: TenantRow): unknown[] {
  const raw = row.hosts_json;
  // Absent or null is the legacy (pre-0095 / fail-safe) row shape, not an error.
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== "string") return warnHostsParseFailed(row);
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : warnHostsParseFailed(row);
  } catch {
    return warnHostsParseFailed(row);
  }
}

/** The row's hosts: `domain` first, then its `tenant_domains` hosts; lowercased, de-duplicated. */
export function parseTenantHosts(row: TenantRow): string[] {
  const candidates = [row.domain, ...parseHostsJson(row)];
  const hosts = candidates
    .filter((h): h is string => typeof h === "string")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h !== "");
  return [...new Set(hosts)];
}

/** The only reader of a tenant's hosts: AI_CACHE may hold pre-0095 JSON without `hosts`. */
export function tenantHosts(tenant: Pick<TenantConfig, "domain" | "hosts">): string[] {
  return tenant.hosts && tenant.hosts.length > 0 ? [...tenant.hosts] : [tenant.domain];
}

/** CORS origins for a tenant: its cors origin, every host over https, and www. of the primary. */
export function tenantAllowedOrigins(tenant: TenantConfig): string[] {
  const origins = [
    tenant.corsOrigin,
    ...tenantHosts(tenant).map((h) => `https://${h}`),
    `https://www.${tenant.domain}`,
  ];
  return [...new Set(origins)];
}

/** The host to put in a URL that answers this request: the served host, else the primary. */
export function tenantSiteHost(tenant: Pick<TenantConfig, "domain" | "servedHost">): string {
  return tenant.servedHost ?? tenant.domain;
}
