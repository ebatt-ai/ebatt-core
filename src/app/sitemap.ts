/**
 * /sitemap.xml, composed from the public-route registry (EBATT-998, PRD §SA-2).
 *
 * Host-aware: the default tenant lists every registry route and the seven rendered adjudication
 * records at https://ebatt.ai; a tenant host lists only its own routes at its primary origin and
 * no eBatt URL (OD-61). `lastModified` is emitted only where a real date exists — the records'
 * publication dates — so two requests return the same body.
 *
 * SA-6 adds the public battery ids from D1 beside the ADR block.
 */
import type { MetadataRoute } from "next";
import { DEFAULT_TENANT_ID } from "@/lib/api/tenant";
import { requestSiteOrigin } from "@/lib/seo/metadata";
import { sitemapEntries } from "@/lib/seo/sitemap-entries";
import { getRequestTenantBrand } from "@/lib/tenant/brand";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const brand = await getRequestTenantBrand();
  const origin = requestSiteOrigin(brand);
  if (origin === null) return [];
  return sitemapEntries(origin, brand.tenantId !== DEFAULT_TENANT_ID);
}
