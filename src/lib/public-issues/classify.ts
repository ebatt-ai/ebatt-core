/**
 * The pure classifier (EBATT-921, F04; DESIGN §2 and §5). Labels, state, state reason, open date,
 * the redactor's title result and the source row become the stored kind, origin, area, state,
 * visibility and whether detail may be kept. Fail-closed: an unrecognised shape is held, never
 * published. No I/O, no clock.
 */
import { matchesTerm, type Redaction, type RedactionHitKind } from "./redact";
import type {
  PublicIssueKind,
  PublicIssueOrigin,
  PublicIssueOverride,
  PublicIssueState,
  PublicIssueVisibility,
} from "./types";

export interface ClassifierSource {
  /** Guard 3: an in-app row opened before this keeps detail_public NULL. */
  notice_live_at: string | null;
  /** 0 until the operator releases the backlog; open internal rows are then held. */
  backlog_released: number;
}

export interface ClassifyInput {
  /** Label names exactly as GitHub reports them: "type:bug", "status:verify", "security", ... */
  labels: readonly string[];
  state: "open" | "closed";
  /** GitHub's state_reason; null on an old closed issue. */
  stateReason: "completed" | "not_planned" | "reopened" | null;
  openedAt: string;
  /** Raw title (never stored) and the redactor's result for it. */
  title: string;
  body: string | null;
  titleRedaction: Redaction;
  source: ClassifierSource;
  /** loadRedactionTerms().abuse. */
  abuseTerms: readonly string[];
}

export interface Classification {
  kind: PublicIssueKind;
  origin: PublicIssueOrigin;
  area: string | null;
  state: PublicIssueState;
  visibility: PublicIssueVisibility;
  /** False makes the store write detail_public NULL (guard 3). */
  detailAllowed: boolean;
}

/** A contact detail in an in-app title holds the row (DESIGN §5, abuse risk; A3 adds phone/ipv6). */
const CONTACT_HITS: readonly RedactionHitKind[] = [
  "email",
  "url",
  "ipv4",
  "ipv6",
  "handle",
  "phone",
  "digits",
];

/** Fail-closed keyword list: a hold is cheap, a leaked security fault is not. */
const SECURITY_KEYWORDS: readonly RegExp[] = [
  /\bexpos(?:e|ed|es|ure)\b/i,
  /\bleak(?:s|ed|age)?\b/i,
  /\bbypass(?:es|ed)?\b/i,
  /\bunauthenticated\b/i,
  /\binjection\b/i,
  /\bcross[- ]tenant\b/i,
  /\bcsrf\b/i,
  /\bssrf\b/i,
  /\bxss\b/i,
  /\brce\b/i,
  /\bprivilege escalation\b/i,
  /\bany\b[^.\n]{0,40}\bkey\b/i,
  /\bpublic\s+by\s+url\b/i,
  /\b(?:credential|password|secret|api[- ]?key|token)s?\b/i,
  /\bunauthori[sz]ed\b/i,
  /\bidor\b/i,
  /\bvulnerab\w*/i,
  /\bexploit\w*/i,
];

/** A4: the widget footer marks a body in-app even when the label is absent. */
const IN_APP_FOOTER = "Submitted via in-app feedback widget";

function labelsOf(input: ClassifyInput): Set<string> {
  return new Set(input.labels.map((label) => label.trim().toLowerCase()));
}

function isInApp(input: ClassifyInput, labels: Set<string>): boolean {
  return labels.has("source:in-app") || (input.body ?? "").includes(IN_APP_FOOTER);
}

function kindOf(labels: Set<string>): PublicIssueKind {
  if (labels.has("type:bug") || labels.has("bug")) return "fault";
  if (["type:suggestion", "suggestion", "enhancement", "feature"].some((label) => labels.has(label))) {
    return "request";
  }
  return "task";
}

function areaOf(labels: readonly string[]): string | null {
  const areas = labels
    .map((label) => label.trim())
    .filter((label) => label.toLowerCase().startsWith("category:"));
  if (areas.length === 0) return null;
  const value = areas.sort()[0].slice("category:".length).trim();
  return value === "" ? null : value;
}

function stateOf(
  input: ClassifyInput,
  labels: Set<string>,
  origin: PublicIssueOrigin,
): PublicIssueState {
  if (labels.has("duplicate")) return "Duplicate";
  if (input.state === "closed" && input.stateReason === "completed") return "Done";
  if (
    input.state === "closed" ||
    ["status:wontfix", "wontfix", "invalid"].some((label) => labels.has(label))
  ) {
    return "Declined";
  }
  if (labels.has("status:needs-info") || labels.has("needs-reproduction")) return "Needs more detail";
  if (labels.has("status:approved") || labels.has("status:needs-spec")) return "Accepted";
  if (labels.has("status:in-progress")) return "In progress";
  if (labels.has("status:verify")) return "Fixed, being checked";
  return origin === "in-app" ? "Not yet reviewed" : "Logged";
}

/** Guard 1: a security issue shows only once closed as completed. */
function isSecurityHold(input: ClassifyInput, labels: Set<string>): boolean {
  if (input.state === "closed" && input.stateReason === "completed") return false;
  if (labels.has("security")) return true;
  const text = `${input.title}\n${input.body ?? ""}`;
  return SECURITY_KEYWORDS.some((pattern) => pattern.test(text));
}

/** Abuse terms and contact details hold an in-app title only. */
function isTitleHold(input: ClassifyInput): boolean {
  if (input.titleRedaction.hits.some((hit) => CONTACT_HITS.includes(hit))) return true;
  return input.abuseTerms.some((term) => matchesTerm(input.title, term));
}

/** Guard 3: in-app detail is kept only when the notice was live at open time. */
function detailAllowedFor(
  origin: PublicIssueOrigin,
  openedAt: string,
  noticeLiveAt: string | null,
): boolean {
  if (origin === "internal") return true;
  if (noticeLiveAt === null) return false;
  const opened = Date.parse(openedAt);
  const notice = Date.parse(noticeLiveAt);
  if (Number.isNaN(opened) || Number.isNaN(notice)) return false;
  return opened >= notice;
}

/** One classification. Order: spam, security, in-app title, internal backlog, shown. */
export function classifyIssue(input: ClassifyInput): Classification {
  const labels = labelsOf(input);
  const origin: PublicIssueOrigin = isInApp(input, labels) ? "in-app" : "internal";
  const state = stateOf(input, labels, origin);
  let visibility: PublicIssueVisibility = "shown";
  if (labels.has("status:spam")) {
    visibility = "hidden_spam";
  } else if (isSecurityHold(input, labels)) {
    visibility = "held_security";
  } else if (origin === "in-app" && isTitleHold(input)) {
    visibility = "held_filter";
  } else if (
    origin === "internal" &&
    input.state === "open" &&
    input.source.backlog_released === 0
  ) {
    visibility = "held_backlog";
  }
  return {
    kind: kindOf(labels),
    origin,
    area: areaOf(input.labels),
    state,
    visibility,
    detailAllowed: detailAllowedFor(origin, input.openedAt, input.source.notice_live_at),
  };
}

/**
 * The render gate (DESIGN §5, guard 1): only a shown row renders. An operator `show` lifts
 * held_filter and held_backlog; it never lifts held_security (a security fault is not shown while
 * open or closed as not planned) or hidden_spam. `hide` hides anything else.
 */
export function isPubliclyVisible(
  computed: PublicIssueVisibility,
  override: PublicIssueOverride | null,
): boolean {
  if (computed === "hidden_spam" || computed === "held_security") return false;
  if (override === "hide") return false;
  if (override === "show") return true;
  return computed === "shown";
}
