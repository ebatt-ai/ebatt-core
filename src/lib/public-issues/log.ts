/**
 * The public issue log's read model (EBATT-963, F07; PRD F07, DESIGN §2 and §5). One batch reads
 * the page of rows, the open and closed counts of every publicly visible row, and the source
 * watermark and notice date COPY §4's lines print. The visibility gate is the render gate of
 * `isPubliclyVisible` (src/lib/public-issues/classify.ts:192-200), expressed once in SQL: a
 * `show` override lifts held_filter and held_backlog but never held_security or hidden_spam;
 * a NULL override shows only `visibility = 'shown'`; a `hide` override shows nothing.
 *
 * `pre_notice` mirrors the classifier's guard 3 (detailAllowedFor, classify.ts:145-156): an
 * in-app row opened before its source's notice date, or while that date is NULL, keeps a NULL
 * detail for good and the page prints COPY §4's pre-notice line. Fail-closed: an unparseable
 * date counts as pre-notice. The page never calls GitHub and never reads unredacted text.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { PublicIssue } from "./types";

/** COPY §4: 50 to a page. One extra row is read to decide whether "Older" exists. */
export const LOG_PAGE_SIZE = 50;

/** COPY §4's status filters. The URL default is `open`. */
export const LOG_STATUS_FILTERS = ["open", "closed", "all"] as const;
export type LogStatusFilter = (typeof LOG_STATUS_FILTERS)[number];

/** COPY §4's type filters, plus the unfiltered value. */
export const LOG_KIND_FILTERS = ["all", "fault", "request", "task"] as const;
export type LogKindFilter = (typeof LOG_KIND_FILTERS)[number];

export interface LogQuery {
  status: LogStatusFilter;
  kind: LogKindFilter;
  /** 1-based. */
  page: number;
}

/** A public_issues row plus the guard-3 outcome the row itself does not store. */
export interface PublicLogRow extends PublicIssue {
  /** 1 when the row is an in-app report opened before the notice (or with no notice set). */
  pre_notice: number;
}

export interface PublicLogPage {
  rows: PublicLogRow[];
  /** Every publicly visible row, independent of the status and kind filters. */
  openCount: number;
  closedCount: number;
  lastSyncedAt: string | null;
  /** The earliest source notice date; the framing sentence states a date that is safe for all. */
  noticeLiveAt: string | null;
  hasOlder: boolean;
}

/** The render gate of classify.ts:192-200, aliased so the count queries can share it. */
const VISIBLE = `((pi.operator_override = 'show'
    AND pi.visibility NOT IN ('hidden_spam', 'held_security'))
  OR (pi.operator_override IS NULL AND pi.visibility = 'shown'))`;
const STATUS = `(? = 'all' OR (? = 'open' AND pi.closed_at IS NULL)
  OR (? = 'closed' AND pi.closed_at IS NOT NULL))`;
const KIND = `(? = 'all' OR pi.kind = ?)`;
const PRE_NOTICE = `(pi.origin = 'in-app' AND (ps.notice_live_at IS NULL
  OR julianday(pi.opened_at) IS NULL OR julianday(ps.notice_live_at) IS NULL
  OR julianday(pi.opened_at) < julianday(ps.notice_live_at)))`;

const ROWS_SQL = `SELECT pi.*, CASE WHEN ${PRE_NOTICE} THEN 1 ELSE 0 END AS pre_notice
  FROM public_issues pi JOIN public_issue_sources ps ON ps.source = pi.source
  WHERE ${VISIBLE} AND ${STATUS} AND ${KIND}
  ORDER BY pi.opened_at DESC, pi.ref ASC LIMIT ? OFFSET ?`;
const OPEN_COUNT_SQL = `SELECT COUNT(*) AS n FROM public_issues pi
  WHERE ${VISIBLE} AND pi.closed_at IS NULL`;
const CLOSED_COUNT_SQL = `SELECT COUNT(*) AS n FROM public_issues pi
  WHERE ${VISIBLE} AND pi.closed_at IS NOT NULL`;
const SOURCE_SQL = `SELECT MAX(last_synced_at) AS last_synced_at,
  MIN(notice_live_at) AS notice_live_at FROM public_issue_sources`;

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

/** Unknown values fall back to the default; the page never throws on a hand-typed query. */
export function parseLogQuery(params: Record<string, string | string[] | undefined>): LogQuery {
  const rawPage = first(params.page);
  return {
    status: LOG_STATUS_FILTERS.find((option) => option === first(params.status)) ?? "open",
    kind: LOG_KIND_FILTERS.find((option) => option === first(params.kind)) ?? "all",
    page: /^[1-9][0-9]{0,3}$/.test(rawPage) ? Number(rawPage) : 1,
  };
}

function countOf(result: { results?: unknown } | undefined): number {
  const list = (result?.results ?? []) as { n: number }[];
  return Number(list[0]?.n ?? 0);
}

export async function listPublicLog(db: D1Database, query: LogQuery): Promise<PublicLogPage> {
  const [rowsResult, openResult, closedResult, sourceResult] = await db.batch([
    db.prepare(ROWS_SQL).bind(
      query.status, query.status, query.status, query.kind, query.kind,
      LOG_PAGE_SIZE + 1, (query.page - 1) * LOG_PAGE_SIZE,
    ),
    db.prepare(OPEN_COUNT_SQL),
    db.prepare(CLOSED_COUNT_SQL),
    db.prepare(SOURCE_SQL),
  ]);
  const rows = (rowsResult.results ?? []) as PublicLogRow[];
  const source = ((sourceResult.results ?? []) as {
    last_synced_at: string | null; notice_live_at: string | null;
  }[])[0];
  return {
    rows: rows.slice(0, LOG_PAGE_SIZE),
    openCount: countOf(openResult),
    closedCount: countOf(closedResult),
    lastSyncedAt: source?.last_synced_at ?? null,
    noticeLiveAt: source?.notice_live_at ?? null,
    hasOlder: rows.length > LOG_PAGE_SIZE,
  };
}
