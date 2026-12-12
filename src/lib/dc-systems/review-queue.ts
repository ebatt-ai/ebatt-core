/**
 * Operator review queue for publisher catalogue rows (EBATT-671 Sprint 5, spec
 * §4.9 as amended by A1, A2 and A9, with drift 3's residual race recorded):
 * list every org's `pending_review` rows with a content hash, then approve or
 * reject exactly those rows in one guarded, chunked batch.
 *
 * A1: every UPDATE writes its new status through `CASE WHEN <operator guard>
 * THEN <status> END` into the NOT NULL `status` column, so a caller who is not
 * platform-operator staff raises a constraint error and D1 rolls the whole
 * batch back. A2: the caller re-reads and hashes the org's pending rows, and
 * the UPDATE runs only when the hash and the exact id set match — the operator
 * acts on everything they saw, and nothing else. EBATT-676 (MT_C1_S2B) closes
 * drift 3: the batch opens with fingerprint checks on every listed
 * (id, row_version) pair, and a stale abort rolls the whole batch back.
 *
 * Plain D1 plumbing, no `server-only` (the publisher-queries.ts precedent).
 */
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
} from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { dcSystemRegistryStatements } from "@/lib/products/registry-writer";
import type { DcSystemRow } from "./types";

/** The route's per-request id bound (A2). */
export const REVIEW_IDS_MAX = 2000;

/** ?1 userId + ?2 orgId + ?3 OPERATOR_ORG_ID + 97 ids = 100 binds (D1 cap). */
const REVIEW_ID_CHUNK = 97;
const ID_FIRST_PARAM = 4;

/** ?1 orgId + ?2 expected count + 49 (id, row_version) pairs = 100 binds (D1 cap). */
const REVIEW_PAIR_CHUNK = 49;
const PAIR_FIRST_PARAM = 3;

/** EBATT-676: the fingerprint check's abort; distinct from the A1 guard's `status` abort. */
const STALE_ABORT_MESSAGE = "NOT NULL constraint failed: dc_systems.row_version";

/** A1: platform-admin role AND active operator-org membership, evaluated inside every write.
 *  Exported for EBATT-717's custodian applier (sprint 3), which reuses the same SQL guard. */
export const OPERATOR_GUARD =
  "EXISTS (SELECT 1 FROM users u WHERE u.id = ?1 AND u.role IN ('admin','super_admin')) " +
  "AND EXISTS (SELECT 1 FROM memberships m JOIN organisations o ON o.id = m.org_id " +
  "WHERE m.user_id = ?1 AND o.id = ?3 AND o.kind = 'operator' AND o.status = 'active')";

const PENDING_SQL =
  "SELECT d.*, o.name AS org_name FROM dc_systems d JOIN organisations o ON o.id = d.publisher_org_id " +
  "WHERE d.status = 'pending_review' ORDER BY o.name, o.id, d.id";

const ORG_PENDING_SQL =
  "SELECT * FROM dc_systems WHERE publisher_org_id = ? AND status = 'pending_review' ORDER BY id";

export interface PendingPublication {
  orgId: string;
  orgName: string;
  rowCount: number;
  ids: number[];
  queueHash: string;
  rows: DcSystemRow[];
}

export type ReviewAction = "approve" | "reject";

export type ReviewOutcome =
  | { kind: "reviewed"; orgId: string; action: ReviewAction; requested: number; rows: number }
  | { kind: "stale" } // hash/id-set mismatch or fingerprint abort (EBATT-676); nothing changed
  | { kind: "forbidden" }; // operator guard failed inside the UPDATE; batch rolled back

type PendingRowRecord = DcSystemRow & { org_name: string };

/** SHA-256 (lower-case hex) over canonical JSON, the hashPublisherDiff shape. */
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pure. Rows sorted by id, each row as sorted [key, value] pairs (A2). */
export async function hashPendingRows(rows: readonly DcSystemRow[]): Promise<string> {
  const canonical = [...rows]
    .sort((a, b) => a.id - b.id)
    .map((row) =>
      Object.keys(row)
        .sort()
        .map((key) => [key, (row as unknown as Record<string, unknown>)[key]]),
    );
  return sha256Hex(JSON.stringify(canonical));
}

/** Group one ordered SELECT per org; `org_name` never reaches a row (A9). */
async function groupByOrg(
  records: readonly PendingRowRecord[],
): Promise<PendingPublication[]> {
  const grouped = new Map<string, PendingPublication>();
  for (const record of records) {
    const orgId = record.publisher_org_id;
    if (orgId === null) continue; // unreachable: the SELECT joins organisations on it
    const { org_name, ...row } = record;
    const entry = grouped.get(orgId);
    if (entry === undefined) {
      grouped.set(orgId, {
        orgId,
        orgName: org_name,
        rowCount: 1,
        ids: [row.id],
        queueHash: "",
        rows: [row],
      });
    } else {
      entry.rows.push(row);
      entry.ids.push(row.id);
      entry.rowCount += 1;
    }
  }
  return Promise.all(
    [...grouped.values()].map(async (entry) => ({
      ...entry,
      queueHash: await hashPendingRows(entry.rows),
    })),
  );
}

/** Every org's pending publication, one entry per org, with its content hash. */
export async function listPendingPublications(db: D1Database): Promise<PendingPublication[]> {
  const result = await db.prepare(PENDING_SQL).all<PendingRowRecord>();
  return groupByOrg((result.results ?? []) as PendingRowRecord[]);
}

/** Exact set equality on already-sorted id lists. */
function sameIds(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/**
 * EBATT-676 fingerprint checks, one per chunk of the hash-verified re-read. Each is a no-op
 * UPDATE (`row_version = row_version`, so the 0092 trigger does not fire) unless a listed
 * (id, row_version) pair is no longer pending in the org; then it writes NULL into NOT NULL
 * `row_version` and D1 rolls the whole batch back. They run before every status UPDATE.
 *
 * The outer clause (amendment A1) targets the org's MIN(id) row rather than the listed ids:
 * it always exists, so the CASE is evaluated even when every listed row of a chunk was
 * deleted or re-homed, and the chunk still aborts. The MIN(id) row may be published or
 * withdrawn; writing its own value back is harmless. If the org has no rows at all, MIN(id)
 * is NULL, nothing matches and nothing aborts — but no status UPDATE can match either, so
 * nothing publishes.
 */
function fingerprintStatements(
  db: D1Database,
  orgId: string,
  rows: readonly DcSystemRow[],
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += REVIEW_PAIR_CHUNK) {
    const chunk = rows.slice(i, i + REVIEW_PAIR_CHUNK);
    const pairs = chunk
      .map((_, index) => `(?${PAIR_FIRST_PARAM + 2 * index}, ?${PAIR_FIRST_PARAM + 2 * index + 1})`)
      .join(", ");
    const sql =
      "UPDATE dc_systems SET row_version = CASE WHEN (SELECT COUNT(*) FROM dc_systems f " +
      "WHERE f.publisher_org_id = ?1 AND f.status = 'pending_review' " +
      `AND (f.id, f.row_version) IN (VALUES ${pairs})) = ?2 THEN row_version END ` +
      "WHERE id = (SELECT MIN(id) FROM dc_systems WHERE publisher_org_id = ?1)";
    const binds = chunk.flatMap((row) => [row.id, row.row_version]);
    statements.push(db.prepare(sql).bind(orgId, chunk.length, ...binds));
  }
  return statements;
}

/**
 * The guarded, chunked UPDATE statements; each has at most 100 binds.
 * `RETURNING id` is the reviewed-row count: on workerd D1 `meta.changes` also counts the
 * 0092 trigger's row_version write, so a 3-row approve reports 6 there (EBATT-676).
 */
function updateStatements(
  db: D1Database,
  userId: string,
  orgId: string,
  ids: readonly number[],
  action: ReviewAction,
): D1PreparedStatement[] {
  const statusLiteral = action === "approve" ? "published" : "withdrawn";
  const publishedAt = action === "approve" ? "datetime('now')" : "published_at";
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < ids.length; i += REVIEW_ID_CHUNK) {
    const chunk = ids.slice(i, i + REVIEW_ID_CHUNK);
    const placeholders = chunk.map((_, index) => `?${ID_FIRST_PARAM + index}`).join(", ");
    const sql =
      `UPDATE dc_systems SET status = CASE WHEN ${OPERATOR_GUARD} AND status = 'pending_review' ` +
      `THEN '${statusLiteral}' END, published_at = ${publishedAt} ` +
      `WHERE publisher_org_id = ?2 AND status = 'pending_review' AND id IN (${placeholders}) ` +
      "RETURNING id";
    statements.push(db.prepare(sql).bind(userId, orgId, OPERATOR_ORG_ID, ...chunk));
  }
  return statements;
}

/** True only when the caller still passes the SQL twin of requirePlatformRole.
 *  Exported for EBATT-717's custodian applier (sprint 3). */
export async function operatorGuardHolds(
  db: D1Database,
  userId: string,
  orgId: string,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS ok WHERE ${OPERATOR_GUARD}`)
    .bind(userId, orgId, OPERATOR_ORG_ID)
    .first();
  return row !== null;
}

/** A1 abort classification; `includes` because D1 prefixes the SQLite message. */
function isGuardAbort(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("NOT NULL constraint failed: dc_systems.status");
}

/** EBATT-676 stale-abort classification; same `includes` shape as `isGuardAbort`. */
function isStaleAbort(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(STALE_ABORT_MESSAGE);
}

/**
 * A2 + A1: re-read the org's pending rows, check the hash and the exact id set,
 * then one guarded `db.batch`. `rows` is the sum of the status UPDATEs' `RETURNING id` rows.
 * EBATT-676: the batch opens with the fingerprint checks; a stale abort returns
 * `stale`. Because the checks precede the guarded UPDATEs, a caller who fails
 * the operator guard *and* holds a stale listing gets `stale`, not `forbidden`;
 * both change nothing and the route refuses non-operators before this point.
 */
export async function reviewPendingPublication(
  db: D1Database,
  input: {
    userId: string;
    orgId: string;
    action: ReviewAction;
    ids: readonly number[];
    queueHash: string;
  },
): Promise<ReviewOutcome> {
  const pending = await db.prepare(ORG_PENDING_SQL).bind(input.orgId).all<DcSystemRow>();
  const rows = (pending.results ?? []) as DcSystemRow[];
  const requested = [...input.ids].sort((a, b) => a - b);
  const pendingIds = rows.map((row) => row.id).sort((a, b) => a - b);
  const queueHash = await hashPendingRows(rows);
  if (
    requested.length === 0 ||
    queueHash !== input.queueHash ||
    !sameIds(requested, pendingIds)
  ) {
    return { kind: "stale" };
  }

  const checks = fingerprintStatements(db, input.orgId, rows);
  const updates = updateStatements(db, input.userId, input.orgId, requested, input.action);
  // EBATT-717: the products of every reviewed code follow the status UPDATEs in the same batch.
  const codes = rows.flatMap((row) => (row.system_code === null ? [] : [row.system_code]));
  const registry = dcSystemRegistryStatements(db, input.orgId, codes);
  let results: D1Result[];
  try {
    results = await db.batch([...checks, ...updates, ...registry]);
  } catch (error) {
    if (isStaleAbort(error)) return { kind: "stale" };
    if (!isGuardAbort(error)) throw error;
    if (!(await operatorGuardHolds(db, input.userId, input.orgId))) return { kind: "forbidden" };
    throw error;
  }
  // The checks report their own no-op change (1 each); only the status UPDATEs count as
  // reviewed rows. Count the statements' `RETURNING id` rows, not `meta.changes`: on workerd
  // D1 the 0092 trigger's row_version write is included in `meta.changes` (a 3-row approve
  // reports 6), while RETURNING lists only the rows the UPDATE itself matched (EBATT-676).
  // EBATT-717 appends the registry statements after the UPDATEs, so the slice is explicit.
  const changed = results
    .slice(checks.length, checks.length + updates.length)
    .reduce(
      (sum, result) => sum + (Array.isArray(result?.results) ? result.results.length : 0),
      0,
    );
  return {
    kind: "reviewed",
    orgId: input.orgId,
    action: input.action,
    requested: requested.length,
    rows: changed,
  };
}
