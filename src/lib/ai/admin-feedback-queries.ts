/**
 * Admin AI-feedback read model (EBATT-480 / program assistant-feedback-capture
 * P05, Sprint 1).
 *
 * Read-only. This module ships no route and no UI: the Sprint 3-4 routes
 * (`/api/v1/admin/ai-feedback`, `/aggregate`, `/export`) all sit on the queries
 * here, which is why the SQL shape lands before any caller does.
 *
 * Row types live HERE rather than in `generated/types.ts`, following
 * `AiMessageFeedbackRow` (`./feedback-store.ts`) and `AiMessageRow`
 * (`./chat-store.ts`) — no D1 table is represented in
 * `schema/definitions.json` and `generated/types.ts` has no generator (#646).
 *
 * No `server-only` import, matching `./feedback-store.ts` and `./chat-store.ts`:
 * this is a query module, not an IP-protected calculation engine.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { FeedbackQualifier } from "./feedback-schemas";
import { extractTextFromContent } from "./chat-store";

/** Parsed filters. Every field is already validated by the route; the query
 *  module trusts its caller and never re-parses user input. */
export interface AdminFeedbackFilters {
  /** Inclusive unix-second bounds on ai_message_feedback.created_at. */
  from?: number;
  to?: number;
  vote?: -1 | 1;
  qualifier?: FeedbackQualifier;
  /** Exact display-name match against the manufacturer snapshot, applied in JS
   *  (see `listAdminFeedback`'s slow path). */
  manufacturer?: string;
}

/** One admin-visible vote, joined to the answer it is about and the question
 *  that produced it. `answerText` / `questionText` are clipped according to the
 *  `limits` argument `listAdminFeedback` was called with — `LIST_TEXT_LIMITS`
 *  (the default) for the table, `FULL_TEXT_LIMITS` for the CSV export. */
export interface AdminFeedbackView {
  id: string;
  threadId: string;
  messageId: string;
  vote: -1 | 1;
  qualifier: FeedbackQualifier | null;
  comment: string | null;
  modelId: string | null;
  manufacturers: string[];
  createdAt: number;
  updatedAt: number;
  /** The assistant answer rendered by extractTextFromContent, clipped to
   *  `limits.answer` — 500 chars by default, unclipped for the export. */
  answerText: string;
  /** The preceding user turn, clipped to `limits.question` — 200 chars by
   *  default, unclipped for the export; null when turn N-1 is not a user row. */
  questionText: string | null;
}

export interface AdminFeedbackPage {
  rows: AdminFeedbackView[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

/** Bound on the aggregate scan, mirroring the 10 000 cap the battery CSV export
 *  already takes (`src/app/api/v1/batteries/export/route.ts`). Beyond this, the
 *  Sprint 2 aggregate sets `truncated` and the UI says so — a silently partial
 *  aggregate is worse than a labelled one. Also bounds the manufacturer slow
 *  path below. */
export const AGGREGATE_ROW_CAP = 10_000;

const ANSWER_TEXT_MAX = 500;
const QUESTION_TEXT_MAX = 200;

/** How far the rendered answer/question are clipped. The list route clips for a
 *  table cell; the CSV export does not, because a 500-char-clipped answer is not
 *  a usable few-shot example for eval curation (spec §4.3). One query, two
 *  policies — the alternative was a second SELECT that could drift from this
 *  one, which spec §5 Sprint 4 explicitly rules out. */
export interface AdminFeedbackTextLimits {
  answer: number;
  question: number;
}

/** Default: the table-cell policy of spec §4.1. */
export const LIST_TEXT_LIMITS: AdminFeedbackTextLimits = {
  answer: ANSWER_TEXT_MAX,
  question: QUESTION_TEXT_MAX,
};

/** The export policy: no clipping. `String.prototype.slice(0, Infinity)` returns
 *  the whole string, so `renderText` needs no branch. */
export const FULL_TEXT_LIMITS: AdminFeedbackTextLimits = {
  answer: Number.POSITIVE_INFINITY,
  question: Number.POSITIVE_INFINITY,
};

/** Shape of one row of the list query's SELECT list. snake_case throughout —
 *  it is the D1 projection, not the view. */
interface AdminFeedbackJoinedRow {
  id: string;
  thread_id: string;
  message_id: string;
  vote: -1 | 1;
  qualifier: FeedbackQualifier | null;
  comment: string | null;
  model_id: string | null;
  surfaced_manufacturers_json: string | null;
  created_at: number;
  updated_at: number;
  answer_content_json: string;
  question_content_json: string | null;
}

/**
 * Tolerant reader for `ai_message_feedback.surfaced_manufacturers_json`. Never
 * throws.
 *
 * The confirmed producer is `extractSurfacedManufacturers`
 * (`src/lib/ai/surfaced-manufacturers.ts:47`), which returns `string[]` — a flat
 * array of display names — and the P02 feedback route stringifies exactly that.
 * So the `[{ name }]` branch below is defensive only; no shipped writer emits
 * it. It stays because a read surface that 500s on an unexpected blob is the
 * precise failure this tolerance exists to prevent.
 */
export function parseSurfacedManufacturers(json: string | null): string[] {
  if (!json) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object") {
        const name = (entry as Record<string, unknown>).name;
        if (typeof name === "string") return name;
      }
      return "";
    })
    .filter((name) => name.length > 0);
}

/**
 * Build the shared WHERE body (without the `WHERE` keyword) and its binds.
 *
 * One builder so the COUNT query and the page query cannot drift into two
 * different meanings of `from` — and, from Sprint 2, so the list, aggregate and
 * export routes cannot drift into three. `?` placeholders only: no filter value
 * is ever interpolated into the SQL string.
 *
 * `filters.manufacturer` is deliberately absent — it has no SQL predicate and
 * is applied in JS by `listAdminFeedback`.
 */
export function buildFilterClause(
  tenantId: string,
  filters: AdminFeedbackFilters = {},
): { sql: string; binds: unknown[] } {
  let sql = "f.tenant_id = ?";
  const binds: unknown[] = [tenantId];
  if (filters.from !== undefined) {
    sql += " AND f.created_at >= ?";
    binds.push(filters.from);
  }
  if (filters.to !== undefined) {
    sql += " AND f.created_at <= ?";
    binds.push(filters.to);
  }
  if (filters.vote !== undefined) {
    sql += " AND f.vote = ?";
    binds.push(filters.vote);
  }
  if (filters.qualifier !== undefined) {
    sql += " AND f.qualifier = ?";
    binds.push(filters.qualifier);
  }
  return { sql, binds };
}

/**
 * The list SELECT. `prev` is the preceding turn, joined only when it is a user
 * row; when turn N-1 is a tool or system row the LEFT JOIN misses and
 * `questionText` is null rather than misleading.
 *
 * `ORDER BY f.created_at DESC, f.id DESC` — `created_at` is a whole-second
 * `unixepoch()`, so ties are ordinary. Without the `f.id` tiebreak two
 * same-second rows can swap between page 1 and page 2 and one is never shown.
 */
function listSql(whereSql: string, limitSql: string): string {
  return `SELECT f.id, f.thread_id, f.message_id, f.vote, f.qualifier, f.comment,
       f.model_id, f.surfaced_manufacturers_json, f.created_at, f.updated_at,
       m.content_json      AS answer_content_json,
       prev.content_json   AS question_content_json
  FROM ai_message_feedback f
  JOIN ai_messages m
    ON m.id = f.message_id
  LEFT JOIN ai_messages prev
    ON prev.thread_id = m.thread_id
   AND prev.turn_index = m.turn_index - 1
   AND prev.role = 'user'
 WHERE ${whereSql}
 ORDER BY f.created_at DESC, f.id DESC
 ${limitSql}`;
}

/** Render a stored `content_json` blob to clipped plain text. The JSON.parse is
 *  guarded exactly as `formatTranscriptForSummary` (`./chat-store.ts`) guards
 *  it: `content_json` is stored text, and a malformed blob must not 500 an
 *  admin list. */
function renderText(contentJson: string, max: number): string {
  let text: string;
  try {
    text = extractTextFromContent(JSON.parse(contentJson));
  } catch {
    text = contentJson;
  }
  return text.slice(0, max);
}

function toView(
  row: AdminFeedbackJoinedRow,
  limits: AdminFeedbackTextLimits,
): AdminFeedbackView {
  return {
    id: row.id,
    threadId: row.thread_id,
    messageId: row.message_id,
    vote: row.vote,
    qualifier: row.qualifier,
    comment: row.comment,
    modelId: row.model_id,
    manufacturers: parseSurfacedManufacturers(row.surfaced_manufacturers_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    answerText: renderText(row.answer_content_json, limits.answer),
    questionText:
      row.question_content_json === null
        ? null
        : renderText(row.question_content_json, limits.question),
  };
}

/**
 * One tenant-scoped, filtered, paginated page of admin-visible votes.
 *
 * Two paths, because `filters.manufacturer` has no SQL predicate:
 * - fast (no manufacturer): COUNT + `LIMIT ? OFFSET ?`, index-backed by
 *   `idx_ai_message_feedback_tenant_created`. The ordinary case.
 * - slow (manufacturer set): one capped scan of up to `AGGREGATE_ROW_CAP` rows,
 *   filtered and paged in memory, with `total` as the POST-filter count.
 *
 * `limits` selects the text-clipping policy applied by `toView`; it defaults to
 * `LIST_TEXT_LIMITS` so every pre-Sprint-4 caller keeps the exact behaviour it
 * was reviewed with. The CSV export passes `FULL_TEXT_LIMITS`.
 *
 * The slow path is an un-indexed JS-side scan by design — there is no `json_each`
 * precedent in this repo. It is a documented known cost, not a defect; the
 * escape hatch at roughly 50 k feedback rows is to normalise the snapshot into
 * its own table and filter in SQL.
 */
export async function listAdminFeedback(
  db: D1Database,
  tenantId: string,
  page: number,
  pageSize: number,
  filters: AdminFeedbackFilters = {},
  limits: AdminFeedbackTextLimits = LIST_TEXT_LIMITS,
): Promise<AdminFeedbackPage> {
  const { sql: whereSql, binds } = buildFilterClause(tenantId, filters);

  if (filters.manufacturer !== undefined) {
    const scan = await db
      .prepare(listSql(whereSql, "LIMIT ?"))
      .bind(...binds, AGGREGATE_ROW_CAP)
      .all<AdminFeedbackJoinedRow>();
    const wanted = filters.manufacturer;
    const matched = (scan.results ?? [])
      .map((scanned) => toView(scanned, limits))
      .filter((view) => view.manufacturers.includes(wanted));
    const start = (page - 1) * pageSize;
    return {
      rows: matched.slice(start, start + pageSize),
      pagination: {
        page,
        pageSize,
        total: matched.length,
        totalPages: Math.ceil(matched.length / pageSize),
      },
    };
  }

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS count FROM ai_message_feedback f WHERE ${whereSql}`)
    .bind(...binds)
    .first<{ count: number }>();
  const total = countRow?.count ?? 0;
  const offset = (page - 1) * pageSize;

  const result = await db
    .prepare(listSql(whereSql, "LIMIT ? OFFSET ?"))
    .bind(...binds, pageSize, offset)
    .all<AdminFeedbackJoinedRow>();

  return {
    rows: (result.results ?? []).map((joined) => toView(joined, limits)),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}

/** Sprint 2 — aggregate. One row of the grouped SELECT; snake_case D1 projection. */
interface GroupedFeedbackRow {
  week: string;
  qualifier: string;
  model_id: string;
  vote: -1 | 1;
  n: number;
}

/** Shape of one row of the capped scan that carries the manufacturer snapshot. */
interface ManufacturerScanRow {
  week: string;
  qualifier: string;
  model_id: string;
  vote: -1 | 1;
  surfaced_manufacturers_json: string | null;
}

export interface AdminFeedbackAggregate {
  /** Week-of-year bucket (SQLite `strftime('%Y-%W')`, Monday-based — NOT
   *  ISO-8601 week, which is `%G-%V`) × vote, oldest first. */
  byWeek: Array<{ week: string; up: number; down: number }>;
  byQualifier: Array<{ qualifier: FeedbackQualifier | "none"; up: number; down: number }>;
  byModel: Array<{ modelId: string | "unknown"; up: number; down: number }>;
  /** Empty when no row carries a manufacturer snapshot (spec §2.4) — an empty
   *  list, never a zero-filled one. */
  byManufacturer: Array<{ manufacturer: string; up: number; down: number }>;
  totals: { up: number; down: number; rows: number };
  /** `true` when a capped scan hit `AGGREGATE_ROW_CAP`. On the fast path only
   *  `byManufacturer` is affected — `byWeek`/`byQualifier`/`byModel`/`totals`
   *  come from an uncapped `GROUP BY`. On the manufacturer slow path every
   *  bucket derives from that one scan, so all of them are affected. */
  truncated: boolean;
}

/** The grouping columns, written once. Both statements below embed this
 *  identical text, so the fast and slow paths cannot label the same row with
 *  two different week buckets — one definition of "week", one place. */
const GROUP_COLS = `strftime('%Y-%W', f.created_at, 'unixepoch') AS week,
       COALESCE(f.qualifier, 'none')   AS qualifier,
       COALESCE(f.model_id, 'unknown') AS model_id,
       f.vote                          AS vote`;

/** Spec §4.1's grouped statement. `whereSql` carries `?` placeholders only. */
function groupedSql(whereSql: string): string {
  return `SELECT ${GROUP_COLS},
       COUNT(*)                        AS n
  FROM ai_message_feedback f
 WHERE ${whereSql}
 GROUP BY week, qualifier, model_id, vote`;
}

/** The capped scan. The `ORDER BY` is load-bearing: without it a bare `LIMIT`
 *  returns an arbitrary N and "the newest N rows" would be a false claim. */
function manufacturerScanSql(whereSql: string): string {
  return `SELECT ${GROUP_COLS},
       f.surfaced_manufacturers_json   AS surfaced_manufacturers_json
  FROM ai_message_feedback f
 WHERE ${whereSql}
 ORDER BY f.created_at DESC, f.id DESC
 LIMIT ?`;
}

interface Bucket {
  up: number;
  down: number;
}

/** One pivot input row, normalised across the grouped read (`n` = COUNT(*)) and
 *  the scan (`n` = 1 per physical row). */
interface PivotRow {
  week: string;
  qualifier: string;
  model_id: string;
  vote: -1 | 1;
  n: number;
  manufacturers: string[];
}

/** ACCUMULATES. A week yields many grouped rows — one per qualifier × model ×
 *  vote — so a bucket must sum across them, never be overwritten. */
function bump(map: Map<string, Bucket>, key: string, vote: -1 | 1, n: number): void {
  const bucket = map.get(key) ?? { up: 0, down: 0 };
  if (vote === 1) bucket.up += n;
  else bucket.down += n;
  map.set(key, bucket);
}

/** Descending by total, ascending by key as tiebreak. An unbroken tie is not
 *  reproducible across engines (`.claude/rules/quality-gates.md`). */
function byTotalDesc(a: [string, Bucket], b: [string, Bucket]): number {
  const delta = b[1].up + b[1].down - (a[1].up + a[1].down);
  return delta !== 0 ? delta : a[0].localeCompare(b[0]);
}

function toPivotRow(row: ManufacturerScanRow): PivotRow {
  return {
    week: row.week,
    qualifier: row.qualifier,
    model_id: row.model_id,
    vote: row.vote,
    n: 1,
    manufacturers: parseSurfacedManufacturers(row.surfaced_manufacturers_json),
  };
}

/** Pivot rows into the four buckets plus totals. `totals.rows` is a count of
 *  underlying feedback rows (`up + down`), not of grouped result rows. */
function pivot(rows: PivotRow[]): Omit<AdminFeedbackAggregate, "truncated"> {
  const weeks = new Map<string, Bucket>();
  const qualifiers = new Map<string, Bucket>();
  const models = new Map<string, Bucket>();
  const manufacturers = new Map<string, Bucket>();
  const totals = { up: 0, down: 0, rows: 0 };

  for (const row of rows) {
    bump(weeks, row.week, row.vote, row.n);
    bump(qualifiers, row.qualifier, row.vote, row.n);
    bump(models, row.model_id, row.vote, row.n);
    for (const name of row.manufacturers) bump(manufacturers, name, row.vote, row.n);
    if (row.vote === 1) totals.up += row.n;
    else totals.down += row.n;
  }
  totals.rows = totals.up + totals.down;

  return {
    // `YYYY-WW` is zero-padded and fixed-width, so lexical ascending is
    // oldest-first; week keys are unique, so no tiebreak is needed.
    byWeek: [...weeks.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([week, b]) => ({ week, up: b.up, down: b.down })),
    byQualifier: [...qualifiers.entries()]
      .sort(byTotalDesc)
      .map(([qualifier, b]) => ({
        qualifier: qualifier as FeedbackQualifier | "none",
        up: b.up,
        down: b.down,
      })),
    byModel: [...models.entries()]
      .sort(byTotalDesc)
      .map(([modelId, b]) => ({ modelId, up: b.up, down: b.down })),
    byManufacturer: [...manufacturers.entries()]
      .sort(byTotalDesc)
      .map(([manufacturer, b]) => ({ manufacturer, up: b.up, down: b.down })),
    totals,
  };
}

/**
 * Tenant-scoped, filtered aggregate over the same rows `listAdminFeedback`
 * pages through. Two paths, for the same reason the list has two:
 * `filters.manufacturer` has no SQL predicate (`buildFilterClause`).
 * - fast (no manufacturer): the `GROUP BY` supplies
 *   `byWeek`/`byQualifier`/`byModel`/`totals`, a capped scan `byManufacturer`.
 * - slow (manufacturer set): one capped scan supplies every bucket, filtered in
 *   JS. Running the grouped SQL here would count rows the table is not showing,
 *   breaking spec §3 step 6 — "the aggregate always describes exactly the rows
 *   the table is paging through".
 */
export async function aggregateAdminFeedback(
  db: D1Database,
  tenantId: string,
  filters: AdminFeedbackFilters = {},
): Promise<AdminFeedbackAggregate> {
  const { sql: whereSql, binds } = buildFilterClause(tenantId, filters);

  if (filters.manufacturer !== undefined) {
    const scan = await db
      .prepare(manufacturerScanSql(whereSql))
      .bind(...binds, AGGREGATE_ROW_CAP)
      .all<ManufacturerScanRow>();
    const scanned = scan.results ?? [];
    const wanted = filters.manufacturer;
    const matched = scanned
      .map(toPivotRow)
      .filter((row) => row.manufacturers.includes(wanted));
    return { ...pivot(matched), truncated: scanned.length >= AGGREGATE_ROW_CAP };
  }

  const grouped = await db
    .prepare(groupedSql(whereSql))
    .bind(...binds)
    .all<GroupedFeedbackRow>();
  const base = pivot(
    (grouped.results ?? []).map((row) => ({
      week: row.week,
      qualifier: row.qualifier,
      model_id: row.model_id,
      vote: row.vote,
      n: row.n,
      manufacturers: [],
    })),
  );

  const scan = await db
    .prepare(manufacturerScanSql(whereSql))
    .bind(...binds, AGGREGATE_ROW_CAP)
    .all<ManufacturerScanRow>();
  const scanned = scan.results ?? [];

  return {
    ...base,
    byManufacturer: pivot(scanned.map(toPivotRow)).byManufacturer,
    truncated: scanned.length >= AGGREGATE_ROW_CAP,
  };
}
