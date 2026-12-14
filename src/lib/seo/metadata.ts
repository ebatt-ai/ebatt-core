/**
 * One canonical per page (EBATT-995, PRD §SA-1).
 *
 * The root layout used to declare https://ebatt.ai for every page that declared none, and
 * `brandMetadata` declared the tenant origin for every path. Both declarations are removed, so a
 * page that forgets has no canonical rather than a wrong one. The request brand is React-cached,
 * so the helper adds no second tenant lookup.
 */
import "server-only";
import type { Metadata } from "next";
import { DEFAULT_TENANT_ID } from "@/lib/api/tenant";
import { getRequestTenantBrand, type RequestTenantBrand } from "@/lib/tenant/brand";
import { isCompanyPage } from "./company-pages";

/** eBatt's own origin: the default tenant's domain (migrations/0004, tenant.ts:266-278). */
export const DEFAULT_ORIGIN = "https://ebatt.ai";

export interface PageMetadataOptions {
  /**
   * The page's path, beginning "/" ("/" for the home page). Query and hash are dropped.
   * Required on an indexable page; omit it on a noindex page that declares no canonical.
   */
  path?: string;
  title?: Metadata["title"];
  description?: string;
  /** false on a page behind a sign-in, a redirect or a dev-only page. Default true. */
  index?: boolean;
  /** Only read when `index` is false; defaults to false. True on the two published noindex/follow records. */
  follow?: boolean;
}

/** The origin `path`'s canonical names: eBatt's own for a company page, else the answering tenant's. */
export function canonicalOrigin(brand: RequestTenantBrand, path: string): string | null {
  if (isCompanyPage(path)) return DEFAULT_ORIGIN;
  if (brand.tenantId === DEFAULT_TENANT_ID) return brand.origin ?? DEFAULT_ORIGIN;
  return brand.origin ?? null;
}

/**
 * The origin this request's sitemap and robots.txt name: eBatt's own on the default tenant (or
 * when no binding resolved one), the tenant's primary origin otherwise. Null on a tenant row whose
 * domain is not a bare hostname: that host gets no sitemap rather than eBatt URLs on a tenant host.
 */
export function requestSiteOrigin(brand: RequestTenantBrand): string | null {
  if (brand.tenantId === DEFAULT_TENANT_ID) return brand.origin ?? DEFAULT_ORIGIN;
  return brand.origin ?? null;
}

/** A page's canonical and, on a noindex page, its robots rule; title and description pass through. */
export async function pageMetadata(options: PageMetadataOptions): Promise<Metadata> {
  const metadata: Metadata = {};
  // A public page inherits the root's index/follow and googlebot rule, so its head does not
  // change; only a noindex page declares its own rule.
  if (options.index === false) {
    metadata.robots = { index: false, follow: options.follow ?? false };
  } else if (options.path === undefined) {
    throw new Error("pageMetadata: path is required for an indexable page");
  }
  if (options.title !== undefined) metadata.title = options.title;
  if (options.description !== undefined) metadata.description = options.description;
  if (options.path !== undefined) {
    const path = normalisePath(options.path);
    const origin = canonicalOrigin(await getRequestTenantBrand(), path);
    if (origin !== null) {
      // A1: the home page's canonical is the bare origin, exactly the string served today.
      metadata.alternates = { canonical: path === "/" ? origin : `${origin}${path}` };
    }
  }
  return metadata;
}

/** "/x?y#z" -> "/x"; "x" -> "/x"; "" -> "/". */
export function normalisePath(path: string): string {
  const pathname = path.split(/[?#]/)[0] ?? "";
  if (pathname === "") return "/";
  return pathname.startsWith("/") ? pathname : `/${pathname}`;
}
