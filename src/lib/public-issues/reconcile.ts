/**
 * The GitHub → D1 reconcile (EBATT-934, F05; DESIGN §4). Each public_issue_sources row is read,
 * every issue passes F04's term loader, redactor, classifier and upsert, and the source's
 * watermark advances only after the whole source succeeded. An unchanged public row is not
 * rewritten. No title or body is logged or returned.
 *
 * An incremental sync re-redacts and re-classifies only issues GitHub reports as updated since
 * `last_synced_at`. After any change to `redaction_terms`, to tenant, organisation or manufacturer
 * names, or to a source's `notice_live_at` or `backlog_released`, stored rows change only on a full
 * read: send `{"full": true}`, or set that source's `last_synced_at` to NULL so the next nightly
 * reads every issue.
 *
 * The watermark advance is conditional on the value read at the start of that source's sync
 * (`last_synced_at IS ?`), so a NULL written by a term or source edit during the sync survives and
 * the next sync is a full read instead of being overwritten by the older start-of-sync value.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { classifyIssue } from "./classify";
import { readGitHubIssues, type GitHubIssue } from "./github-read";
import { redact } from "./redact";
import { upsertPublicIssue, type PublicIssueWrite } from "./store";
import { loadRedactionTerms, type RedactionTermSet } from "./terms";
import type { PublicIssueSource, PublicIssueVisibility } from "./types";

export interface ReconcileOptions {
  /** GITHUB_ISSUES_READ_TOKEN; null or blank is the typed not-configured result. */
  token: string | null;
  /** GITHUB_API_BASE; absent means the reader's default. */
  apiBase?: string | null;
  /** true ignores every last_synced_at, for the first load. */
  full?: boolean;
  /** Injected by tests; production reads the clock. */
  now?: () => Date;
  /** Injected by tests; production uses the global fetch. */
  fetchImpl?: typeof fetch;
}

export interface ReconcileFailure {
  source: string;
  reason: string;
  status?: number;
}

export interface ReconcileResult {
  configured: boolean;
  full: boolean;
  sources: number;
  failed: number;
  processed: number;
  skipped: number;
  changed: number;
  counts: Record<PublicIssueVisibility, number>;
  failures: ReconcileFailure[];
}

const SOURCES_SQL =
  "SELECT source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at FROM public_issue_sources ORDER BY source";
const HASHES_SQL = "SELECT ref, content_hash FROM public_issues WHERE source = ?";
const TOUCH_SQL =
  "UPDATE public_issue_sources SET last_synced_at = ? WHERE source = ? AND last_synced_at IS ?";

function emptyCounts(): Record<PublicIssueVisibility, number> {
  return { shown: 0, held_security: 0, held_filter: 0, held_backlog: 0, hidden_spam: 0 };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type SourceResult =
  | { ok: true; counts: Record<PublicIssueVisibility, number>; processed: number; skipped: number; changed: number }
  | { ok: false; reason: string; status?: number };

async function writeIssue(
  db: D1Database,
  source: PublicIssueSource,
  issue: GitHubIssue,
  terms: RedactionTermSet,
  syncedAt: string,
  existing: Map<string, string>,
): Promise<{ visibility: PublicIssueVisibility; written: boolean }> {
  const title = redact({ text: issue.title, terms: terms.redact, sourcePrefix: source.prefix });
  const detail = issue.description === null ? null : redact({ text: issue.description, terms: terms.redact, sourcePrefix: source.prefix });
  const classification = classifyIssue({
    labels: issue.labels,
    state: issue.state,
    stateReason: issue.stateReason,
    openedAt: issue.openedAt,
    title: issue.title,
    body: issue.body,
    titleRedaction: title,
    source: { notice_live_at: source.notice_live_at, backlog_released: source.backlog_released },
    abuseTerms: terms.abuse,
  });
  const write: PublicIssueWrite = {
    ref: `${source.prefix}-${issue.number}`,
    source: source.source,
    issueNumber: issue.number,
    kind: classification.kind,
    origin: classification.origin,
    area: classification.area,
    titlePublic: title.text,
    detailPublic: classification.detailAllowed ? detail?.text ?? null : null,
    detailAllowed: classification.detailAllowed,
    state: classification.state,
    visibility: classification.visibility,
    openedAt: issue.openedAt,
    closedAt: issue.closedAt,
    syncedAt,
    contentHash: "",
  };
  write.contentHash = await sha256Hex(JSON.stringify([
    write.ref, write.kind, write.origin, write.area, write.titlePublic, write.detailPublic,
    write.state, write.visibility, write.openedAt, write.closedAt,
  ]));
  if (existing.get(write.ref) === write.contentHash) {
    return { visibility: classification.visibility, written: false };
  }
  await upsertPublicIssue(db, write);
  existing.set(write.ref, write.contentHash);
  return { visibility: classification.visibility, written: true };
}

async function syncSource(
  db: D1Database,
  source: PublicIssueSource,
  options: ReconcileOptions,
  startedAt: string,
  syncedAt: string,
): Promise<SourceResult> {
  const read = await readGitHubIssues(
    { owner: source.owner, repo: source.repo, since: options.full === true ? null : source.last_synced_at },
    { token: options.token, apiBase: options.apiBase, fetchImpl: options.fetchImpl },
  );
  if (!read.ok) return { ok: false, reason: read.reason, status: read.status };
  const terms = await loadRedactionTerms(db);
  const stored = await db.prepare(HASHES_SQL).bind(source.source).all();
  const rows = (stored.results ?? []) as { ref: string; content_hash: string }[];
  const existing = new Map<string, string>(rows.map((row): [string, string] => [row.ref, row.content_hash]));
  const counts = emptyCounts();
  let changed = 0;
  for (const issue of read.issues) {
    const { visibility, written } = await writeIssue(db, source, issue, terms, syncedAt, existing);
    counts[visibility] += 1;
    if (written) changed += 1;
  }
  await db.prepare(TOUCH_SQL).bind(startedAt, source.source, source.last_synced_at).run();
  return { ok: true, counts, processed: read.issues.length, skipped: read.skipped, changed };
}

export async function reconcilePublicIssues(db: D1Database, options: ReconcileOptions): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    configured: (options.token ?? "").trim() !== "",
    full: options.full === true,
    sources: 0,
    failed: 0,
    processed: 0,
    skipped: 0,
    changed: 0,
    counts: emptyCounts(),
    failures: [],
  };
  if (!result.configured) return result;

  const clock = options.now ?? (() => new Date());
  const syncedAt = clock().toISOString();
  const sourceRows = await db.prepare(SOURCES_SQL).all();
  const sources = (sourceRows.results ?? []) as PublicIssueSource[];
  result.sources = sources.length;
  for (const source of sources) {
    try {
      const synced = await syncSource(db, source, options, clock().toISOString(), syncedAt);
      if (!synced.ok) {
        result.failed += 1;
        const failure: ReconcileFailure = { source: source.source, reason: synced.reason };
        if (synced.status !== undefined) failure.status = synced.status;
        result.failures.push(failure);
        console.error(JSON.stringify({ event: "public_issues_sync_source_error", ...failure }));
        continue;
      }
      for (const visibility of Object.keys(synced.counts) as PublicIssueVisibility[]) {
        result.counts[visibility] += synced.counts[visibility];
      }
      result.processed += synced.processed;
      result.skipped += synced.skipped;
      result.changed += synced.changed;
    } catch (error: unknown) {
      result.failed += 1;
      result.failures.push({ source: source.source, reason: "exception" });
      console.error(JSON.stringify({
        event: "public_issues_sync_source_error",
        source: source.source,
        reason: "exception",
        message: error instanceof Error ? error.message : String(error),
      }));
      continue;
    }
  }
  return result;
}
