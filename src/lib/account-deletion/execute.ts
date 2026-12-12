// EBATT-898 AD_S2 (Sprint 3) — the execute service. Re-checks the preview's token, expiry,
// account, refusals and digest, then runs the Sprint 2 batch exactly once. The typed email and
// the account email stay in memory: neither is bound, logged or returned.
// EBATT-900 AD_S3 (Sprint 2) — after the claim the bounded R2 sweep runs on the same request.
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { removeArtefactObjects } from "@/lib/interviews/withdrawal";
import { loadInterviewTargets } from "./actions-delete";
import { buildDeletionBatch, type DeletionBatch } from "./batch";
import { getDeletion, toLogView } from "./log-queries";
import { canonicalPreviewPayload, runCounts, sha256Hex } from "./preview";
import { pickDeletionBuckets } from "./r2-lanes";
import { pendingCount, sweepDeletion, type SweepOutcome } from "./r2-sweep";
import { collectRefusals } from "./refusals";
import { computeScope } from "./scope";
import {
  buildVendorDeletionBatch,
  collectVendorRefusals,
  loadVendorInterviewTargets,
  readVendorAccount,
  VENDOR_COUNTS,
  vendorScope,
} from "./vendor-user";
import type {
  AccountDeletionRow, CountTotals, DeletionBuckets, DeletionOverrides, Refusal, RefusalCode,
  R2BucketName, TargetAccount,
} from "./types";

export interface ExecuteInput {
  deletionId: string; token: string; emailTyped: string; override: DeletionOverrides;
}

export interface ExecuteResult {
  deletionId: string; status: "d1_done" | "complete"; counts: CountTotals;
  r2Pending: number; // rows still queued for the sweep; 0 means none left
  alreadyExecuted: boolean;
}

export type ExecuteOutcome =
  | { kind: "not_found" }
  | { kind: "token_invalid" }
  | { kind: "expired" }
  | { kind: "email_mismatch" }
  | { kind: "refused"; codes: RefusalCode[] }
  | { kind: "override_required"; codes: RefusalCode[] }
  | { kind: "stale" }
  | { kind: "rolled_back"; errorName: string; foreignKey: boolean }
  | { kind: "done"; result: ExecuteResult };

const normalise = (value: string): string => value.trim().toLowerCase();

const ACCOUNT_SQL = "SELECT email, role, created_at, account_status FROM users WHERE id = ?1";

interface AccountRow {
  email: string;
  role: TargetAccount["role"];
  created_at: string | null;
  account_status: string | null;
}

/** The three bindings from the Workers context; a test passes its own bucket set instead. */
function workerBuckets(): DeletionBuckets {
  // The runtime stores the Workers bindings under this symbol and exposes no typed accessor;
  // this is the established project pattern (execute/route.ts:20-23).
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as
    | Partial<Record<R2BucketName, R2Bucket>>
    | undefined;
  return pickDeletionBuckets(env ?? {});
}

/** The stored status is `previewed` until the claim moves it; the sweep may finish it. */
function doneResult(
  row: AccountDeletionRow, alreadyExecuted: boolean, r2Pending: number,
  status?: "d1_done" | "complete",
): ExecuteResult {
  return {
    deletionId: row.id, status: status ?? (row.status === "complete" ? "complete" : "d1_done"),
    counts: toLogView(row).counts, r2Pending, alreadyExecuted,
  };
}

/** Reads the target account's email and refusal fields. The email never leaves this module. */
async function readAccount(
  db: D1Database,
  userId: string,
): Promise<{ email: string; account: TargetAccount } | null> {
  const row = await db.prepare(ACCOUNT_SQL).bind(userId).first<AccountRow>();
  if (row === null) return null;
  return { email: row.email, account: { id: userId, role: row.role, createdAt: row.created_at, status: row.account_status ?? "active" } };
}

const holds = (refusals: readonly Refusal[], code: RefusalCode): boolean =>
  refusals.some((refusal) => refusal.code === code);

/** The overridable codes that currently hold but whose override flag is false. */
function missingOverrides(refusals: readonly Refusal[], override: DeletionOverrides): RefusalCode[] {
  const missing: RefusalCode[] = [];
  if (holds(refusals, "open_paid_order") && !override.openOrder) missing.push("open_paid_order");
  if (holds(refusals, "unspent_credits") && !override.unspentCredits) missing.push("unspent_credits");
  return missing;
}

/** Only overrides whose refusal actually holds are recorded on the deletion row. */
function effectiveOverrides(
  refusals: readonly Refusal[],
  override: DeletionOverrides,
): DeletionOverrides {
  return {
    openOrder: override.openOrder && holds(refusals, "open_paid_order"),
    unspentCredits: override.unspentCredits && holds(refusals, "unspent_credits"),
  };
}

/** The batch throw is reported by name and FK shape only; its message is never returned. */
function rolledBack(error: unknown): ExecuteOutcome {
  return {
    kind: "rolled_back", errorName: error instanceof Error ? error.name : typeof error,
    foreignKey: /FOREIGN KEY/i.test(error instanceof Error ? error.message : ""),
  };
}

/** Everything before the one batch: expiry, account, refusals, digest and the batch itself. */
async function prepareDeletion(
  db: D1Database, row: AccountDeletionRow, input: ExecuteInput,
): Promise<ExecuteOutcome | { batch: DeletionBatch }> {
  if (row.token_expires_at === null || Date.parse(row.token_expires_at) <= Date.now()) {
    return { kind: "expired" };
  }
  const accountRead = await readAccount(db, row.subject_id);
  if (accountRead === null) return { kind: "not_found" };
  if (normalise(input.emailTyped) !== normalise(accountRead.email)) {
    return { kind: "email_mismatch" };
  }
  const scope = await computeScope(db, row.subject_id);
  const refusals = await collectRefusals(db, scope, accountRead.account);
  if (refusals.some((refusal) => !refusal.overridable)) {
    return { kind: "refused", codes: refusals.map((refusal) => refusal.code) };
  }
  const missing = missingOverrides(refusals, input.override);
  if (missing.length > 0) return { kind: "override_required", codes: missing };
  const payload = canonicalPreviewPayload(scope.sealedProjectIds, await runCounts(db, scope));
  if ((await sha256Hex(payload)) !== row.preview_digest) return { kind: "stale" };
  return {
    batch: buildDeletionBatch(db, {
      scope,
      deletionId: input.deletionId,
      interviewTargets: await loadInterviewTargets(db, scope.userId),
      executedAt: new Date().toISOString(),
      overrides: effectiveOverrides(refusals, input.override),
    }),
  };
}

/** The vendor path: no R2 queue and no sweep; one D1 batch claims the row last. */
async function executeVendorDeletion(
  db: D1Database,
  row: AccountDeletionRow,
  input: ExecuteInput,
  buckets: DeletionBuckets,
): Promise<ExecuteOutcome> {
  if (row.status === "d1_done" || row.status === "complete") {
    return {
      kind: "done",
      result: {
        deletionId: row.id, status: "complete", counts: toLogView(row).counts,
        r2Pending: 0, alreadyExecuted: true,
      },
    };
  }
  if (row.token_expires_at === null || Date.parse(row.token_expires_at) <= Date.now()) {
    return { kind: "expired" };
  }
  const account = await readVendorAccount(db, row.subject_id);
  if (account === null) return { kind: "not_found" };
  if (normalise(input.emailTyped) !== normalise(account.email)) {
    return { kind: "email_mismatch" };
  }
  const refusals = await collectVendorRefusals(db, account);
  if (refusals.some((refusal) => !refusal.overridable)) {
    return { kind: "refused", codes: refusals.map((refusal) => refusal.code) };
  }
  const tables = await runCounts(db, vendorScope(account), VENDOR_COUNTS);
  if ((await sha256Hex(canonicalPreviewPayload([], tables))) !== row.preview_digest) {
    return { kind: "stale" };
  }

  // Storage before the batch, the order withdrawRespondent uses (withdrawal.ts:128-137).
  const targets = await loadVendorInterviewTargets(db, account.id);
  const removal = await removeArtefactObjects(
    targets.flatMap((target) => target.artefacts), buckets.PROJECT_DOCS ?? null,
  );
  const batch = buildVendorDeletionBatch(db, {
    account, deletionId: row.id, targets, removedIds: removal.removedIds,
    completedAt: new Date().toISOString(),
  });
  let out;
  try {
    out = await db.batch<{ id: string }[]>(batch.statements);
  } catch (error) {
    return rolledBack(error);
  }
  const claimed = (out[batch.claimIndex]?.results ?? []).length === 1;
  const fresh = await getDeletion(db, row.id);
  if (fresh === null) return { kind: "not_found" };
  return {
    kind: "done",
    result: {
      deletionId: fresh.id, status: "complete", counts: toLogView(fresh).counts,
      r2Pending: 0, alreadyExecuted: !claimed,
    },
  };
}

/** Runs the bounded sweep; a sweep throw leaves the pending count and the stored status. */
async function sweepAfterClaim(
  db: D1Database, row: AccountDeletionRow, deletionId: string,
  buckets: DeletionBuckets, alreadyExecuted: boolean,
): Promise<ExecuteResult> {
  let done: Extract<SweepOutcome, { kind: "done" }> | null = null;
  try {
    const outcome = await sweepDeletion(db, deletionId, buckets);
    if (outcome.kind === "done") done = outcome;
  } catch (error) {
    console.error(JSON.stringify({
      event: "account_deletion_sweep_failed", deletionId,
      errorName: error instanceof Error ? error.name : "Error",
    }));
  }
  const pending = done?.result.r2Pending ?? (await pendingCount(db, deletionId));
  return doneResult(row, alreadyExecuted, pending, done?.result.status);
}

/**
 * Executes a previewed deletion. Checks run in the spec §3 order: the already-executed
 * short-circuit precedes expiry and email because the tombstone removes the account email.
 * A re-run of a `d1_done` deletion sweeps the queue again (A7).
 */
export async function executeDeletion(
  db: D1Database, input: ExecuteInput, buckets: DeletionBuckets = workerBuckets(),
): Promise<ExecuteOutcome> {
  const row = await getDeletion(db, input.deletionId);
  if (row === null) return { kind: "not_found" };
  if (row.token_hash === null || (await sha256Hex(input.token)) !== row.token_hash) {
    return { kind: "token_invalid" };
  }
  if (row.subject_kind === "manufacturer_user") {
    return executeVendorDeletion(db, row, input, buckets);
  }
  if (row.subject_kind !== "user") return { kind: "not_found" };
  if (row.status === "d1_done" || row.status === "complete") {
    return {
      kind: "done", result: await sweepAfterClaim(db, row, input.deletionId, buckets, true),
    };
  }
  const prepared = await prepareDeletion(db, row, input);
  if (!("batch" in prepared)) return prepared;

  let out;
  try {
    out = await db.batch<{ id: string }[]>(prepared.batch.statements);
  } catch (error) {
    return rolledBack(error);
  }
  if ((out[prepared.batch.claimIndex]?.results ?? []).length === 1) {
    return {
      kind: "done", result: await sweepAfterClaim(db, row, input.deletionId, buckets, false),
    };
  }

  // A concurrent call claimed the row first; report the stored counts and the queue.
  const fresh = await getDeletion(db, input.deletionId);
  return fresh === null
    ? { kind: "not_found" }
    : { kind: "done", result: await sweepAfterClaim(db, fresh, input.deletionId, buckets, true) };
}
