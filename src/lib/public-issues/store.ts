/**
 * The public_issues upsert (EBATT-921, F04). A sync may change every computed column, but never
 * the operator's decisions: `operator_override` and `detail_shown` keep their stored values on
 * conflict. The caller supplies the redacted strings and the classifier's visibility.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { RedactedText } from "./redact";
import {
  PUBLIC_ISSUE_DETAIL_MAX,
  type PublicIssueKind,
  type PublicIssueOrigin,
  type PublicIssueState,
  type PublicIssueVisibility,
} from "./types";

export interface PublicIssueWrite {
  ref: string;
  source: string;
  issueNumber: number;
  kind: PublicIssueKind;
  origin: PublicIssueOrigin;
  area: string | null;
  titlePublic: RedactedText;
  detailPublic: RedactedText | null;
  /** Classification.detailAllowed: false forces detail_public NULL (guard 3). */
  detailAllowed: boolean;
  state: PublicIssueState;
  visibility: PublicIssueVisibility;
  openedAt: string;
  closedAt: string | null;
  syncedAt: string;
  contentHash: string;
}

const UPSERT_SQL = `INSERT INTO public_issues
  (ref, source, issue_number, kind, origin, area, title_public, detail_public, detail_shown,
   state, visibility, operator_override, opened_at, closed_at, synced_at, content_hash)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?)
ON CONFLICT(ref) DO UPDATE SET
  source = excluded.source,
  issue_number = excluded.issue_number,
  kind = excluded.kind,
  origin = excluded.origin,
  area = excluded.area,
  title_public = excluded.title_public,
  detail_public = excluded.detail_public,
  state = excluded.state,
  visibility = excluded.visibility,
  opened_at = excluded.opened_at,
  closed_at = excluded.closed_at,
  synced_at = excluded.synced_at,
  content_hash = excluded.content_hash`;

/** One upsert. `operator_override` and `detail_shown` are absent from DO UPDATE on purpose. */
export async function upsertPublicIssue(db: D1Database, issue: PublicIssueWrite): Promise<void> {
  const detail =
    issue.detailAllowed && issue.detailPublic !== null
      ? issue.detailPublic.slice(0, PUBLIC_ISSUE_DETAIL_MAX)
      : null;
  await db
    .prepare(UPSERT_SQL)
    .bind(
      issue.ref,
      issue.source,
      issue.issueNumber,
      issue.kind,
      issue.origin,
      issue.area,
      issue.titlePublic,
      detail,
      issue.state,
      issue.visibility,
      issue.openedAt,
      issue.closedAt,
      issue.syncedAt,
      issue.contentHash,
    )
    .run();
}
