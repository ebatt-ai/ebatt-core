/**
 * EBATT-969 (F08): publish an in-app submission at submit time.
 *
 * This is F04's pipeline called once more, not a second implementation: the redactor, the term
 * loader, the classifier, the render gate and the upsert are the shipped public-issues modules,
 * and the content hash uses the same field list as the nightly reconcile
 * (src/lib/public-issues/reconcile.ts:113-116). F05's nightly sync stays authoritative and
 * re-classifies from the full GitHub issue.
 *
 * The stored detail is the whole redacted description; the next sync trims it to F05's
 * `descriptionSection` rule (src/lib/public-issues/github-read.ts:69-76). That first rewrite is
 * accepted (A12b).
 *
 * Fail-open: a D1 failure is logged with no personal data and never fails the submission.
 */
import "server-only";
import type { D1Database } from "@/lib/cloudflare-types";
import type { PublicIssueSource } from "@/lib/public-issues/types";
import { classifyIssue, isPubliclyVisible, type Classification } from "@/lib/public-issues/classify";
import { redact, type Redaction } from "@/lib/public-issues/redact";
import { upsertPublicIssue, type PublicIssueWrite } from "@/lib/public-issues/store";
import { loadRedactionTerms } from "@/lib/public-issues/terms";
import { buildLabels, resolveFeedbackRepository } from "./github-client";
import type { FeedbackSubmission } from "./schemas";

/** What the route returns to the panel: the row's ref, and whether it is publicly listed. */
export interface Publication {
  publicRef: string | null;
  listed: boolean;
}

const FEEDBACK_SOURCE_SQL = `SELECT source, owner, repo, prefix, notice_live_at,
  backlog_released, last_synced_at FROM public_issue_sources WHERE owner = ? AND repo = ?`;

/** The source row for the repository the client wrote to; UNIQUE(owner, repo) makes it one. */
async function findFeedbackSource(db: D1Database): Promise<PublicIssueSource | null> {
  const { owner, repo } = resolveFeedbackRepository();
  return db.prepare(FEEDBACK_SOURCE_SQL).bind(owner, repo).first<PublicIssueSource>();
}

/** The same field list reconcile hashes (src/lib/public-issues/reconcile.ts:113-116). */
async function hashWrite(write: PublicIssueWrite): Promise<string> {
  const fields = [
    write.ref, write.kind, write.origin, write.area, write.titlePublic, write.detailPublic,
    write.state, write.visibility, write.openedAt, write.closedAt,
  ];
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(fields)),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The classifier input for a just-submitted report; the body carries the page URL too. */
function classifySubmission(
  data: FeedbackSubmission,
  source: PublicIssueSource,
  title: Redaction,
  openedAt: string,
  abuseTerms: readonly string[],
): Classification {
  return classifyIssue({
    labels: buildLabels(data),
    state: "open",
    stateReason: null,
    openedAt,
    title: data.title,
    body: `${data.description}\n${data.pageUrl}`,
    titleRedaction: title,
    source: {
      notice_live_at: source.notice_live_at,
      backlog_released: source.backlog_released,
    },
    abuseTerms,
  });
}

/** The store's write shape from the classification and the redacted text. */
function buildWrite(
  source: PublicIssueSource,
  issueNumber: number,
  openedAt: string,
  title: Redaction,
  detail: Redaction,
  classification: Classification,
): PublicIssueWrite {
  return {
    ref: `${source.prefix}-${issueNumber}`,
    source: source.source,
    issueNumber,
    kind: classification.kind,
    origin: classification.origin,
    area: classification.area,
    titlePublic: title.text,
    detailPublic: classification.detailAllowed ? detail.text : null,
    detailAllowed: classification.detailAllowed,
    state: classification.state,
    visibility: classification.visibility,
    openedAt,
    closedAt: null,
    syncedAt: openedAt,
    contentHash: "",
  };
}

/** Build and upsert the public row for a just-created in-app issue. Throws on D1 failure. */
async function publishInAppSubmission(
  db: D1Database,
  data: FeedbackSubmission,
  issueNumber: number,
  now: Date,
): Promise<Publication> {
  const source = await findFeedbackSource(db);
  if (source === null) return { publicRef: null, listed: false };
  const terms = await loadRedactionTerms(db);
  const title = redact({ text: data.title, terms: terms.redact, sourcePrefix: source.prefix });
  const detail = redact({
    text: data.description, terms: terms.redact, sourcePrefix: source.prefix,
  });
  const openedAt = now.toISOString();
  const classification = classifySubmission(data, source, title, openedAt, terms.abuse);
  const write = buildWrite(source, issueNumber, openedAt, title, detail, classification);
  write.contentHash = await hashWrite(write);
  await upsertPublicIssue(db, write);
  return {
    publicRef: write.ref,
    listed: isPubliclyVisible(classification.visibility, null),
  };
}

/** Fail-open: a D1 failure is logged without personal data and never fails the submission. */
export async function publishSubmission(
  db: D1Database | null,
  data: FeedbackSubmission,
  issue: { success: boolean; issueNumber?: number },
): Promise<Publication> {
  if (db === null || !issue.success || typeof issue.issueNumber !== "number") {
    return { publicRef: null, listed: false };
  }
  if (data.publicNoticeAccepted !== true) return { publicRef: null, listed: false };
  try {
    return await publishInAppSubmission(db, data, issue.issueNumber, new Date());
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "feedback_publish_error",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return { publicRef: null, listed: false };
  }
}
