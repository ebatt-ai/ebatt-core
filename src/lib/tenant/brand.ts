/**
 * Request-scoped tenant brand for server components (DSC-PW-S1 / EBATT-585).
 * Host from next/headers → resolveTenantFromHost (EBATT-584; KV-cached 1 h).
 * Any resolution failure → DEFAULT_TENANT_BRAND: branding never fails a page.
 * EBATT-615: a branded tenant's head metadata is fully white-label (origin rides on RequestTenantBrand).
 */
import "server-only";
import { cache, type CSSProperties } from "react";
import { headers } from "next/headers";
import type { Metadata } from "next";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import {
  DEFAULT_TENANT_ID, isSafeLogoUrl, resolveTenantFromHost, tenantBrandFields, tenantSiteSettings, type TenantBrand,
} from "@/lib/api/tenant";
import { siteSettingsOf } from "@/lib/tenant/site-settings";

export const DEFAULT_TENANT_BRAND: TenantBrand = {
  tenantId: DEFAULT_TENANT_ID, displayName: "eBatt.ai", productName: null, logoUrl: null, primaryColorHex: null,
};

/** The request's brand plus the row's validated icon/manifest and the tenant's https origin. */
export type RequestTenantBrand = TenantBrand & {
  origin?: string | null;
  /** EBATT-960 (0132): validated before they reach <head>; null when absent or unsafe. */
  iconUrl?: string | null;
  manifestUrl?: string | null;
};

/** Only a branded tenant gets the provider and a <body> style (SPEC §2.4). */
export function isBrandedTenant(brand: TenantBrand): boolean {
  return brand.productName !== null || brand.logoUrl !== null || brand.primaryColorHex !== null;
}

export function brandBodyStyle(brand: TenantBrand): CSSProperties | undefined {
  return brand.primaryColorHex ? ({ "--brand-primary": brand.primaryColorHex } as CSSProperties) : undefined;
}

/**
 * eBatt's icons (EBATT-610), for every tenant without its own. No link names
 * /icons/icon-192x192.png: RA-PW-b/c/f (verify-dsc-pw-tenant-brand.ts) read that
 * path as the fixture tenant's logo; /favicon.ico wraps that same PNG.
 */
export const DEFAULT_TENANT_ICONS: Metadata["icons"] = {
  icon: [
    { url: "/favicon.ico", sizes: "192x192" },
    { url: "/icons/icon-512x512.png", type: "image/png", sizes: "512x512" },
  ],
  shortcut: "/favicon.ico",
  apple: "/icons/icon-512x512.png",
};

/**
 * A tenant's own icon from its row (EBATT-960), or eBatt's defaults when the row has none — or
 * a URL whose type this cannot name. The SVG-only tenant gets no shortcut or apple-touch-icon,
 * exactly as the retired map did.
 */
export function tenantIcons(iconUrl: string | null): Metadata["icons"] {
  if (iconUrl === null) return DEFAULT_TENANT_ICONS;
  if (iconUrl.endsWith(".svg")) return { icon: { url: iconUrl, type: "image/svg+xml" } };
  if (iconUrl.endsWith(".png")) return { icon: { url: iconUrl, type: "image/png" } };
  return DEFAULT_TENANT_ICONS;
}

/** A branded tenant's own manifest, or null when the row has none (never eBatt's). */
export function tenantManifest(manifestUrl: string | null): string | null {
  return manifestUrl;
}

const BARE_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** The tenant's own origin from the domain its host resolved by; null when the column is not a bare hostname. */
export function tenantOrigin(domain: string): string | null {
  return BARE_HOSTNAME.test(domain) ? `https://${domain}` : null;
}

/**
 * EBATT-615 named template for a branded tenant's description (owner-reviewable wording).
 * EBATT-BUGFIX-1516: a product name that already contains the display name (case-insensitive)
 * is used alone, as `${productName}.`; otherwise `${productName} by ${displayName}.`.
 * An empty displayName is contained in every string, so it yields `${productName}.`, never " by .".
 */
export function brandedDescription(productName: string, displayName: string): string {
  return productName.toLowerCase().includes(displayName.toLowerCase())
    ? `${productName}.`
    : `${productName} by ${displayName}.`;
}

/**
 * Every tenant gets its icons (EBATT-610). A tenant that names its product also replaces every
 * eBatt-identity field (EBATT-615): its own names, origin and manifest (or none), no eBatt image.
 * The card objects are built, not spread from base, so no base sub-field reaches a tenant's head.
 * keywords and robots pass through.
 */
export function brandMetadata(base: Metadata, brand: RequestTenantBrand): Metadata {
  const icons = tenantIcons(brand.iconUrl ?? null);
  const { productName: title, displayName } = brand;
  if (!title) return { ...base, icons };
  const url = brand.origin ?? undefined;
  const description = brandedDescription(title, displayName);
  return {
    ...base, title, description, icons,
    authors: [{ name: displayName }], creator: displayName, publisher: displayName,
    alternates: url ? { canonical: url } : null,
    manifest: tenantManifest(brand.manifestUrl ?? null),
    appleWebApp: { capable: true, statusBarStyle: "black-translucent", title },
    openGraph: { type: "website", locale: "en_US", url, title, description, siteName: displayName },
    twitter: { card: "summary", title, description },
  };
}

const CANONICAL_PATH = /^https:\/\/[^/]+(\/[^?#]*)$/;

/** The path of the page's own canonical URL; null when the page declares none. */
function canonicalPath(page: Metadata): string | null {
  const canonical = page.alternates?.canonical;
  return typeof canonical === "string" ? (CANONICAL_PATH.exec(canonical)?.[1] ?? null) : null;
}

/**
 * BS_S2 (EBATT-895): a page's own metadata on a site whose `brandedHome` setting is on. Title
 * "{shortTitle} | {displayName}" (S-12); a declared canonical moves to the tenant origin plus the
 * page's path, or is dropped when the origin is unknown; the OG and Twitter cards are rebuilt, not
 * spread, so no eBatt image, URL or site name reaches the head (the brandMetadata rule). Any other
 * site, including every site with the setting off, gets `page` back by reference.
 */
export function brandPageMetadata(page: Metadata, brand: RequestTenantBrand, shortTitle: string): Metadata {
  if (!siteSettingsOf(brand).brandedHome) return page;
  const { displayName } = brand;
  const title = `${shortTitle} | ${displayName}`;
  const path = canonicalPath(page);
  const url = brand.origin && path !== null ? `${brand.origin}${path}` : undefined;
  const description = page.openGraph?.description ?? page.description ?? undefined;
  const branded: Metadata = {
    ...page,
    title,
    openGraph: { type: "website", locale: "en_US", url, title, description, siteName: displayName },
    twitter: { card: "summary", title, description },
  };
  if (page.alternates !== undefined) branded.alternates = url ? { canonical: url } : null;
  return branded;
}

export const getRequestTenantBrand = cache(async (): Promise<RequestTenantBrand> => {
  // Outside the try: during prerender headers() throws Next's dynamic-usage signal, which must propagate.
  const host = (await headers()).get("host");
  try {
    const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
    if (!env?.DB) return DEFAULT_TENANT_BRAND; // `next dev`: no bindings
    const tenant = await resolveTenantFromHost(host, { DB: env.DB, AI_CACHE: env.AI_CACHE });
    const fields = tenantBrandFields(tenant);
    const icon = tenant.iconUrl ?? null;
    const manifest = tenant.manifestUrl ?? null;
    return {
      tenantId: tenant.id, displayName: tenant.displayName, ...fields,
      iconUrl: icon !== null && isSafeLogoUrl(icon) ? icon : null,
      manifestUrl: manifest !== null && isSafeLogoUrl(manifest) ? manifest : null,
      settings: tenantSiteSettings(tenant), origin: tenantOrigin(tenant.domain),
    };
  } catch (error) {
    console.error(JSON.stringify({
      event: "tenant_brand_resolution_failed",
      error: error instanceof Error ? error.message : String(error),
    }));
    return DEFAULT_TENANT_BRAND;
  }
});
