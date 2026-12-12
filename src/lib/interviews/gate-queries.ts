/**
 * interview_gate_confirmations reads and writes (EBATT-705 Sprint 2, PRD §7.6). Append-only: a
 * revocation sets revoked_*; no row is ever deleted. At most one CURRENT row per cohort: the
 * confirming INSERT carries the current-row test (guard-in-the-write, src/lib/orgs/invitations.ts:104).
 * currentGateConfirmationSql is the SQL twin of gate-rules.ts isCurrentConfirmation and is the
 * predicate IC_S3 puts inside the UPDATE that claims an invitation.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewGateItemId } from "./content/gate-checklists";
import type { InterviewGateVersions } from "./gate-rules";
import type { InterviewGateConfirmation } from "./types";

interface ConfirmationRow {
  id: string; cohort_id: string; checklist_version: string; consent_text_version: string;
  items_json: string; confirmed_by: string; confirmed_at: string;
  revoked_at: string | null; revoked_by: string | null; revoke_reason: string | null;
}

export interface NewGateConfirmation extends InterviewGateVersions {
  cohortId: string;
  itemIds: readonly InterviewGateItemId[];
  confirmedBy: string;
}

export type ConfirmGateOutcome =
  | { kind: "confirmed"; confirmation: InterviewGateConfirmation }
  | { kind: "already_confirmed" };

export interface GateRevocation {
  cohortId: string;
  revokedBy: string;
  reason: string;
}

const CONFIRMATION_COLUMNS = "id, cohort_id, checklist_version, consent_text_version, items_json, " +
  "confirmed_by, confirmed_at, revoked_at, revoked_by, revoke_reason";
const HISTORY_LIMIT = 50;

/**
 * SELECT of the cohort's current confirmation id. Parameters are SQL placeholders, e.g. "?2".
 * The caller binds the cohort id and currentGateVersions(cohort.guideId).
 */
export function currentGateConfirmationSql(cohortParam: string, checklistParam: string, consentParam: string): string {
  return `SELECT id FROM interview_gate_confirmations
           WHERE cohort_id = ${cohortParam} AND revoked_at IS NULL
             AND checklist_version = ${checklistParam} AND consent_text_version = ${consentParam}`;
}

function parseItemIds(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch (error) {
    // items_json is written only by confirmGate; a malformed value reads as "no items", never a 500.
    void error;
    return [];
  }
}

function toConfirmation(row: ConfirmationRow): InterviewGateConfirmation {
  return {
    id: row.id, cohortId: row.cohort_id, checklistVersion: row.checklist_version,
    consentTextVersion: row.consent_text_version, itemIds: parseItemIds(row.items_json),
    confirmedBy: row.confirmed_by, confirmedAt: row.confirmed_at, revokedAt: row.revoked_at,
    revokedBy: row.revoked_by, revokeReason: row.revoke_reason,
  };
}

/** The cohort's confirmations, newest first (rowid breaks a same-second tie), at most HISTORY_LIMIT. */
export async function listGateConfirmations(
  db: D1Database, cohortId: string,
): Promise<InterviewGateConfirmation[]> {
  const { results } = await db
    .prepare(`SELECT ${CONFIRMATION_COLUMNS} FROM interview_gate_confirmations
               WHERE cohort_id = ? ORDER BY confirmed_at DESC, rowid DESC LIMIT ?`)
    .bind(cohortId, HISTORY_LIMIT)
    .all<ConfirmationRow>();
  return (results ?? []).map(toConfirmation);
}

/** Appends a confirmation unless a current one exists for the same versions. */
export async function confirmGate(db: D1Database, input: NewGateConfirmation): Promise<ConfirmGateOutcome> {
  const id = `igc_${crypto.randomUUID()}`;
  const insert = await db
    .prepare(
      `INSERT INTO interview_gate_confirmations
         (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
        WHERE NOT EXISTS (${currentGateConfirmationSql("?2", "?3", "?4")})`,
    )
    .bind(id, input.cohortId, input.checklistVersion, input.consentTextVersion,
      JSON.stringify(input.itemIds), input.confirmedBy)
    .run();
  if ((insert.meta?.changes ?? 0) === 0) return { kind: "already_confirmed" };
  const row = await db
    .prepare(`SELECT ${CONFIRMATION_COLUMNS} FROM interview_gate_confirmations WHERE id = ?`)
    .bind(id)
    .first<ConfirmationRow>();
  if (!row) throw new Error("gate confirmation not readable after insert");
  return { kind: "confirmed", confirmation: toConfirmation(row) };
}

/** Revokes every unrevoked row of the cohort; returns how many. Never deletes. */
export async function revokeGate(db: D1Database, input: GateRevocation): Promise<number> {
  const update = await db
    .prepare(
      `UPDATE interview_gate_confirmations
          SET revoked_at = datetime('now'), revoked_by = ?2, revoke_reason = ?3
        WHERE cohort_id = ?1 AND revoked_at IS NULL`,
    )
    .bind(input.cohortId, input.revokedBy, input.reason)
    .run();
  return update.meta?.changes ?? 0;
}
