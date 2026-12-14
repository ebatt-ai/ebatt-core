/** The longest stored path; a path over this is rejected by `cleanPagePath`. */
export const MAX_PAGE_PATH_CHARS = 300;

/**
 * Strips `?` and `#`, rejects a non-path, a protocol-relative path, control chars and over-length.
 * Returns the cleaned path, or null when the input cannot be a page path.
 */
export function cleanPagePath(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const path = raw.split(/[?#]/)[0];
  if (path === "" || path[0] !== "/") return null;
  if (path.startsWith("//")) return null;
  // Reject C0/C1 control characters (the spec's "control characters / non-printable bytes").
  if (/[\u0000-\u001f\u007f-\u009f]/.test(path)) return null;
  if (path.length > MAX_PAGE_PATH_CHARS) return null;
  return path;
}

interface RouteRule {
  /** The fixed leading segments, e.g. ["projects"] or ["seller", "rfqs"]. */
  readonly prefix: readonly string[];
  /** The stored placeholder for the id segment. */
  readonly marker: string;
  /** A literal id that is a real static page and must not be replaced (`new`). */
  readonly staticIds?: readonly string[];
}

const ROUTE_RULES: readonly RouteRule[] = [
  { prefix: ["projects"], marker: "[id]", staticIds: ["new"] },
  { prefix: ["quotes"], marker: "[id]", staticIds: ["new"] },
  { prefix: ["design-packages"], marker: "[packageId]" },
  { prefix: ["expert-queue"], marker: "[id]" },
  { prefix: ["seller", "rfqs"], marker: "[rfqId]" },
  { prefix: ["manufacturer", "portal", "rfq"], marker: "[id]" },
];

/** Replaces the id segment of the six signed-in dynamic routes with its route pattern. */
export function patternPagePath(path: string): string {
  const parts = path.split("/").filter((s) => s !== "");
  for (const rule of ROUTE_RULES) {
    const n = rule.prefix.length;
    if (parts.length < n + 1) continue;
    if (!rule.prefix.every((seg, i) => parts[i] === seg)) continue;
    const id = parts[n];
    if (id === "" || (rule.staticIds ?? []).includes(id)) return path;
    const rest = parts.slice(n + 1);
    return "/" + [...rule.prefix, rule.marker, ...rest].join("/");
  }
  return path;
}
