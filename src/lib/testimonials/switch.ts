/**
 * EBATT-966 (testimonials-2026-12, TM_S2) — the owner-managed testimonial switch and the
 * home-tenant gate. True only for the exact string "true"; no committed default. The tenant is
 * resolved from the Host before authenticateRequest, because a session is found only on the host
 * that minted it (PRD C15; src/lib/api/auth-middleware.ts:98, :160).
 */
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { DEFAULT_TENANT_ID, resolveTenantFromHost } from "@/lib/api/tenant";

/** The owner-managed Worker secret; absent means off (PRD "Owner prerequisites and switch-on"). */
export const TESTIMONIALS_ENABLED_ENV = "TESTIMONIALS_ENABLED";

/** The D1/KV bindings both the switch and the tenant lookup need. */
export interface TestimonialEnv {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

/** Read at request time. True only for the exact string "true"; no default is committed. */
export function isTestimonialsEnabled(): boolean {
  return process.env[TESTIMONIALS_ENABLED_ENV] === "true";
}

/** The request's Host resolves to ebatt.ai's home tenant; any other tenant is off (PRD C10, C15). */
export async function isTestimonialsHomeTenant(
  request: Request,
  env: TestimonialEnv,
): Promise<boolean> {
  const tenant = await resolveTenantFromHost(request.headers.get("Host"), env);
  return tenant.id === DEFAULT_TENANT_ID;
}
