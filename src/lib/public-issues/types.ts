/**
 * Public issue log vocabularies and D1 row shapes (EBATT-921, programme features-page-2026-12,
 * item F04). Guard 2 (OD-54): public_issues never holds unredacted text; no row carries a
 * reporter's email, user id, page address or issue URL. The public-issues migration stores these
 * vocabularies with no CHECK (the 0081 house rule). DESIGN §2 pins the state names and §3 the
 * columns.
 */

/** public_issues.kind (DESIGN §3). */
export const PUBLIC_ISSUE_KINDS = ["fault", "request", "task"] as const;
export type PublicIssueKind = (typeof PUBLIC_ISSUE_KINDS)[number];

/** public_issues.origin: the `source:in-app` label makes a row in-app; anything else is internal. */
export const PUBLIC_ISSUE_ORIGINS = ["in-app", "internal"] as const;
export type PublicIssueOrigin = (typeof PUBLIC_ISSUE_ORIGINS)[number];

/** The one public state each row shows (DESIGN §2, in legend order). */
export const PUBLIC_ISSUE_STATES = [
  "Not yet reviewed", "Logged", "Needs more detail", "Accepted", "In progress",
  "Fixed, being checked", "Done", "Declined", "Duplicate",
] as const;
export type PublicIssueState = (typeof PUBLIC_ISSUE_STATES)[number];

/** public_issues.visibility (DESIGN §3). Only `shown` renders. */
export const PUBLIC_ISSUE_VISIBILITIES = [
  "shown", "held_security", "held_filter", "held_backlog", "hidden_spam",
] as const;
export type PublicIssueVisibility = (typeof PUBLIC_ISSUE_VISIBILITIES)[number];

/** public_issues.operator_override; NULL means no operator decision. */
export const PUBLIC_ISSUE_OVERRIDES = ["show", "hide"] as const;
export type PublicIssueOverride = (typeof PUBLIC_ISSUE_OVERRIDES)[number];

/** redaction_terms.kind. `name` is redacted; `abuse` is redacted and holds an in-app title. */
export const REDACTION_TERM_KINDS = ["name", "abuse"] as const;
export type RedactionTermKind = (typeof REDACTION_TERM_KINDS)[number];

/** DESIGN §3: detail_public is at most 400 characters. */
export const PUBLIC_ISSUE_DETAIL_MAX = 400;

/** One public_issues row, snake_case exactly as the public-issues migration stores it. */
export interface PublicIssue {
  ref: string;
  source: string;
  issue_number: number;
  kind: PublicIssueKind;
  origin: PublicIssueOrigin;
  area: string | null;
  title_public: string;
  detail_public: string | null;
  detail_shown: number;
  state: PublicIssueState;
  visibility: PublicIssueVisibility;
  operator_override: PublicIssueOverride | null;
  opened_at: string;
  closed_at: string | null;
  synced_at: string;
  content_hash: string;
}

/** One public_issue_sources row, snake_case exactly as the public-issues migration stores it. */
export interface PublicIssueSource {
  source: string;
  owner: string;
  repo: string;
  prefix: string;
  notice_live_at: string | null;
  backlog_released: number;
  last_synced_at: string | null;
}

/** One redaction_terms row. */
export interface RedactionTerm {
  term: string;
  kind: RedactionTermKind;
}
