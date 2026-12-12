// EBATT-904 AD_S6 (Sprint 1) — the vendor-portal (`manufacturer_users`) half of the
// operator account-deletion tool: lookup, scope/target mapping, refusals and counts.
// This module must not import `./preview` (preview imports it); the email stays on
// `VendorAccount` for the execute module's typed-email comparison only and is never
// bound, logged or stored by the preview path.
import type { D1Database } from "@/lib/cloudflare-types";
import {
  withdrawalStatements,
  type ArtefactObjectRow,
  type WithdrawTarget,
} from "@/lib/interviews/withdrawal";
import type { DeletionBatch } from "./batch";
import { EXTERNAL_SYSTEMS_CHECKLIST } from "./checklist";
import { DETAILS } from "./refusals";
import type {
  ChecklistItem,
  CountSpec,
  DeletionScope,
  ManufacturerUserRole,
  Refusal,
  RefusalCode,
  TargetAccount,
} from "./types";
import { OVERRIDABLE_REFUSALS } from "./types";

export interface VendorAccount {
  id: string;
  manufacturerId: number;
  email: string;
  role: ManufacturerUserRole;
  status: string;
  createdAt: number | null; // manufacturer_users.created_at is unix seconds and nullable
}

export type VendorLookup =
  | { kind: "found"; account: VendorAccount }
  | { kind: "not_found" }
  | { kind: "ambiguous" };

const LOOKUP_SQL = `SELECT id, manufacturer_id, email, role, account_status, created_at
  FROM manufacturer_users WHERE lower(email) = ?1 LIMIT 2`;

/** The email UNIQUE index is BINARY-collated, so a lower-cased match may still be ambiguous. */
export async function findVendorAccountByEmail(
  db: D1Database,
  email: string,
): Promise<VendorLookup> {
  const needle = email.trim().toLowerCase();
  const result = await db
    .prepare(LOOKUP_SQL)
    .bind(needle)
    .all<{
      id: string;
      manufacturer_id: number;
      email: string;
      role: ManufacturerUserRole;
      account_status: string;
      created_at: number | null;
    }>();
  const rows = result.results ?? [];
  if (rows.length === 0) return { kind: "not_found" };
  if (rows.length >= 2) return { kind: "ambiguous" };
  const row = rows[0];
  return {
    kind: "found",
    account: {
      id: row.id,
      manufacturerId: row.manufacturer_id,
      email: row.email,
      role: row.role,
      status: row.account_status,
      createdAt: row.created_at ?? null,
    },
  };
}

/** The five binds `runCounts` takes; only `?1` is referenced by the vendor registry. */
export function vendorScope(account: VendorAccount): DeletionScope {
  return {
    userId: account.id,
    personalOrgId: "",
    sealedProjectIds: [],
    legacyWorkflowIds: [],
    legacyInstanceIds: [],
  };
}

/** Maps the vendor row to a `TargetAccount`; the email stays out, and `writePreview` drops the id. */
export function vendorTargetAccount(account: VendorAccount): TargetAccount {
  return {
    id: account.id,
    role: account.role,
    createdAt: account.createdAt === null ? null : new Date(account.createdAt * 1000).toISOString(),
    status: account.status,
  };
}

/** The external-systems checklist minus Stripe; a vendor account has no Stripe customer. */
export const VENDOR_CHECKLIST: readonly ChecklistItem[] =
  EXTERNAL_SYSTEMS_CHECKLIST.filter((item) => item.key !== "stripe");

const OTHER_ACTIVE_ADMIN_SQL = `SELECT 1 FROM manufacturer_users
 WHERE manufacturer_id = ?1 AND id <> ?2 AND role = 'admin' AND account_status = 'active' LIMIT 1`;

const OPEN_QUOTE_RESPONSE_SQL = `SELECT 1 FROM quote_responses
 WHERE manufacturer_id = ?1 AND status IN ('submitted', 'under_review') LIMIT 1`;

/**
 * Returns every vendor refusal that holds, in `REFUSAL_CODES` order. Both vendor
 * codes are non-overridable (`OVERRIDABLE_REFUSALS` does not list them). No email,
 * name or id is interpolated into a detail.
 */
export async function collectVendorRefusals(
  db: D1Database,
  account: VendorAccount,
): Promise<Refusal[]> {
  const exists = async (sql: string, ...binds: unknown[]): Promise<boolean> =>
    Boolean(await db.prepare(sql).bind(...binds).first());

  const checks: Array<[RefusalCode, boolean]> = [
    ["already_deleted", account.status === "deleted"],
  ];
  if (account.status === "active" && account.role === "admin") {
    const hasOtherAdmin = await exists(OTHER_ACTIVE_ADMIN_SQL, account.manufacturerId, account.id);
    const hasOpenResponse = await exists(OPEN_QUOTE_RESPONSE_SQL, account.manufacturerId);
    checks.push(["last_vendor_admin", !hasOtherAdmin && hasOpenResponse]);
  }

  return checks
    .filter(([, holds]) => holds)
    .map(([code]) => ({ code, overridable: OVERRIDABLE_REFUSALS.has(code), detail: DETAILS[code] }));
}

/** The 14-table vendor count registry (spec §4.3), in this order; every SQL binds `?1` only. */
export const VENDOR_COUNTS: readonly CountSpec[] = [
  { table: "manufacturer_sessions", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM manufacturer_sessions WHERE manufacturer_user_id = ?1" },
  { table: "interview_answers", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM interview_answers WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents p ON p.id = r.respondent_id WHERE p.manufacturer_user_id = ?1)" },
  { table: "interview_messages", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM interview_messages WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents p ON p.id = r.respondent_id WHERE p.manufacturer_user_id = ?1)" },
  { table: "interview_reviews", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM interview_reviews WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents p ON p.id = r.respondent_id WHERE p.manufacturer_user_id = ?1)" },
  { table: "interview_verdicts", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM interview_verdicts WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents p ON p.id = r.respondent_id WHERE p.manufacturer_user_id = ?1)" },
  { table: "interview_artefacts", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE manufacturer_user_id = ?1) AND status <> 'deleted'" },
  { table: "interview_responses", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE manufacturer_user_id = ?1)" },
  { table: "interview_consents", outcome: "delete",
    sql: "SELECT COUNT(*) AS n FROM interview_consents WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE manufacturer_user_id = ?1)" },
  { table: "manufacturer_profiles", outcome: "scrub",
    sql: "SELECT COUNT(*) AS n FROM manufacturer_profiles WHERE manufacturer_id = (SELECT manufacturer_id FROM manufacturer_users WHERE id = ?1)" },
  { table: "manufacturer_users", outcome: "scrub",
    sql: "SELECT COUNT(*) AS n FROM manufacturer_users WHERE id = ?1" },
  { table: "interview_respondents", outcome: "scrub",
    sql: "SELECT COUNT(*) AS n FROM interview_respondents WHERE manufacturer_user_id = ?1" },
  { table: "interview_invitations", outcome: "scrub",
    sql: "SELECT COUNT(*) AS n FROM interview_invitations WHERE id IN (SELECT invitation_id FROM interview_respondents WHERE manufacturer_user_id = ?1 AND invitation_id IS NOT NULL) OR lower(email) = lower((SELECT email FROM manufacturer_users WHERE id = ?1))" },
  { table: "quote_responses", outcome: "keep",
    sql: "SELECT COUNT(*) AS n FROM quote_responses WHERE manufacturer_user_id = ?1" },
  { table: "credits", outcome: "keep",
    sql: "SELECT COUNT(*) AS n FROM credits WHERE user_id = (SELECT CAST(manufacturer_id AS TEXT) FROM manufacturer_users WHERE id = ?1)" },
];

const READ_ACCOUNT_SQL = `SELECT id, manufacturer_id, email, role, account_status, created_at
  FROM manufacturer_users WHERE id = ?1`;

/** Reads the same six columns as the lookup, keyed by id; null when the row no longer resolves. */
export async function readVendorAccount(
  db: D1Database,
  vendorUserId: string,
): Promise<VendorAccount | null> {
  const row = await db.prepare(READ_ACCOUNT_SQL).bind(vendorUserId).first<{
    id: string;
    manufacturer_id: number;
    email: string;
    role: ManufacturerUserRole;
    account_status: string;
    created_at: number | null;
  }>();
  if (row === null) return null;
  return {
    id: row.id,
    manufacturerId: row.manufacturer_id,
    email: row.email,
    role: row.role,
    status: row.account_status,
    createdAt: row.created_at ?? null,
  };
}

export interface VendorInterviewTarget extends WithdrawTarget {
  artefacts: ArtefactObjectRow[]; // { id, r2Key }
}

const RESPONDENTS_SQL = `SELECT id, invitation_id, status FROM interview_respondents
  WHERE manufacturer_user_id = ?1`;
const ARTEFACTS_SQL = `SELECT id, respondent_id, r2_key FROM interview_artefacts
  WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE manufacturer_user_id = ?1)
    AND status <> 'deleted'`;

interface RespondentRow {
  id: string;
  invitation_id: string | null;
  status: string;
}

interface ArtefactRow {
  id: string;
  respondent_id: string;
  r2_key: string;
}

/** Respondents of one vendor user and their non-deleted artefact rows, in one read batch. */
export async function loadVendorInterviewTargets(
  db: D1Database,
  vendorUserId: string,
): Promise<VendorInterviewTarget[]> {
  const out = await db.batch<(RespondentRow | ArtefactRow)[]>([
    db.prepare(RESPONDENTS_SQL).bind(vendorUserId),
    db.prepare(ARTEFACTS_SQL).bind(vendorUserId),
  ]);
  const respondents = (out[0]?.results ?? []) as RespondentRow[];
  const artefacts = (out[1]?.results ?? []) as ArtefactRow[];
  const byRespondent = new Map<string, ArtefactObjectRow[]>();
  for (const artefact of artefacts) {
    const rows = byRespondent.get(artefact.respondent_id) ?? [];
    rows.push({ id: artefact.id, r2Key: artefact.r2_key });
    byRespondent.set(artefact.respondent_id, rows);
  }
  return respondents.map((row) => ({
    id: row.id,
    invitationId: row.invitation_id,
    status: row.status as WithdrawTarget["status"],
    artefacts: byRespondent.get(row.id) ?? [],
  }));
}

export const ERASE_VENDOR_INVITATIONS_SQL = `UPDATE interview_invitations
   SET email = NULL, person_name = NULL, organisation_name = NULL,
       status = CASE WHEN status = 'sent' THEN 'withdrawn' ELSE status END,
       updated_at = datetime('now')
 WHERE (id IN (SELECT invitation_id FROM interview_respondents
                WHERE manufacturer_user_id = ?1 AND invitation_id IS NOT NULL)
        OR lower(email) = lower((SELECT email FROM manufacturer_users WHERE id = ?1)))
   AND (email IS NOT NULL OR person_name IS NOT NULL OR organisation_name IS NOT NULL
        OR status = 'sent')`;

const DELETE_VENDOR_SESSIONS_SQL =
  "DELETE FROM manufacturer_sessions WHERE manufacturer_user_id = ?1";

const VENDOR_TOMBSTONE_SQL = `UPDATE manufacturer_users
   SET email = 'deleted-' || ?2 || '@deleted.invalid',
       first_name = NULL, last_name = NULL,
       verification_token = NULL, verification_expires = NULL,
       account_status = 'deleted'
 WHERE id = ?1 AND account_status <> 'deleted'`;

const MARK_VENDOR_COMPLETE_SQL = `UPDATE account_deletions
   SET status = 'complete', executed_at = ?2, completed_at = ?2
 WHERE id = ?1 AND status = 'previewed'
 RETURNING id`;

export interface VendorBatchInput {
  account: VendorAccount;
  deletionId: string;
  targets: readonly VendorInterviewTarget[];
  removedIds: readonly string[];
  completedAt: string;
}

/** Invitation erase, one withdrawal group per respondent, sessions, tombstone, claim last. */
export function buildVendorDeletionBatch(
  db: D1Database,
  input: VendorBatchInput,
): DeletionBatch {
  const statements = [
    db.prepare(ERASE_VENDOR_INVITATIONS_SQL).bind(input.account.id),
    ...input.targets.flatMap((target) =>
      withdrawalStatements(db, target, input.removedIds)),
    db.prepare(DELETE_VENDOR_SESSIONS_SQL).bind(input.account.id),
    db.prepare(VENDOR_TOMBSTONE_SQL).bind(input.account.id, input.deletionId),
    db.prepare(MARK_VENDOR_COMPLETE_SQL).bind(input.deletionId, input.completedAt),
  ];
  return { statements, claimIndex: statements.length - 1 };
}
