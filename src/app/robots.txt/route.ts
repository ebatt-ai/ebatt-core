/**
 * GET /robots.txt (EBATT-998, PRD §SA-2, OD-59).
 *
 * A dotted-segment route handler, not a MetadataRoute: the response must carry the Content-Signal
 * header, which `src/app/robots.ts` cannot set. Host-aware: the Sitemap line names the asking
 * host's origin (the tenant's primary origin on an alias host), never eBatt's on a tenant host.
 * Replaces public/robots.txt, which is deleted in the same sprint (the two conflict at build).
 */
import { requestSiteOrigin } from "@/lib/seo/metadata";
import { ROBOTS_DISALLOW_PREFIXES } from "@/lib/seo/routes";
import { getRequestTenantBrand } from "@/lib/tenant/brand";

export const dynamic = "force-dynamic";

/** OD-59: answer engines may fetch; training crawlers may not. */
const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=no";

export async function GET(): Promise<Response> {
  const origin = requestSiteOrigin(await getRequestTenantBrand());
  const lines = [
    "User-agent: *",
    `Content-Signal: ${CONTENT_SIGNAL}`,
    "Allow: /",
    ...ROBOTS_DISALLOW_PREFIXES.map((prefix) => `Disallow: ${prefix}`),
  ];
  if (origin !== null) lines.push("", `Sitemap: ${origin}/sitemap.xml`);
  return new Response(`${lines.join("\n")}\n`, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-signal": CONTENT_SIGNAL,
      "cache-control": "public, max-age=3600",
    },
  });
}
