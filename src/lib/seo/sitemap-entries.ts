/**
 * The sitemap's composition rules, free of the request (EBATT-998, amendment A2).
 *
 * `src/app/sitemap.ts` resolves the answering brand and hands the origin here. SA_5 (IndexNow) runs
 * from a cron with no request headers and calls `sitemapEntries(DEFAULT_ORIGIN, false)` directly,
 * so this module imports no `server-only`, no `next/headers`, no request API and no D1. It imports
 * only Next's metadata type, the generated adjudication index and the registry.
 */
import type { MetadataRoute } from "next";
import { ADR_BODIES, ADR_RECORDS } from "@/lib/marketing/generated-adr-content";
import { PUBLIC_ROUTES, routeUrl } from "./routes";

const ADR_PREFIX = "/methodology/adr/";
const ADR_CHANGE_FREQUENCY = "yearly" as const;
const ADR_PRIORITY = 0.4;

/** The seven published records, at their real publication dates. */
function adjudicationEntries(origin: string): MetadataRoute.Sitemap {
  return Object.keys(ADR_BODIES).map((slug): MetadataRoute.Sitemap[number] => {
    const date = ADR_RECORDS.find((entry) => entry.slug === slug)?.date ?? undefined;
    return {
      url: routeUrl(origin, `${ADR_PREFIX}${slug}`),
      ...(date === undefined ? {} : { lastModified: date }),
      changeFrequency: ADR_CHANGE_FREQUENCY,
      priority: ADR_PRIORITY,
    };
  });
}

/** The registry filter plus the adjudication records; the sitemap route and SA-5 both call this. */
export function sitemapEntries(origin: string, tenantHost: boolean): MetadataRoute.Sitemap {
  const routes = PUBLIC_ROUTES
    .filter((entry) => !tenantHost || entry.tenant)
    .map((entry): MetadataRoute.Sitemap[number] => ({
      url: routeUrl(origin, entry.path),
      ...(entry.lastChanged === undefined ? {} : { lastModified: entry.lastChanged }),
      changeFrequency: entry.changeFrequency,
      priority: entry.priority,
    }));
  return tenantHost ? routes : [...routes, ...adjudicationEntries(origin)];
}
