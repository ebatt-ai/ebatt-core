/**
 * eBatt's own company pages (PRD call C1): they describe eBatt, not the tenant, so on every
 * host their canonical is https://ebatt.ai/<path>. SA-2's route registry imports this list for
 * the same reason; do not duplicate it.
 */
export const COMPANY_PAGE_PREFIXES = [
  "/about",
  "/pricing",
  "/privacy",
  "/terms",
  "/trust",
  "/open-source",
  "/commercial-licence",
  "/vendors",
  "/features",
  "/acknowledgments",
  "/methodology",
  "/guides",
] as const;

/** True for a company page: the path itself or anything below it. */
export function isCompanyPage(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? "";
  return COMPANY_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
