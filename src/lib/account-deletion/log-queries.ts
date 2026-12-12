// EBATT-889 AD_S1 — the deletion-log queries. `account_deletions` has no foreign key,
// so an insert fails only on a real SQL error, never on a parent row.
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  AccountDeletionRow,
  DeletionCountsPayload,
  DeletionLogView,
  DeletionStatus,
  RefusalCode,
  SubjectKind,
} from "./types";

export interface InsertDeletionInput {
  id: string;
  subjectKind: SubjectKind;
  subjectId: string;
  operatorUserId: string;
  status: DeletionStatus;
  /** The refusal codes, stored as a JSON array (a 'refused' row always carries them); null stores SQL NULL. */
  refusalCodes: RefusalCode[] | null;
  tokenHash: string | null;
  tokenExpiresAt: string | null;
  previewDigest: string | null;
  counts: DeletionCountsPayload;
  previewedAt: string; // ISO-8601
}

/** Default `listDeletions` page size; the route calls it with no argument. */
export const DEFAULT_LIST_LIMIT = 100;

const INSERT_SQL = `INSERT INTO account_deletions
  (id, subject_kind, subject_id, operator_user_id, status, refusal_codes,
   token_hash, token_expires_at, preview_digest, counts_json, previewed_at)
 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`;

/** Writes one preview or refusal row. Values are bound, never interpolated. */
export async function insertDeletion(db: D1Database, input: InsertDeletionInput): Promise<void> {
  await db
    .prepare(INSERT_SQL)
    .bind(
      input.id,
      input.subjectKind,
      input.subjectId,
      input.operatorUserId,
      input.status,
      input.refusalCodes ? JSON.stringify(input.refusalCodes) : null,
      input.tokenHash,
      input.tokenExpiresAt,
      input.previewDigest,
      JSON.stringify(input.counts),
      input.previewedAt,
    )
    .run();
}

/** The full stored row (token columns included) for the preview/execute flow; null when absent. */
export async function getDeletion(
  db: D1Database,
  id: string,
): Promise<AccountDeletionRow | null> {
  return (
    (await db.prepare("SELECT * FROM account_deletions WHERE id = ?1").bind(id).first<
      AccountDeletionRow
    >()) ?? null
  );
}

/** Newest previews first; `limit` is bound, so it can never reach the SQL text. */
export async function listDeletions(
  db: D1Database,
  limit: number = DEFAULT_LIST_LIMIT,
): Promise<DeletionLogView[]> {
  const result = await db
    .prepare("SELECT * FROM account_deletions ORDER BY previewed_at DESC LIMIT ?1")
    .bind(limit)
    .all<AccountDeletionRow>();
  return (result.results ?? []).map(toLogView);
}

/**
 * Maps a stored row to the log view. Never copies `subject_id`, the token columns,
 * `preview_digest`, `counts_json` or `r2_counts_json`: no personal data leaves (D-9).
 */
export function toLogView(row: AccountDeletionRow): DeletionLogView {
  const payload = JSON.parse(row.counts_json) as DeletionCountsPayload;
  const totals = payload?.totals;
  if (
    typeof totals?.delete !== "number" ||
    typeof totals.scrub !== "number" ||
    typeof totals.keep !== "number"
  ) {
    throw new Error(`account_deletions ${row.id}: malformed counts_json`);
  }
  return {
    id: row.id,
    subjectKind: row.subject_kind,
    status: row.status,
    operatorUserId: row.operator_user_id,
    counts: { delete: totals.delete, scrub: totals.scrub, keep: totals.keep },
    overrides: {
      openOrder: row.override_open_order !== 0,
      unspentCredits: row.override_unspent_credits !== 0,
    },
    previewedAt: row.previewed_at,
    executedAt: row.executed_at,
    completedAt: row.completed_at,
  };
}
