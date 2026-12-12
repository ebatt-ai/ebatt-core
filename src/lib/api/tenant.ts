/**
 * Tenant detection middleware for multi-tenancy.
 * Resolves tenant from Host header, caches in KV.
 */
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { parseTenantHosts, tenantRowByHost, tenantRowById } from "./tenant-hosts";
import {
  DEFAULT_SITE_SETTINGS, DEFAULT_TENANT_ID, parseSiteSettings, tenantSiteSettings, type SiteSettings,
} from "@/lib/tenant/site-settings";

/** Moved to site-settings.ts (EBATT-892); re-exported so every existing importer is unchanged. */
export { DEFAULT_TENANT_ID, tenantSiteSettings };

/**
 * ADR-026 catalogue scopes; the vocabulary the 0081 column holds (no CHECK, house rule).
 * Batteries: the live visibility rule (src/lib/batteries/visibility.ts; plan mt-p2 D1).
 * Components: read only as the overlay compatibility mapping (src/lib/components/visibility.ts,
 * EBATT-688) for one release; the column is not dropped or renamed.
 */
export const CATALOG_SCOPES = ["global", "tenant_only", "tenant_plus_global"] as const;
export type CatalogScope = (typeof CATALOG_SCOPES)[number];
/** The 0081 column default: today's power_components visibility (global rows + the caller tenant's). */
export const DEFAULT_CATALOG_SCOPE: CatalogScope = "tenant_plus_global";

/** Brand values that may reach markup, validated (null = not set or rejected). */
export interface TenantBrandFields {
  logoUrl: string | null;
  primaryColorHex: string | null;
  productName: string | null;
}

/** What server components resolve per request and client components read from context. */
export interface TenantBrand extends TenantBrandFields {
  tenantId: string;
  displayName: string;
  /** Per-site settings (0125); absent on DEFAULT_TENANT_BRAND and on a pre-0125 cached brand. */
  settings?: SiteSettings;
}

export interface TenantConfig {
  id: string;
  name: string;
  domain: string;
  displayName: string;
  fromEmail: string;
  replyToEmail: string;
  corsOrigin: string;
  cookieDomain: string;
  stripeProductPrefix: string;
  sourceSite: string;
  // DSC-PW-S1 (EBATT-585). Optional because AI_CACHE holds pre-0081 JSON without
  // them for up to TENANT_CACHE_TTL. Read only through tenantBrandFields / tenantCatalogScope.
  logoUrl?: string | null;
  primaryColorHex?: string | null;
  productName?: string | null;
  iconUrl?: string | null;
  manifestUrl?: string | null;
  catalogScope?: CatalogScope;
  /** ADR-060 (EBATT-682 S4): every host this tenant answers on, primary first. Optional because
   *  AI_CACHE holds pre-0095 JSON without it for up to TENANT_CACHE_TTL. Read via tenantHosts. */
  hosts?: readonly string[];
  /** Per-site settings (0125). Optional because AI_CACHE holds pre-0125 JSON for up to TENANT_CACHE_TTL. */
  siteSettings?: SiteSettings;
  /** The Host that resolved this request (set only by resolveTenantFromHost; never cached). */
  servedHost?: string;
}

interface TenantEnv {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

const TENANT_CACHE_TTL = 3600; // 1 hour

/**
 * Extract clean domain from a Host header value.
 * Strips port and www. prefix.
 */
function extractDomain(host: string | null): string | null {
  if (!host) return null;
  return host.split(":")[0].replace(/^www\./, "").toLowerCase();
}

const BRAND_COLOR = /^#[0-9a-fA-F]{6}$/;
const SAME_ORIGIN_PATH = /^\/[A-Za-z0-9/_.-]+$/;

/** A colour that may reach a style attribute. */
export function isSafeBrandColor(value: string): boolean {
  return BRAND_COLOR.test(value);
}

/** WCAG 2.2 SC 1.4.3 (AA) minimum contrast for normal-size text. */
export const WCAG_AA_TEXT_CONTRAST = 4.5;

/** WCAG 2.x relative luminance of a #rrggbb colour; NaN for any other shape. */
function relativeLuminance(hex: string): number {
  if (!BRAND_COLOR.test(hex)) return Number.NaN;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG contrast ratio of two #rrggbb colours, 1–21, order-independent (#1409). Pure and
 * client-safe: the tenant headers call it. A value isSafeBrandColor rejects yields NaN,
 * so a `>= WCAG_AA_TEXT_CONTRAST` gate fails closed.
 */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const [hi, lo] = [relativeLuminance(fgHex), relativeLuminance(bgHex)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

/** A logo URL that may reach <img src>: a same-origin path (not protocol-relative "//") or https. */
export function isSafeLogoUrl(value: string): boolean {
  if (SAME_ORIGIN_PATH.test(value)) return !value.startsWith("//");
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function parseCatalogScope(value: unknown): CatalogScope {
  return (CATALOG_SCOPES as readonly unknown[]).includes(value) ? (value as CatalogScope) : DEFAULT_CATALOG_SCOPE;
}

/** Logs the field, never the value (it is admin-written data that failed validation). */
function rejectBrandValue(tenantId: string, field: string): null {
  console.warn(JSON.stringify({ event: "tenant_brand_value_rejected", tenantId, field }));
  return null;
}

/**
 * Map D1 row to TenantConfig.
 */
function rowToTenantConfig(row: Record<string, unknown>): TenantConfig {
  return {
    id: row.id as string,
    name: row.name as string,
    domain: row.domain as string,
    displayName: row.display_name as string,
    fromEmail: row.from_email as string,
    replyToEmail: row.reply_to_email as string,
    corsOrigin: row.cors_origin as string,
    cookieDomain: row.cookie_domain as string,
    stripeProductPrefix: row.stripe_product_prefix as string,
    sourceSite: row.source_site as string,
    logoUrl: nonEmptyString(row.logo_url),
    primaryColorHex: nonEmptyString(row.primary_color_hex),
    productName: nonEmptyString(row.product_name),
    iconUrl: nonEmptyString(row.icon_url),
    manifestUrl: nonEmptyString(row.manifest_url),
    catalogScope: parseCatalogScope(row.catalog_scope),
    hosts: parseTenantHosts(row),
    siteSettings: parseSiteSettings(row.id as string, nonEmptyString(row.product_name), row.site_settings),
  };
}

/**
 * Resolve tenant from request Host header.
 * Lookup order: KV cache → D1 → fallback to default tenant.
 */
export async function resolveTenant(
  request: Request,
  env: TenantEnv,
): Promise<TenantConfig> {
  return resolveTenantFromHost(request.headers.get("Host"), env);
}

/**
 * Resolve tenant from a Host header value, for callers that hold no Request
 * (server components read it from next/headers). The one lookup behind
 * resolveTenant: KV cache → D1 → fallback to default tenant. EBATT-584.
 */
export async function resolveTenantFromHost(
  host: string | null,
  env: TenantEnv,
): Promise<TenantConfig> {
  const domain = extractDomain(host);

  // Dev: localhost always resolves to ebatt
  if (!domain || domain === "localhost") {
    return resolveTenantById(DEFAULT_TENANT_ID, env);
  }

  const cacheKey = `tenant:${domain}`;

  // Try KV cache first
  if (env.AI_CACHE) {
    try {
      const cached = await env.AI_CACHE.get(cacheKey, "json");
      if (cached) return { ...(cached as TenantConfig), servedHost: domain };
    } catch {
      // KV unavailable — fall through to D1
    }
  }

  // D1 lookup by primary domain or tenant_domains alias (fails safe to tenants.domain, A15-x)
  const row = await tenantRowByHost(env.DB, domain);

  if (row) {
    const tenant = rowToTenantConfig(row);
    // Cache in KV
    if (env.AI_CACHE) {
      try {
        await env.AI_CACHE.put(
          cacheKey,
          JSON.stringify(tenant),
          { expirationTtl: TENANT_CACHE_TTL },
        );
      } catch {
        // KV write failure — non-blocking
      }
    }
    // servedHost is per request: cached above without it.
    return { ...tenant, servedHost: domain };
  }

  // Fallback: unknown domain → default tenant
  return resolveTenantById(DEFAULT_TENANT_ID, env);
}

/**
 * Resolve tenant by ID (used for fallback and direct lookups).
 */
export async function resolveTenantById(
  tenantId: string,
  env: TenantEnv,
): Promise<TenantConfig> {
  const cacheKey = `tenant:id:${tenantId}`;

  // Try KV cache
  if (env.AI_CACHE) {
    try {
      const cached = await env.AI_CACHE.get(cacheKey, "json");
      if (cached) return cached as TenantConfig;
    } catch {
      // KV unavailable
    }
  }

  const row = await tenantRowById(env.DB, tenantId);

  if (row) {
    const tenant = rowToTenantConfig(row);
    if (env.AI_CACHE) {
      try {
        await env.AI_CACHE.put(
          cacheKey,
          JSON.stringify(tenant),
          { expirationTtl: TENANT_CACHE_TTL },
        );
      } catch {
        // KV write failure
      }
    }
    return tenant;
  }

  // Absolute fallback: hardcoded ebatt config (migration not yet applied)
  return {
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
    displayName: "eBatt.ai",
    fromEmail: "eBatt.ai <reports@ebatt.ai>",
    replyToEmail: "support@ebatt.ai",
    corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai",
    stripeProductPrefix: "eBatt.ai",
    sourceSite: "ebatt.ai",
    logoUrl: null,
    primaryColorHex: null,
    productName: null,
    catalogScope: DEFAULT_CATALOG_SCOPE,
    siteSettings: DEFAULT_SITE_SETTINGS,
  };
}

/** The only reader of a tenant's brand fields: absent keys → null, unsafe values → null (logged). */
export function tenantBrandFields(tenant: TenantConfig): TenantBrandFields {
  const color = nonEmptyString(tenant.primaryColorHex);
  const logo = nonEmptyString(tenant.logoUrl);
  return {
    productName: nonEmptyString(tenant.productName),
    primaryColorHex: color === null || isSafeBrandColor(color) ? color : rejectBrandValue(tenant.id, "primary_color_hex"),
    logoUrl: logo === null || isSafeLogoUrl(logo) ? logo : rejectBrandValue(tenant.id, "logo_url"),
  };
}

/** The only reader of a tenant's catalogue scope: absent or unknown → DEFAULT_CATALOG_SCOPE. */
export function tenantCatalogScope(tenant: TenantConfig): CatalogScope {
  return parseCatalogScope(tenant.catalogScope);
}
