/**
 * The legal pages' publication data (programme legal-pages-2026-12, EBATT-865).
 *
 * LEGAL_LAST_UPDATED is a fixed string, not `new Date()`: the approved copy must not
 * change on every render, and the pinning test must be deterministic. The value is the
 * date the programme was approved and the copy finalised (2026-12-03). If the sprint
 * lands on a later calendar date the shepherd updates this constant and its test in the
 * landing change.
 *
 * TERMS_VERSION is the single version string OD-L2 names. P01 exposes it on /terms;
 * P02 reads it in the sign-up schema and stores it on the user row.
 */
export const TERMS_VERSION = "terms@1" as const;
export const LEGAL_LAST_UPDATED = "3 December 2026" as const;
/**
 * EBATT-886: the Privacy Policy's own update date; /terms keeps LEGAL_LAST_UPDATED.
 * EBATT-968: the Privacy Policy gains the Testimonials paragraph on this date.
 * EBATT-969: the Privacy Policy names the public issue log and the consent tick on this date.
 */
export const PRIVACY_LAST_UPDATED = "12 December 2026" as const;
/**
 * EBATT-969 (A1): the UTC date the publication tick first went live. The owner sets the feedback
 * source's `notice_live_at` to that instant rounded up to the whole minute
 * (2026-12-12T03:21:00Z at planning time); /privacy prints this date.
 */
export const PUBLIC_ISSUES_NOTICE_DATE = "12 December 2026" as const;
