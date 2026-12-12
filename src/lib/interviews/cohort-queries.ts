/**
 * interview_cohorts reads and writes (EBATT-701 Sprint 5, PRD §7.2, §7.9; EBATT-846 adds the
 * retention anchor). The one-open-cohort-per-registration-kind test sits inside the INSERT
 * (guard-in-the-write, src/lib/orgs/invitations.ts:112), so two concurrent creates cannot both pass.
 * `closed_at` is set before `status` in the UPDATE for readability: SQLite evaluates every SET
 * right-hand side against the pre-update row, so the CASE reads the old status regardless of order.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewCohort } from "./types";
import type { InterviewCohortKind, InterviewCohortStatus, InterviewGuideId } from "./vocab";

interface CohortRow {
  id: string; kind: string; guide_id: string; name: string; ai_enabled: number; status: string;
  notes: string | null; created_by: string; created_at: string; updated_at: string;
  closed_at: string | null;
}

/** A validated create request (the route's Zod body). */
export interface NewCohort {
  kind: InterviewCohortKind;
  guideId: InterviewGuideId;
  name: string;
  aiEnabled: boolean;
}

export type CreateCohortOutcome =
  | { kind: "created"; cohort: InterviewCohort }
  | { kind: "registration_open" };

const COHORT_COLUMNS = "id, kind, guide_id, name, ai_enabled, status, notes, created_by, created_at, updated_at, closed_at";
const LIST_LIMIT = 200;

function toCohort(row: CohortRow): InterviewCohort {
  return {
    id: row.id, kind: row.kind as InterviewCohortKind, guideId: row.guide_id as InterviewGuideId,
    name: row.name, aiEnabled: row.ai_enabled === 1, status: row.status as InterviewCohortStatus,
    notes: row.notes, createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
    closedAt: row.closed_at,
  };
}

/** Every cohort, newest first (at most LIST_LIMIT). */
export async function listCohorts(db: D1Database): Promise<InterviewCohort[]> {
  const { results } = await db
    .prepare(`SELECT ${COHORT_COLUMNS} FROM interview_cohorts ORDER BY created_at DESC, id LIMIT ?`)
    .bind(LIST_LIMIT)
    .all<CohortRow>();
  return (results ?? []).map(toCohort);
}

/** Creates an open cohort; a registration kind only while no open cohort of that kind exists. */
export async function createCohort(
  db: D1Database,
  input: NewCohort,
  createdBy: string,
): Promise<CreateCohortOutcome> {
  const id = `icoh_${crypto.randomUUID()}`;
  const insert = await db
    .prepare(
      `INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
       SELECT ?1, ?2, ?3, ?4, ?5, 'open', ?6
       WHERE ?2 = 'invited'
          OR NOT EXISTS (SELECT 1 FROM interview_cohorts WHERE kind = ?2 AND status = 'open')`,
    )
    .bind(id, input.kind, input.guideId, input.name, input.aiEnabled ? 1 : 0, createdBy)
    .run();
  if ((insert.meta?.changes ?? 0) === 0) return { kind: "registration_open" };
  const row = await db
    .prepare(`SELECT ${COHORT_COLUMNS} FROM interview_cohorts WHERE id = ?`)
    .bind(id)
    .first<CohortRow>();
  if (!row) throw new Error("interview cohort not readable after insert");
  return { kind: "created", cohort: toCohort(row) };
}

/** A validated PATCH (the route's Zod body); kind and guideId are immutable. */
export interface CohortPatch {
  name?: string;
  aiEnabled?: boolean;
  status?: InterviewCohortStatus;
}

export type UpdateCohortOutcome =
  | { kind: "updated"; cohort: InterviewCohort }
  | { kind: "not_found" }
  | { kind: "registration_open" };

/** One cohort, or null. */
export async function getCohort(db: D1Database, id: string): Promise<InterviewCohort | null> {
  const row = await db
    .prepare(`SELECT ${COHORT_COLUMNS} FROM interview_cohorts WHERE id = ?`)
    .bind(id)
    .first<CohortRow>();
  return row ? toCohort(row) : null;
}

/**
 * Applies a partial update. Re-opening a registration cohort only while no other of its kind is
 * open: the test sits inside the UPDATE, as createCohort's does inside its INSERT.
 */
export async function updateCohort(db: D1Database, id: string, patch: CohortPatch): Promise<UpdateCohortOutcome> {
  const aiEnabled = patch.aiEnabled === undefined ? null : patch.aiEnabled ? 1 : 0;
  const update = await db
    .prepare(
      `UPDATE interview_cohorts
          SET name = COALESCE(?2, name), ai_enabled = COALESCE(?3, ai_enabled),
              closed_at = CASE
                WHEN ?4 = 'closed' AND (status <> 'closed' OR closed_at IS NULL) THEN datetime('now')
                WHEN ?4 = 'open' THEN NULL
                ELSE closed_at
              END,
              status = COALESCE(?4, status), updated_at = datetime('now')
        WHERE id = ?1
          AND (?4 IS NOT 'open' OR kind = 'invited' OR status = 'open'
               OR NOT EXISTS (SELECT 1 FROM interview_cohorts other
                               WHERE other.kind = interview_cohorts.kind
                                 AND other.status = 'open' AND other.id <> ?1))`,
    )
    .bind(id, patch.name ?? null, aiEnabled, patch.status ?? null)
    .run();
  const cohort = await getCohort(db, id);
  if (!cohort) return { kind: "not_found" };
  if ((update.meta?.changes ?? 0) === 0) return { kind: "registration_open" };
  return { kind: "updated", cohort };
}
