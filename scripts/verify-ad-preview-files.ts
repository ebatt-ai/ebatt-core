/**
 * EBATT-908 §8.A Runtime Acceptance — the account-deletion preview's measured stored-file
 * summary on a real local Workers preview.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-preview-files.ts
 *   npx tsx scripts/verify-ad-preview-files.ts --seed-only   # preflight/seed/readback/cleanup
 *
 * The probe seeds only `adprobe908-*` rows through scripts/lib/local-d1-sqlite.ts and seeds
 * local R2 through `wrangler r2 object … --local`, then deletes both in a finally. It refuses
 * a non-local BASE_URL before any SQL. It is distributed: it writes no $GITHUB_ENV and uses
 * its own seed, so its leg file carries neither `# ra-shard: all` nor `# shared-session-writes`.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const PREVIEW_TIMEOUT_MS = 120_000; // 500 sequential R2 heads on a loaded runner
const R2_TIMEOUT_MS = 120_000;
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const WRANGLER_CONFIG = "wrangler.jsonc";

const PROJECT_DOCS_BUCKET = "ebatt-project-docs";
const DATASHEET_BUCKET = "ebatt-datasheets";

const OP = "adprobe908-op";
const OP_EMAIL = "adprobe908-op@example.test";
const OP_SESSION = "adprobe908-opsess";
const A = "adprobe908-a";
const A_EMAIL = "adprobe908-a@example.test";
const B = "adprobe908-b";
const B_EMAIL = "adprobe908-b@example.test";
const O = "adprobe908-o";
const O_EMAIL = "adprobe908-o@example.test";

const P_A = `org_u_${A}`;
const P_B = `org_u_${B}`;
const P_O = `org_u_${O}`;
const PC_A = "pc_adprobe908-a";
const PC_B = "pc_adprobe908-b";
const PC_O = "pc_adprobe908-o";
const DR_A = "dr_adprobe908-a";
const DR_O = "dr_adprobe908-o";
const DV_A_UNSHARED = "dv_adprobe908-a-unshared";
const DV_A_SHARED = "dv_adprobe908-a-shared";
const DV_O_SHARED = "dv_adprobe908-o-shared";
const PDU_A = "pdu_adprobe908-a";
const UDE_A = "ude_adprobe908-a";

const SHA_UNSHARED = "a".repeat(64);
const SHA_SHARED = "b".repeat(64);
const UPLOAD_KEY = `project-docs/${A}/upload.pdf`;
const DATASHEET_KEY = `user-datasheets/${A}/datasheet.pdf`;
const UNSHARED_KEY = `objects/${SHA_UNSHARED}`;
const SHARED_KEY = `objects/${SHA_SHARED}`;
const STAGING_PREFIX = `staging/${DR_A}/`;
const STAGING_KEYS = [
  `${STAGING_PREFIX}a.bin`,
  `${STAGING_PREFIX}b.bin`,
  `${STAGING_PREFIX}c.bin`,
] as const;
const B_UPLOAD_COUNT = 501;
const B_UPLOAD_KEY = (index: number): string => `project-docs/${B}/${index}.pdf`;
const HELD_KEY = (deletionId: string): string => `held-content/${deletionId}/${SHA_UNSHARED}`;

const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const EXECUTE_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/execute`;
const SWEEP_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/sweep`;

interface R2Object { bucket: string; key: string }

const SEEDED_OBJECTS: readonly R2Object[] = [
  { bucket: PROJECT_DOCS_BUCKET, key: UNSHARED_KEY },
  { bucket: PROJECT_DOCS_BUCKET, key: SHARED_KEY },
  { bucket: PROJECT_DOCS_BUCKET, key: UPLOAD_KEY },
  { bucket: DATASHEET_BUCKET, key: DATASHEET_KEY },
  ...STAGING_KEYS.map((key) => ({ bucket: PROJECT_DOCS_BUCKET, key })),
];

const objectBytes = (key: string): Buffer => Buffer.from(`adprobe908:${key}`);
const COUNTABLE_KEYS = [UNSHARED_KEY, UPLOAD_KEY, DATASHEET_KEY, ...STAGING_KEYS] as const;
const expectedPreviewBytes = (): number =>
  COUNTABLE_KEYS.reduce((sum, key) => sum + objectBytes(key).length, 0);

interface PreviewR2 {
  files: number;
  bytes: number;
  sharedKept: number;
  refused: number;
  complete: boolean;
  buckets: Array<{ bucket: string; files: number; bytes: number; complete: boolean }>;
}
interface PreviewResult {
  deletionId: string;
  token: string | null;
  r2: PreviewR2 | null;
}
interface ExecuteResult { deletionId: string; status: string; r2Pending: number }
interface SweepResult { status: string; r2Deleted: number; r2Pending: number }
interface Envelope<T> {
  success?: boolean;
  result?: T;
  error?: { type?: string; message?: string; details?: Record<string, unknown> };
}
interface Resp { status: number; text: string; json: Envelope<unknown> | null }

const probe = createProbe("EBATT-908");
let aPreview: PreviewResult | null = null;

function parse(text: string): Envelope<unknown> | null {
  try {
    return JSON.parse(text) as Envelope<unknown>;
  } catch {
    return null;
  }
}

async function request(
  path: string, init: RequestInit = {}, timeoutMs: number = TIMEOUT_MS,
): Promise<Resp> {
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    retries: 0,
    timeoutMs,
    label: `EBATT-908 ${init.method ?? "GET"} ${path}`,
  });
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function cookie(session: string): string {
  return `${SESSION_COOKIE}=${session}`;
}

function postJson(
  path: string, session: string | null, body: unknown, timeoutMs?: number,
): Promise<Resp> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (session !== null) headers.cookie = cookie(session);
  return request(path, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
}

function scalar(sql: string): unknown {
  return runSqlite(sql)[0]?.n;
}

function tableExists(name: string): boolean {
  return Number(
    scalar(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`),
  ) === 1;
}

function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname)
    ? null
    : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

function preflight(): string | null {
  try {
    const required = [
      "account_deletions", "account_deletion_r2_pending", "users", "user_sessions",
      "organisations", "memberships", "project_contexts", "doc_register", "doc_versions",
      "project_document_uploads", "user_datasheet_extractions",
    ];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (runSqlite("SELECT name FROM tenants WHERE id = 'ebatt'").length === 0) {
      return "local D1 lacks the ebatt tenant";
    }
    const operator = runSqlite("SELECT kind FROM organisations WHERE id = 'org_ebatt'");
    if (String(operator[0]?.kind ?? "") !== "operator") {
      return "local D1 lacks the org_ebatt operator organisation";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

/** Runs one `wrangler r2 object … --local` subprocess; the key stays out of the thrown message. */
function r2Command(args: readonly string[]): void {
  try {
    execFileSync("npx", ["wrangler", "r2", "object", ...args, "--local", "--config", WRANGLER_CONFIG], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: R2_TIMEOUT_MS,
    });
  } catch (error) {
    const failure = (error ?? {}) as { status?: unknown; stderr?: unknown };
    throw Object.assign(
      new Error(`wrangler r2 object ${args[0]} failed (exit ${String(failure.status ?? "unknown")})`),
      { stderr: String(failure.stderr ?? "") },
    );
  }
}

const r2Target = (object: R2Object): string => `${object.bucket}/${object.key}`;

function r2Read(object: R2Object): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-908-r2-"));
  const file = join(dir, "object.bin");
  try {
    r2Command(["get", r2Target(object), "--file", file]);
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** True only when wrangler reports the object missing; any other failure is rethrown. */
function r2Missing(object: R2Object): boolean {
  try {
    r2Read(object);
    return false;
  } catch (error) {
    const stderr = error && typeof error === "object" && "stderr" in error
      ? String((error as { stderr: unknown }).stderr ?? "")
      : "";
    if (/not found|no such key|nosuchkey|404|does not exist/i.test(stderr)) return true;
    throw error;
  }
}

function r2Put(object: R2Object): void {
  const bytes = objectBytes(object.key);
  const dir = mkdtempSync(join(tmpdir(), "ebatt-908-r2-"));
  const file = join(dir, "object.bin");
  const readback = join(dir, "readback.bin");
  try {
    writeFileSync(file, bytes);
    r2Command(["put", r2Target(object), "--file", file]);
    r2Command(["get", r2Target(object), "--file", readback]);
    const got = readFileSync(readback);
    if (!got.equals(bytes)) {
      throw new Error(`local R2 readback mismatch (${object.bucket}, ${got.byteLength} bytes)`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function r2Delete(object: R2Object): void {
  try {
    r2Command(["delete", r2Target(object)]);
  } catch {
    // A missing key is not an error for cleanup (R2 delete is idempotent).
  }
}

function cleanup(): void {
  for (const object of SEEDED_OBJECTS) r2Delete(object);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletion_r2_pending WHERE deletion_id IN (
  SELECT id FROM account_deletions WHERE subject_id IN (${sqlLit(A)}, ${sqlLit(B)}, ${sqlLit(O)}));
DELETE FROM account_deletions WHERE subject_id IN (${sqlLit(A)}, ${sqlLit(B)}, ${sqlLit(O)});
DELETE FROM project_document_uploads WHERE user_id IN (${sqlLit(A)}, ${sqlLit(B)});
DELETE FROM user_datasheet_extractions WHERE id = ${sqlLit(UDE_A)};
DELETE FROM doc_versions WHERE id IN (${sqlLit(DV_A_UNSHARED)}, ${sqlLit(DV_A_SHARED)}, ${sqlLit(DV_O_SHARED)});
DELETE FROM doc_register WHERE id IN (${sqlLit(DR_A)}, ${sqlLit(DR_O)});
DELETE FROM project_contexts WHERE id IN (${sqlLit(PC_A)}, ${sqlLit(PC_B)}, ${sqlLit(PC_O)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OP)}, ${sqlLit(A)}, ${sqlLit(B)}, ${sqlLit(O)});
DELETE FROM organisations WHERE id IN (${sqlLit(P_A)}, ${sqlLit(P_B)}, ${sqlLit(P_O)});
DELETE FROM user_sessions WHERE user_id = ${sqlLit(OP)};
DELETE FROM users WHERE id IN (${sqlLit(OP)}, ${sqlLit(A)}, ${sqlLit(B)}, ${sqlLit(O)});`);
}

/** Seeds A (target), O (shared-reference owner), B (over-budget target) and the operator. */
function seed(): void {
  cleanup();
  const bRows = Array.from({ length: B_UPLOAD_COUNT }, (_, index) =>
    `(${sqlLit(`pdu_adprobe908-b-${index}`)}, ${sqlLit(B)}, 'file.pdf', 'pdf', ${sqlLit(B_UPLOAD_KEY(index))}, 18, ${sqlLit(PC_B)}, ${sqlLit(P_B)})`)
    .join(",\n    ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '908', 'active', 'ebatt', 'admin'),
  (${sqlLit(A)}, ${sqlLit(A_EMAIL)}, 'example.test', 'personal', 'Target', 'A', 'active', 'ebatt', 'user'),
  (${sqlLit(B)}, ${sqlLit(B_EMAIL)}, 'example.test', 'personal', 'Target', 'B', 'active', 'ebatt', 'user'),
  (${sqlLit(O)}, ${sqlLit(O_EMAIL)}, 'example.test', 'personal', 'Other', 'O', 'active', 'ebatt', 'user');

INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(P_A)}, ${sqlLit(`u-${A}`)}, 'personal', 'A Personal', ${sqlLit(A)}),
  (${sqlLit(P_B)}, ${sqlLit(`u-${B}`)}, 'personal', 'B Personal', ${sqlLit(B)}),
  (${sqlLit(P_O)}, ${sqlLit(`u-${O}`)}, 'personal', 'O Personal', ${sqlLit(O)});

INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
  (${sqlLit(A)}, ${sqlLit(P_A)}, 'owner', 'all', 1, 'signup'),
  (${sqlLit(B)}, ${sqlLit(P_B)}, 'owner', 'all', 1, 'signup'),
  (${sqlLit(O)}, ${sqlLit(P_O)}, 'owner', 'all', 1, 'signup');

INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES
  (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);

INSERT INTO project_contexts (id, user_id, name, org_id) VALUES
  (${sqlLit(PC_A)}, ${sqlLit(A)}, 'A sealed project', ${sqlLit(P_A)}),
  (${sqlLit(PC_B)}, ${sqlLit(B)}, 'B sealed project', ${sqlLit(P_B)}),
  (${sqlLit(PC_O)}, ${sqlLit(O)}, 'O project', ${sqlLit(P_O)});

INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id, org_id)
VALUES (${sqlLit(DR_A)}, ${sqlLit(PC_A)}, 'AD-908-A', 'A doc', 'TECHNICAL_DOCS', ${sqlLit(A)}, ${sqlLit(P_A)});
INSERT INTO doc_versions (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES
  (${sqlLit(DV_A_UNSHARED)}, ${sqlLit(DR_A)}, 1, ${sqlLit(SHA_UNSHARED)}, ${sqlLit(UNSHARED_KEY)}, ${objectBytes(UNSHARED_KEY).length}, 'unshared.bin', 'pdf', ${sqlLit(A)}),
  (${sqlLit(DV_A_SHARED)}, ${sqlLit(DR_A)}, 2, ${sqlLit(SHA_SHARED)}, ${sqlLit(SHARED_KEY)}, ${objectBytes(SHARED_KEY).length}, 'shared.bin', 'pdf', ${sqlLit(A)});
INSERT INTO project_document_uploads
  (id, user_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
VALUES (${sqlLit(PDU_A)}, ${sqlLit(A)}, 'upload.pdf', 'pdf', ${sqlLit(UPLOAD_KEY)}, ${objectBytes(UPLOAD_KEY).length}, ${sqlLit(PC_A)}, ${sqlLit(P_A)});
INSERT INTO user_datasheet_extractions (id, user_id, filename, r2_key)
VALUES (${sqlLit(UDE_A)}, ${sqlLit(A)}, 'datasheet.pdf', ${sqlLit(DATASHEET_KEY)});

INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id, org_id)
VALUES (${sqlLit(DR_O)}, ${sqlLit(PC_O)}, 'AD-908-O', 'O doc', 'TECHNICAL_DOCS', ${sqlLit(O)}, ${sqlLit(P_O)});
INSERT INTO doc_versions (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES (${sqlLit(DV_O_SHARED)}, ${sqlLit(DR_O)}, 1, ${sqlLit(SHA_SHARED)}, ${sqlLit(SHARED_KEY)}, ${objectBytes(SHARED_KEY).length}, 'shared.bin', 'pdf', ${sqlLit(O)});

INSERT INTO project_document_uploads
  (id, user_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
VALUES
    ${bRows};`);
}

function seedR2(): void {
  for (const object of SEEDED_OBJECTS) r2Put(object);
}

async function setupLeg(): Promise<LegVerdict> {
  const host = localHostProblem();
  if (host) return host;
  const missing = preflight();
  if (missing) return missing;
  seed();
  seedR2();
  for (const object of SEEDED_OBJECTS) {
    if (r2Missing(object)) return `seeded object missing from ${object.bucket}`;
  }
  return null;
}

async function legA(): Promise<LegVerdict> {
  const res = await postJson(PREVIEW_PATH, OP_SESSION, { email: A_EMAIL }, PREVIEW_TIMEOUT_MS);
  if (res.status !== 200) return `A preview status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result?.token) return `A preview token=${String(result?.token)}`;
  const r2 = result.r2;
  if (r2 === null) return "A preview r2 is null";
  if (!r2.complete) return `A r2.complete=${String(r2.complete)}`;
  if (r2.files !== 6) return `A r2.files=${String(r2.files)}`;
  if (r2.bytes !== expectedPreviewBytes()) return `A r2.bytes=${String(r2.bytes)}`;
  if (r2.sharedKept !== 1) return `A r2.sharedKept=${String(r2.sharedKept)}`;
  if (r2.refused !== 0) return `A r2.refused=${String(r2.refused)}`;
  const docs = r2.buckets.find((bucket) => bucket.bucket === "PROJECT_DOCS");
  const datasheets = r2.buckets.find((bucket) => bucket.bucket === "DATASHEET_STORAGE");
  if (docs?.files !== 5) return `A PROJECT_DOCS.files=${String(docs?.files)}`;
  if (datasheets?.files !== 1) return `A DATASHEET_STORAGE.files=${String(datasheets?.files)}`;
  for (const leak of [A_EMAIL, "objects/", "project-docs/", "user-datasheets/", "staging/"]) {
    if (res.text.includes(leak)) return `A preview body carries ${JSON.stringify(leak)}`;
  }
  aPreview = result;
  return null;
}

async function legB(): Promise<LegVerdict> {
  const preview = aPreview;
  if (!preview) return "no A preview to inspect";
  const pending = Number(scalar(
    `SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ${sqlLit(preview.deletionId)}`,
  ) ?? 0);
  if (pending !== 0) return `preview wrote ${pending} pending row(s)`;
  for (const object of SEEDED_OBJECTS) {
    if (r2Missing(object)) return `preview removed a seeded object from ${object.bucket}`;
  }
  return null;
}

async function sweepUntilComplete(deletionId: string, sweeps: number): Promise<LegVerdict> {
  for (let attempt = 0; attempt < sweeps; attempt++) {
    const res = await postJson(SWEEP_PATH(deletionId), OP_SESSION, {}, PREVIEW_TIMEOUT_MS);
    if (res.status !== 200) return `sweep status ${res.status}: ${res.text.slice(0, 200)}`;
    const result = res.json?.result as SweepResult | undefined;
    if (result?.status === "complete" && result.r2Pending === 0) return null;
  }
  return "sweep did not complete";
}

async function legC(): Promise<LegVerdict> {
  const preview = aPreview;
  if (!preview?.token) return "no A preview to execute";
  const res = await postJson(EXECUTE_PATH(preview.deletionId), OP_SESSION, {
    token: preview.token, emailTyped: A_EMAIL,
  }, PREVIEW_TIMEOUT_MS);
  if (res.status !== 200) return `A execute status ${res.status}: ${res.text.slice(0, 300)}`;
  const executed = res.json?.result as ExecuteResult | undefined;
  if (!executed) return "A execute response has no result";

  if (executed.status !== "complete" || executed.r2Pending > 0) {
    // Shepherd amendment a1: EBATT-909's content hold parks an unshared object for 15 minutes.
    runSqlite(`UPDATE account_deletion_r2_pending
       SET created_at = datetime('now','-16 minutes')
     WHERE deletion_id = ${sqlLit(preview.deletionId)} AND kind = 'held'`);
    const swept = await sweepUntilComplete(preview.deletionId, 3);
    if (swept) return swept;
  }

  const row = runSqlite(
    `SELECT status FROM account_deletions WHERE id = ${sqlLit(preview.deletionId)}`,
  )[0];
  if (String(row?.status) !== "complete") return `A deletion status=${String(row?.status)}`;

  const gone: readonly R2Object[] = [
    { bucket: PROJECT_DOCS_BUCKET, key: UNSHARED_KEY },
    { bucket: PROJECT_DOCS_BUCKET, key: UPLOAD_KEY },
    { bucket: DATASHEET_BUCKET, key: DATASHEET_KEY },
    ...STAGING_KEYS.map((key) => ({ bucket: PROJECT_DOCS_BUCKET, key })),
  ];
  for (const object of gone) {
    if (!r2Missing(object)) return `object still present in ${object.bucket}`;
  }
  const held = { bucket: PROJECT_DOCS_BUCKET, key: HELD_KEY(preview.deletionId) };
  if (!r2Missing(held)) return "held content object remains";

  const shared = { bucket: PROJECT_DOCS_BUCKET, key: SHARED_KEY };
  if (r2Missing(shared)) return "shared content object was deleted";
  if (!r2Read(shared).equals(objectBytes(SHARED_KEY))) return "shared content object changed";
  return null;
}

async function legD(): Promise<LegVerdict> {
  const res = await postJson(PREVIEW_PATH, OP_SESSION, { email: B_EMAIL }, PREVIEW_TIMEOUT_MS);
  if (res.status !== 200) return `B preview status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result) return "B preview response has no result";
  const r2 = result.r2;
  if (r2 === null) return "B preview r2 is null";
  if (r2.complete !== false) return `B r2.complete=${String(r2.complete)}`;
  if (r2.files !== 0) return `B r2.files=${String(r2.files)}`;
  if (r2.bytes !== 0) return `B r2.bytes=${String(r2.bytes)}`;
  if (r2.refused !== 0) return `B r2.refused=${String(r2.refused)}`;
  const pending = Number(scalar(
    `SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ${sqlLit(result.deletionId)}`,
  ) ?? 0);
  return pending === 0 ? null : `B preview wrote ${pending} pending row(s)`;
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-preview-files.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }
  const host = localHostProblem();
  if (host) {
    console.error(`EBATT-908 refused before any SQL: ${host}`);
    process.exit(1);
  }
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-908 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      seedR2();
      for (const object of SEEDED_OBJECTS) {
        if (r2Missing(object)) throw new Error(`seeded object missing from ${object.bucket}`);
      }
      cleanup();
      console.log(
        `EBATT-908 seed check: seeded D1 and local R2, read back ${SEEDED_OBJECTS.length} objects, cleaned`,
      );
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-908 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  try {
    await probe.leg("908setup", setupLeg);
    await probe.leg("908a", legA);
    await probe.leg("908b", legB);
    await probe.leg("908c", legC);
    await probe.leg("908d", legD);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-908 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-908 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
