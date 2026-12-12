// EBATT-889 AD_S1 — internal shapes for the operator account-deletion tool.
// Operator rows, not published API records: no `$defs` entry is added to
// schema/definitions.json (the EBATT-884 §12 CM_S2/CM_S3 precedent).
import type { UserRole } from "@/lib/auth/types";
import type { R2Bucket } from "@/lib/cloudflare-types";

export const DELETION_STATUSES = ["previewed", "refused", "d1_done", "complete"] as const;
export type DeletionStatus = (typeof DELETION_STATUSES)[number];

export const SUBJECT_KINDS = ["user", "manufacturer_user"] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

export const REFUSAL_CODES = [
  "staff", "already_deleted", "last_owner", "personal_org_in_trade", "open_paid_order", "unspent_credits",
  "last_vendor_admin",
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];
export const OVERRIDABLE_REFUSALS: ReadonlySet<RefusalCode> = new Set(["open_paid_order", "unspent_credits"]);

export type Outcome = "delete" | "scrub" | "keep";

export interface CountRow { table: string; outcome: Outcome; rows: number; detail?: string }
export interface CountTotals { delete: number; scrub: number; keep: number }

/** A complete SELECT COUNT(*) statement. Binds, in order:
 *  ?1 = user id, ?2 = personal org id, ?3 = JSON array of sealed project ids,
 *  ?4 = JSON array of W (project_workflows) ids, ?5 = JSON array of L (workflows) ids. */
export interface CountSpec { table: string; outcome: Outcome; sql: string; detail?: string }

export interface Refusal { code: RefusalCode; overridable: boolean; detail: string }
export interface ChecklistItem { key: string; label: string; action: string }

/** The `manufacturer_users.role` vocabulary (migrations/0041). */
export type ManufacturerUserRole = "sales_rep" | "admin" | "viewer";

export interface TargetAccount {
  id: string;
  role: UserRole | ManufacturerUserRole;
  createdAt: string | null;
  status: string;
}

export interface DeletionScope {
  userId: string;
  personalOrgId: string;
  sealedProjectIds: string[]; // S
  legacyWorkflowIds: string[]; // W = project_workflows.id
  legacyInstanceIds: string[]; // L = workflows.id
}

/** One execute statement. Binds, in order, a prefix of:
 *  ?1 = U, ?2 = P, ?3 = S (JSON), ?4 = W (JSON), ?5 = L (JSON), ?6 = deletion id D. */
export interface ActionSpec { table: string; step: number; sql: string }

/** Overrides as the operator sent them; only those whose refusal held are recorded. */
export interface DeletionOverrides { openOrder: boolean; unspentCredits: boolean }

/** The exact value of account_deletions.counts_json: the preview totals plus the per-table rows. */
export interface DeletionCountsPayload { totals: CountTotals; tables: CountRow[] }

export interface DeletionPreview {
  deletionId: string;
  token: string | null;
  expiresAt: string | null;
  account: { role: UserRole | ManufacturerUserRole; createdAt: string | null; status: string };
  refusals: Refusal[];
  counts: CountTotals;
  tables: CountRow[];
  /** The stored files execute would remove, measured by the preview; read-only. */
  r2: R2PreviewSummary;
  checklist: ChecklistItem[];
}

/** The account_deletions row exactly as migration 0124 stores it. */
export interface AccountDeletionRow {
  id: string;
  subject_kind: SubjectKind;
  subject_id: string;
  operator_user_id: string;
  status: DeletionStatus;
  refusal_codes: string | null;
  token_hash: string | null;
  token_expires_at: string | null;
  preview_digest: string | null;
  counts_json: string;
  r2_counts_json: string | null;
  override_open_order: number;
  override_unspent_credits: number;
  previewed_at: string;
  executed_at: string | null;
  completed_at: string | null;
  created_at: string;
}

/** One row of the GET log; no email, no personal name (D-9). */
export interface DeletionLogView {
  id: string;
  subjectKind: SubjectKind;
  status: DeletionStatus;
  operatorUserId: string;
  counts: CountTotals;
  overrides: { openOrder: boolean; unspentCredits: boolean };
  previewedAt: string;
  executedAt: string | null;
  completedAt: string | null;
}

/** The R2 bindings the execute sweep may touch (plan §7). */
export const R2_BUCKET_NAMES = ["PROJECT_DOCS", "DATASHEET_STORAGE", "WORKFLOW_OUTPUTS"] as const;
export type R2BucketName = (typeof R2_BUCKET_NAMES)[number];

/** `key` = one object; `prefix` = every object under it; `content` = `objects/<sha256>` (D-6);
 *  `held` = a content object parked at `held-content/<deletion id>/<sha256>` until its hold ends. */
export const R2_PENDING_KINDS = ["key", "prefix", "content", "held"] as const;
export type R2PendingKind = (typeof R2_PENDING_KINDS)[number];

/** One bucket's measured share of the preview's stored files. */
export interface R2BucketSummary {
  bucket: R2BucketName;
  files: number;
  bytes: number;
  complete: boolean;
}

/** What the preview measured in R2 for the subject. Read-only; never persisted. */
export interface R2PreviewSummary {
  files: number;
  bytes: number;
  /** content keys another non-sealed doc_versions row references; execute keeps them. */
  sharedKept: number;
  /** rows that failed the lane allowlist; never sent to R2. */
  refused: number;
  /** false when any row was not measured: budget, refused row, unbound bucket or R2 error. */
  complete: boolean;
  buckets: R2BucketSummary[];
}

/** A resolved subset of the three bindings; a missing binding leaves its rows pending. */
export type DeletionBuckets = Partial<Record<R2BucketName, R2Bucket>>;
