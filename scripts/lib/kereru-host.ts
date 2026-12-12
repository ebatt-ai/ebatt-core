/**
 * The fictional tenant host every §8.A probe sends (EBATT-947; re-points EBATT-682's helper).
 * The values mirror scripts/fixtures/test-tenant.sql, applied after migrations in the preview.
 */
export const KERERU_HOST = "kereru.example";
export const KERERU_ORIGIN = `https://${KERERU_HOST}`;
/** The canonical URL a Kereru page's head names (the EBATT-615 shape). */
export const KERERU_CANONICAL = new RegExp(`^${KERERU_ORIGIN.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/?$`);
/** The Domain attribute a Kereru session Set-Cookie carries; "" = none (host-only). */
export const KERERU_COOKIE_DOMAIN: string = "";
