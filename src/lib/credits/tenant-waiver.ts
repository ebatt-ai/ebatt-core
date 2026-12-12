/**
 * Credit waiver on a branded site (EBATT-897, programme branded-site-2026-12, item BS_S4).
 *
 * The one server-side reader of `SiteSettings.creditsWaived`. Interim until MT-P9-S1 licence
 * rows exist (ADR-053 rule 3): then derive the waiver from the licence row and retire this file.
 * Every caller fails closed: no tenant, or a tenant lookup that throws, charges as today.
 */
import { resolveTenant, tenantSiteSettings, type TenantConfig } from "@/lib/api/tenant";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

/** True only when the site's settings waive credits; `ebatt` and unbranded tenants never do. */
export function creditsWaivedFor(
  tenant: Pick<TenantConfig, "id" | "siteSettings"> | null | undefined,
): boolean {
  return tenant ? tenantSiteSettings(tenant).creditsWaived : false;
}

/**
 * For routes that authenticate with `getCurrentUser` and so hold no `TenantConfig`. Resolves the
 * Host's tenant (KV, then D1); a lookup error logs one PII-free line and returns false.
 */
export async function creditsWaivedForRequest(
  request: Request,
  env: { DB: D1Database; AI_CACHE?: KVNamespace },
): Promise<boolean> {
  try {
    return creditsWaivedFor(await resolveTenant(request, env));
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "credit_waiver_tenant_resolve_failed",
        code: error instanceof Error ? error.name : typeof error,
      }),
    );
    return false;
  }
}
