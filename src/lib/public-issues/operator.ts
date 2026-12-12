/**
 * The operator controls' data access (EBATT-951, F06; DESIGN §5). Every query runs against the
 * three tables F04 shipped (migrations/0127_public-issues.sql). A sync never overwrites the
 * operator's two columns: setOperatorOverride and setDetailShown write exactly what the store's
 * ON CONFLICT list leaves alone (src/lib/public-issues/store.ts:39-52). A term or source edit
 * NULLs last_synced_at because reconcile re-redacts and re-classifies only issues GitHub reports
 * as updated (src/lib/public-issues/reconcile.ts:7-11): the next nightly or on-demand sync must be
 * a full read for the change to apply. No module here calls GitHub.
 *
 * A1 freezes a source's identity after insert: owner, repo and prefix are never rewritten through
 * this upsert and a conflicting repository or a case-insensitive prefix collision is a typed
 * refusal, because reconcile builds ref = prefix-number and the store upserts on ref.
 * A2 writes a term and the watermark reset in one batch, so a partial edit cannot leave stored rows
 * stale.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  PublicIssue,
  PublicIssueOverride,
  PublicIssueSource,
  PublicIssueVisibility,
  RedactionTerm,
  RedactionTermKind,
} from "./types";

export type PublicIssueListFilter = PublicIssueVisibility | "all";

export interface PublicIssueListQuery {
  /** Default "all". */
  visibility?: PublicIssueListFilter;
  /** Case-insensitive `ref` substring; the route restricts it to [A-Za-z0-9-]. */
  ref?: string;
  /** 1..200; default 100. */
  limit?: number;
}

export interface PublicIssueList {
  rows: PublicIssue[];
  total: number;
}

const COLUMNS = `ref, source, issue_number, kind, origin, area, title_public, detail_public,
  detail_shown, state, visibility, operator_override, opened_at, closed_at, synced_at, content_hash`;
const ORDER = `ORDER BY CASE visibility
  WHEN 'held_security' THEN 0 WHEN 'held_filter' THEN 1 WHEN 'held_backlog' THEN 2
  WHEN 'shown' THEN 3 ELSE 4 END, opened_at DESC, ref ASC`;
const LIST_SQL = `SELECT ${COLUMNS} FROM public_issues
  WHERE (? = 'all' OR visibility = ?) AND (? = '' OR ref LIKE ? ESCAPE '\\')
  ${ORDER} LIMIT ?`;
const COUNT_SQL = `SELECT COUNT(*) AS total FROM public_issues
  WHERE (? = 'all' OR visibility = ?) AND (? = '' OR ref LIKE ? ESCAPE '\\')`;

/** `%`, `_` and `\` are literal in an operator's ref search, never wildcards. */
function likePattern(ref: string): string {
  return `%${ref.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export async function listPublicIssues(
  db: D1Database,
  query: PublicIssueListQuery = {},
): Promise<PublicIssueList> {
  const visibility = query.visibility ?? "all";
  const ref = query.ref ?? "";
  const pattern = likePattern(ref);
  const [rows, count] = await db.batch([
    db.prepare(LIST_SQL).bind(visibility, visibility, ref, pattern, query.limit ?? 100),
    db.prepare(COUNT_SQL).bind(visibility, visibility, ref, pattern),
  ]);
  const total = ((count.results ?? []) as { total: number }[])[0]?.total ?? 0;
  return { rows: (rows.results ?? []) as PublicIssue[], total: Number(total) };
}

export async function getPublicIssue(db: D1Database, ref: string): Promise<PublicIssue | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM public_issues WHERE ref = ?`).bind(ref).first<PublicIssue>();
}

/** true when the ref exists. `null` clears the operator decision. */
export async function setOperatorOverride(
  db: D1Database,
  ref: string,
  override: PublicIssueOverride | null,
): Promise<boolean> {
  const result = await db.prepare("UPDATE public_issues SET operator_override = ? WHERE ref = ?")
    .bind(override, ref).run();
  return (result.meta?.changes ?? 0) > 0;
}

/** true when the ref exists. The F07 render rule reads this as 0/1. */
export async function setDetailShown(db: D1Database, ref: string, shown: boolean): Promise<boolean> {
  const result = await db.prepare("UPDATE public_issues SET detail_shown = ? WHERE ref = ?")
    .bind(shown ? 1 : 0, ref).run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function listTerms(db: D1Database): Promise<RedactionTerm[]> {
  const result = await db.prepare("SELECT term, kind FROM redaction_terms ORDER BY kind, term")
    .all<RedactionTerm>();
  return result.results ?? [];
}

/** Upsert by term (an existing term may change kind), then force a full read on the next sync. */
export async function saveTerm(db: D1Database, term: string, kind: RedactionTermKind): Promise<void> {
  await db.batch([
    db.prepare(`INSERT INTO redaction_terms (term, kind) VALUES (?, ?)
      ON CONFLICT(term) DO UPDATE SET kind = excluded.kind`).bind(term, kind),
    db.prepare("UPDATE public_issue_sources SET last_synced_at = NULL"),
  ]);
}

/** true when a row was deleted; a deletion (or absence) also forces a full read on the next sync. */
export async function removeTerm(db: D1Database, term: string): Promise<boolean> {
  const [deleted] = await db.batch([
    db.prepare("DELETE FROM redaction_terms WHERE term = ?").bind(term),
    db.prepare("UPDATE public_issue_sources SET last_synced_at = NULL"),
  ]);
  return (deleted.meta?.changes ?? 0) > 0;
}

/** NULL the watermark(s): the next sync is a full read, so re-redaction and re-classification apply. */
export async function resetSyncWatermarks(db: D1Database, source?: string): Promise<void> {
  if (source === undefined) {
    await db.prepare("UPDATE public_issue_sources SET last_synced_at = NULL").run();
    return;
  }
  await db.prepare("UPDATE public_issue_sources SET last_synced_at = NULL WHERE source = ?")
    .bind(source).run();
}

export async function listSources(db: D1Database): Promise<PublicIssueSource[]> {
  const result = await db.prepare(`SELECT source, owner, repo, prefix, notice_live_at,
    backlog_released, last_synced_at FROM public_issue_sources ORDER BY source`)
    .all<PublicIssueSource>();
  return result.results ?? [];
}

export interface PublicIssueSourceInput {
  source: string;
  owner: string;
  repo: string;
  prefix: string;
  noticeLiveAt: string | null;
}

export type SourceSchemaField = "owner" | "repo" | "prefix";

/** A1: a typed refusal, never a thrown 500. The sources route maps every failure to 409. */
export type SaveSourceResult =
  | { ok: true }
  | { ok: false; reason: "repository_conflict"; conflictSource: string }
  | { ok: false; reason: "prefix_conflict"; conflictSource: string }
  | { ok: false; reason: "identity_frozen"; fields: SourceSchemaField[] };

/**
 * Upsert one source by its key. `backlog_released` is never reset here. A1: an existing source's
 * owner/repo/prefix are frozen, a second source claiming the same repository is a typed conflict,
 * and a prefix that collides case-insensitively is refused before the write; the ON CONFLICT list
 * never names an identity column. Every save NULLs the watermark: a changed notice date must
 * reclassify detail.
 */
export async function saveSource(
  db: D1Database,
  input: PublicIssueSourceInput,
): Promise<SaveSourceResult> {
  const owner = input.owner.trim();
  const repo = input.repo.trim();
  const prefix = input.prefix.trim();
  const existing = await db.prepare(
    "SELECT source, owner, repo, prefix FROM public_issue_sources WHERE source = ?",
  ).bind(input.source).first<{ source: string; owner: string; repo: string; prefix: string }>();
  if (existing !== null) {
    const fields: SourceSchemaField[] = [];
    if (owner !== existing.owner) fields.push("owner");
    if (repo !== existing.repo) fields.push("repo");
    if (prefix !== existing.prefix) fields.push("prefix");
    if (fields.length > 0) return { ok: false, reason: "identity_frozen", fields };
  } else {
    const repository = await db.prepare(
      "SELECT source FROM public_issue_sources WHERE owner = ? AND repo = ?",
    ).bind(owner, repo).first<{ source: string }>();
    if (repository !== null) {
      return { ok: false, reason: "repository_conflict", conflictSource: repository.source };
    }
    const collision = await db.prepare(
      "SELECT source FROM public_issue_sources WHERE lower(prefix) = lower(?)",
    ).bind(prefix).first<{ source: string }>();
    if (collision !== null) {
      return { ok: false, reason: "prefix_conflict", conflictSource: collision.source };
    }
  }
  await db.prepare(`INSERT INTO public_issue_sources
      (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
    VALUES (?, ?, ?, ?, ?, 0, NULL)
    ON CONFLICT(source) DO UPDATE SET
      notice_live_at = excluded.notice_live_at,
      last_synced_at = NULL`)
    .bind(input.source, owner, repo, prefix, input.noticeLiveAt)
    .run();
  return { ok: true };
}

/** One release per source. Sets the flag and NULLs the watermark; true when the source exists. */
export async function releaseBacklog(db: D1Database, source: string): Promise<boolean> {
  const result = await db.prepare(
    "UPDATE public_issue_sources SET backlog_released = 1, last_synced_at = NULL WHERE source = ?",
  ).bind(source).run();
  return (result.meta?.changes ?? 0) > 0;
}

/** F08's operator-email hide link. */
export function hideLinkPath(ref: string): string {
  return `/api/v1/admin/public-issues/${encodeURIComponent(ref)}/hide`;
}
