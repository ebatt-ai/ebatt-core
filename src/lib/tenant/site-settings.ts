/**
 * Per-site settings (EBATT-892, programme branded-site-2026-12, item BS_S1).
 *
 * Pure and client-safe: imports nothing, no `server-only`, no Node builtin, no D1. The
 * `tenants.site_settings` TEXT column (migration 0125) holds a JSON object of the six keys;
 * an absent column or key takes its default, and an invalid part is logged and takes its
 * default. Tenant `ebatt` is always pinned to the defaults, whatever the column holds.
 */

export const HOME_TOOL_SLUGS = [
  "dc-system-configurator",
  "ieee-485-battery-sizing",
  "hydrogen-venting-calculator",
] as const;

export type HomeToolSlug = (typeof HOME_TOOL_SLUGS)[number];

export interface SiteSettings {
  brandedHome: boolean;
  homeTagline: string | null;
  homeTools: readonly HomeToolSlug[];
  siteVendorOnly: boolean;
  creditsWaived: boolean;
  /** EBATT-894: a buyer may ask the site's vendor for an engineering charge. Off by default. */
  engineeringCharge: boolean;
}

export const DEFAULT_SITE_SETTINGS: Readonly<SiteSettings> = Object.freeze({
  brandedHome: false,
  homeTagline: null,
  homeTools: HOME_TOOL_SLUGS,
  siteVendorOnly: false,
  creditsWaived: false,
  engineeringCharge: false,
});

/** The platform tenant id; `src/lib/api/tenant.ts` re-exports it as DEFAULT_TENANT_ID. */
export const DEFAULT_TENANT_ID = "ebatt";

const TAGLINE_MAX = 160;
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;
const SETTING_KEYS: ReadonlyArray<string> = Object.keys(DEFAULT_SITE_SETTINGS);

/** Logs the event and field name, never the stored text (admin-written data). */
function warn(event: string, tenantId: string, field?: string): void {
  console.warn(JSON.stringify(field === undefined ? { event, tenantId } : { event, tenantId, field }));
}

function parseFlag(value: unknown, tenantId: string, field: string): boolean {
  if (value === undefined) return false;
  if (typeof value === "boolean") return value;
  warn("site_settings_value_rejected", tenantId, field);
  return false;
}

function parseTagline(value: unknown, tenantId: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    warn("site_settings_value_rejected", tenantId, "homeTagline");
    return null;
  }
  const text = value.trim();
  const lower = text.toLowerCase();
  if (
    text.length < 1 ||
    text.length > TAGLINE_MAX ||
    CONTROL_CHAR.test(text) ||
    (lower.includes("minutes") && lower.includes("weeks"))
  ) {
    warn("site_settings_value_rejected", tenantId, "homeTagline");
    return null;
  }
  return text;
}

function parseHomeTools(value: unknown, tenantId: string): readonly HomeToolSlug[] {
  if (value === undefined) return HOME_TOOL_SLUGS;
  if (!Array.isArray(value) || value.length === 0) {
    warn("site_settings_value_rejected", tenantId, "homeTools");
    return HOME_TOOL_SLUGS;
  }
  const seen = new Set<HomeToolSlug>();
  for (const item of value) {
    if (typeof item !== "string" || !(HOME_TOOL_SLUGS as readonly string[]).includes(item)) {
      warn("site_settings_value_rejected", tenantId, "homeTools");
      return HOME_TOOL_SLUGS;
    }
    seen.add(item as HomeToolSlug);
  }
  return [...seen];
}

/**
 * Parses the `tenants.site_settings` TEXT column; every invalid part takes its default.
 * Rule 1 pins `ebatt` to the defaults before the column is read.
 */
export function parseSiteSettings(
  tenantId: string,
  productName: string | null | undefined,
  raw: unknown,
): SiteSettings {
  if (tenantId === DEFAULT_TENANT_ID) return DEFAULT_SITE_SETTINGS;
  if (productName === null || productName === undefined) {
    if (raw !== null && raw !== undefined && raw !== "") warn("site_settings_ignored_unbranded", tenantId);
    return DEFAULT_SITE_SETTINGS;
  }
  if (raw === null || raw === undefined || raw === "") return DEFAULT_SITE_SETTINGS;
  if (typeof raw !== "string") {
    warn("site_settings_parse_failed", tenantId);
    return DEFAULT_SITE_SETTINGS;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warn("site_settings_parse_failed", tenantId);
    return DEFAULT_SITE_SETTINGS;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    warn("site_settings_parse_failed", tenantId);
    return DEFAULT_SITE_SETTINGS;
  }
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!SETTING_KEYS.includes(key)) warn("site_settings_unknown_key", tenantId, key);
  }
  return {
    brandedHome: parseFlag(record.brandedHome, tenantId, "brandedHome"),
    homeTagline: parseTagline(record.homeTagline, tenantId),
    homeTools: parseHomeTools(record.homeTools, tenantId),
    siteVendorOnly: parseFlag(record.siteVendorOnly, tenantId, "siteVendorOnly"),
    creditsWaived: parseFlag(record.creditsWaived, tenantId, "creditsWaived"),
    engineeringCharge: parseFlag(record.engineeringCharge, tenantId, "engineeringCharge"),
  };
}

/**
 * A resolved brand's settings, or the defaults when the brand is absent, `ebatt`, or
 * pre-0125. The tenant-id check is repeated here so a hand-written KV entry cannot change it.
 */
export function siteSettingsOf(
  brand: { tenantId?: string; settings?: SiteSettings } | null | undefined,
): SiteSettings {
  if (!brand || brand.tenantId === DEFAULT_TENANT_ID) return DEFAULT_SITE_SETTINGS;
  return brand.settings ?? DEFAULT_SITE_SETTINGS;
}

/** The reader a TenantConfig goes through; a pre-0125 cached row has no siteSettings. */
export function tenantSiteSettings(tenant: { id: string; siteSettings?: SiteSettings }): SiteSettings {
  return siteSettingsOf({ tenantId: tenant.id, settings: tenant.siteSettings });
}
