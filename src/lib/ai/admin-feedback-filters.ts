/**
 * URL → `AdminFeedbackFilters` translation for the admin AI-feedback routes
 * (EBATT-480 / program assistant-feedback-capture P05, Sprint 3).
 *
 * Lives here rather than being exported from `route.ts` (spec §5 Sprint 3's
 * wording): across all 180 `route.ts` files under `src/app/api` the only exports
 * that exist are `dynamic` and the HTTP methods, `tsconfig.json` includes the
 * generated `.next/types/**` route-shape validation, and having
 * `aggregate/route.ts` import from its parent route is coupling with no upside.
 * Recorded as a deliberate deviation in the Sprint 3 plan §2.
 *
 * `admin-feedback-queries.ts` documents that it "trusts its caller and never
 * re-parses user input" — this module is that caller's parser, and the only
 * place an untrusted query string becomes a typed filter.
 */
import { FEEDBACK_QUALIFIERS, type FeedbackQualifier } from "./feedback-schemas";
import type { AdminFeedbackFilters } from "./admin-feedback-queries";

/** Paging bounds (spec §7 / PRD FR-5): default 20, max 100. */
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MIN_PAGE_SIZE = 1;
const MIN_PAGE = 1;

/** Reads one search param as an integer, or `undefined` when absent/malformed. */
function intParam(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return undefined;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Parses the filter query string. Pure, never throws.
 *
 * **Lenient on unknown values, strict on malformed ones.** An unrecognised vote
 * or qualifier is DROPPED rather than 400'd: these routes are driven by a
 * `<select>` whose options come from `FEEDBACK_QUALIFIERS`, so an
 * out-of-vocabulary value is a stale bookmark, not an attack — and a 400 there
 * hands the admin a broken tab instead of an unfiltered one.
 *
 * The tenant is deliberately NOT read from the URL: it always comes from the
 * session (`auth.context.tenantId`) at the route.
 */
export function parseAdminFeedbackFilters(url: URL): AdminFeedbackFilters {
  const rawVote = intParam(url, "vote");
  const vote = rawVote === 1 || rawVote === -1 ? rawVote : undefined;

  const rawQualifier = url.searchParams.get("qualifier");
  const qualifier =
    rawQualifier !== null &&
    (FEEDBACK_QUALIFIERS as readonly string[]).includes(rawQualifier)
      ? (rawQualifier as FeedbackQualifier)
      : undefined;

  // Empty string → undefined: a blank manufacturer must not push the query onto
  // its capped in-JS slow path for nothing.
  const rawManufacturer = url.searchParams.get("manufacturer")?.trim();
  const manufacturer =
    rawManufacturer !== undefined && rawManufacturer !== "" ? rawManufacturer : undefined;

  return {
    from: intParam(url, "from"),
    to: intParam(url, "to"),
    vote,
    qualifier,
    manufacturer,
  };
}

/** Clamped paging: `page >= 1`, `1 <= pageSize <= 100` (default 20). Never throws. */
export function parseAdminFeedbackPaging(url: URL): { page: number; pageSize: number } {
  const rawPage = intParam(url, "page");
  const rawPageSize = intParam(url, "pageSize");
  return {
    page: rawPage === undefined ? MIN_PAGE : Math.max(MIN_PAGE, rawPage),
    pageSize:
      rawPageSize === undefined
        ? DEFAULT_PAGE_SIZE
        : Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, rawPageSize)),
  };
}
