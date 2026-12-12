// EBATT-889 AD_S1 (Sprint 4) — the preview service. Composes the shipped lookup,
// scope, refusal and count modules and writes exactly one `account_deletions` row.
// It never writes a business table and never binds or returns the account email.
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { EXTERNAL_SYSTEMS_CHECKLIST } from "./checklist";
import { DELETE_COUNTS } from "./counts-delete";
import { KEEP_COUNTS } from "./counts-keep";
import { SCRUB_COUNTS } from "./counts-scrub";
import { insertDeletion } from "./log-queries";
import { pickDeletionBuckets } from "./r2-lanes";
import { measureStoredFiles, userLaneRows, type LaneRow } from "./r2-preview";
import { collectRefusals } from "./refusals";
import { computeScope, findAccountByEmail } from "./scope";
import {
  collectVendorRefusals,
  findVendorAccountByEmail,
  loadVendorInterviewTargets,
  VENDOR_CHECKLIST,
  VENDOR_COUNTS,
  vendorScope,
  vendorTargetAccount,
} from "./vendor-user";
import type {
  ChecklistItem,
  CountRow,
  CountSpec,
  CountTotals,
  DeletionBuckets,
  DeletionPreview,
  DeletionScope,
  R2BucketName,
  R2PreviewSummary,
  Refusal,
  SubjectKind,
  TargetAccount,
} from "./types";

export type PreviewOutcome =
  | { kind: "not_found" }
  | { kind: "ambiguous" }
  | { kind: "ok"; preview: DeletionPreview };

export const TOKEN_TTL_MS = 30 * 60 * 1000;
export const COUNT_CHUNK = 25;
const TOKEN_BYTES = 32;
const DIGEST_ALGORITHM = "SHA-256";

/** Highest `?N` in a statement; every count spec uses numbered parameters only. */
export function maxCountParam(sql: string): number {
  let max = 0;
  for (const match of sql.matchAll(/\?(\d+)/g)) max = Math.max(max, Number(match[1]));
  return max;
}

/** The five count binds in the fixed order `?1` … `?5`; each statement takes a prefix. */
function bindCountValues(scope: DeletionScope): unknown[] {
  return [
    scope.userId,
    scope.personalOrgId,
    JSON.stringify(scope.sealedProjectIds),
    JSON.stringify(scope.legacyWorkflowIds),
    JSON.stringify(scope.legacyInstanceIds),
  ];
}

/** 32 random bytes, base64url, `=` padding stripped (43 characters). */
function randomToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(DIGEST_ALGORITHM, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Deterministic digest over the scope and counts, so AD_S2 can recompute it.
 * Rows are sorted by table then outcome; only table, outcome and rows are hashed.
 * R2 is deliberately outside the digest: it guards D1 drift and execute's recompute
 * must not change when the measured summary varies.
 */
export function canonicalPreviewPayload(
  sealedProjectIds: string[],
  tables: CountRow[],
): string {
  return JSON.stringify({
    v: 1,
    sealedProjectIds: [...sealedProjectIds].sort(),
    tables: [...tables]
      .sort((a, b) => a.table.localeCompare(b.table) || a.outcome.localeCompare(b.outcome))
      .map((row) => [row.table, row.outcome, row.rows]),
  });
}

const ALL_COUNTS: readonly CountSpec[] = [...DELETE_COUNTS, ...SCRUB_COUNTS, ...KEEP_COUNTS];

/**
 * Runs the given registry (default: the user registry `ALL_COUNTS`) in sequential
 * `COUNT_CHUNK`-sized batches. Each statement binds only the prefix of `[U,P,S,W,L]`
 * its SQL references (SQLite rejects surplus binds). A batch result with no first row
 * throws: a silently-zero count cannot pass.
 */
export async function runCounts(
  db: D1Database,
  scope: DeletionScope,
  specs: readonly CountSpec[] = ALL_COUNTS,
): Promise<CountRow[]> {
  const values = bindCountValues(scope);
  const rows: CountRow[] = [];
  for (let start = 0; start < specs.length; start += COUNT_CHUNK) {
    const chunk = specs.slice(start, start + COUNT_CHUNK);
    const prepared = chunk.map((spec) =>
      db.prepare(spec.sql).bind(...values.slice(0, maxCountParam(spec.sql))),
    );
    const results = await db.batch<{ n: number }[]>(prepared);
    chunk.forEach((spec, index) => {
      const n = results[index]?.results?.[0]?.n;
      if (typeof n !== "number") {
        throw new Error(`count ${spec.table}/${spec.outcome} returned no row`);
      }
      rows.push({
        table: spec.table,
        outcome: spec.outcome,
        rows: n,
        ...(spec.detail ? { detail: spec.detail } : {}),
      });
    });
  }
  return rows;
}

function totalsOf(rows: CountRow[]): CountTotals {
  const totals: CountTotals = { delete: 0, scrub: 0, keep: 0 };
  for (const row of rows) totals[row.outcome] += row.rows;
  return totals;
}

interface PreviewSubject {
  kind: SubjectKind;
  subjectId: string;
  account: TargetAccount;
  refusals: Refusal[];
  tables: CountRow[];
  sealedProjectIds: string[];
  r2: R2PreviewSummary;
  checklist: ChecklistItem[];
}

/** The three bindings from the Workers context; a test passes its own bucket set. */
function workerBuckets(): DeletionBuckets {
  // The runtime stores the Workers bindings under this symbol and exposes no typed accessor;
  // this is the established project pattern (execute.ts:59-68).
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as
    | Partial<Record<R2BucketName, R2Bucket>>
    | undefined;
  return pickDeletionBuckets(env ?? {});
}

/**
 * Writes the one `account_deletions` row and returns the preview. This is the tail
 * the user path shipped with (EBATT-889): account, digest and stored bytes are
 * unchanged by the subject-kind branch.
 */
async function writePreview(
  db: D1Database,
  operatorUserId: string,
  subject: PreviewSubject,
): Promise<DeletionPreview> {
  const totals = totalsOf(subject.tables);
  const blocking = subject.refusals.some((refusal) => !refusal.overridable);
  const deletionId = `ad_${crypto.randomUUID()}`;
  const previewedAt = new Date().toISOString();

  let token: string | null = null;
  let expiresAt: string | null = null;
  let previewDigest: string | null = null;
  if (!blocking) {
    token = randomToken();
    expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
    previewDigest = await sha256Hex(canonicalPreviewPayload(subject.sealedProjectIds, subject.tables));
  }

  await insertDeletion(db, {
    id: deletionId,
    subjectKind: subject.kind,
    subjectId: subject.subjectId,
    operatorUserId,
    status: blocking ? "refused" : "previewed",
    refusalCodes: subject.refusals.map((refusal) => refusal.code),
    tokenHash: token ? await sha256Hex(token) : null,
    tokenExpiresAt: expiresAt,
    previewDigest,
    counts: { totals, tables: subject.tables },
    previewedAt,
  });

  return {
    deletionId,
    token,
    expiresAt,
    account: {
      role: subject.account.role,
      createdAt: subject.account.createdAt,
      status: subject.account.status,
    },
    refusals: subject.refusals,
    counts: totals,
    tables: subject.tables,
    r2: subject.r2,
    checklist: subject.checklist,
  };
}

/**
 * Resolves the subject, computes scope/refusals/counts, writes one log row and
 * returns the preview. `not_found` and `ambiguous` write nothing. The default
 * subject kind is the engineer `user` pool.
 */
export async function createPreview(
  db: D1Database,
  input: { email: string; operatorUserId: string; subjectKind?: SubjectKind },
  buckets?: DeletionBuckets,
): Promise<PreviewOutcome> {
  const resolved = buckets ?? workerBuckets();
  const email = input.email.trim().toLowerCase();

  if (input.subjectKind === "manufacturer_user") {
    const lookup = await findVendorAccountByEmail(db, email);
    if (lookup.kind !== "found") return lookup;
    const account = lookup.account;
    const scope = vendorScope(account);
    const targets = await loadVendorInterviewTargets(db, account.id);
    const rows: LaneRow[] = targets.flatMap((target) =>
      target.artefacts.map((artefact) => ({
        bucket: "PROJECT_DOCS" as const, r2_key: artefact.r2Key, kind: "key" as const,
      })));
    return {
      kind: "ok",
      preview: await writePreview(db, input.operatorUserId, {
        kind: "manufacturer_user",
        subjectId: account.id,
        account: vendorTargetAccount(account),
        refusals: await collectVendorRefusals(db, account),
        tables: await runCounts(db, scope, VENDOR_COUNTS),
        sealedProjectIds: [],
        r2: await measureStoredFiles(db, rows, resolved, scope),
        checklist: [...VENDOR_CHECKLIST],
      }),
    };
  }

  const lookup = await findAccountByEmail(db, email);
  if (lookup.kind === "not_found") return { kind: "not_found" };
  if (lookup.kind === "ambiguous") return { kind: "ambiguous" };
  const { account } = lookup;

  const scope = await computeScope(db, account.id);
  const r2 = await measureStoredFiles(db, await userLaneRows(db, scope), resolved, scope);
  return {
    kind: "ok",
    preview: await writePreview(db, input.operatorUserId, {
      kind: "user",
      subjectId: scope.userId,
      account,
      refusals: await collectRefusals(db, scope, account),
      tables: await runCounts(db, scope),
      sealedProjectIds: scope.sealedProjectIds,
      r2,
      checklist: [...EXTERNAL_SYSTEMS_CHECKLIST],
    }),
  };
}
