/**
 * EBATT-255 Sprint 2 — legacy 2D-route redirect query builder.
 *
 * Single home for the param-preservation + deep-link-mapping rules used by the
 * flag-gated /room-layout and /h2-zones redirects to /design-studio. Extracted
 * (rather than inline-duplicated per page) so it is a pure, directly unit-
 * testable function with no Next.js internals. Mirrors the Sprint-1
 * `toQueryString` rules in room-layout-3d/page.tsx: drop undefined, take the
 * first of array values — then layer the deep-link `view`/`panel` mapping on top.
 */

/** Next.js App Router searchParams shape. */
export type SearchParamsRecord = Record<string, string | string[] | undefined>;

/**
 * Build the `/design-studio` query string from incoming legacy params.
 *
 * - Preserves incoming params verbatim (drops `undefined`, takes the first of
 *   array values), matching the Sprint-1 `toQueryString` contract.
 * - Then sets the deep-link mapping params when provided: `view` (e.g. "plan"
 *   for /room-layout) and `panel` (e.g. "safety" for /h2-zones). These override
 *   any same-named incoming param so the mapped landing state is deterministic.
 *
 * @returns a query string with a leading "?" (e.g. "?projectId=p1&view=plan"),
 *          or "" when there are no params at all.
 */
export function buildRedirectQuery(
  sp: SearchParamsRecord,
  view?: string,
  panel?: string,
): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") params.set(k, v);
    else if (Array.isArray(v) && v[0] != null) params.set(k, v[0]);
  }
  if (view !== undefined) params.set("view", view);
  if (panel !== undefined) params.set("panel", panel);
  const s = params.toString();
  return s ? `?${s}` : "";
}
