/**
 * EBATT-900 §8.A Runtime Acceptance — the R2 pending list, the sweep and the HTTP retry route.
 * Browser-free, same-origin, local-D1 and local-R2 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-r2-sweep.ts
 *   npx tsx scripts/verify-ad-r2-sweep.ts --seed-only   # preflight/seed/readback/cleanup, no preview
 *
 * The probe seeds only `adprobe900` rows through scripts/lib/local-d1-sqlite.ts and seeds local R2
 * through `wrangler r2 object … --local`, then deletes both in a finally. It refuses a non-local
 * BASE_URL before any SQL. RA-900a proves the preview answers a well-formed stored-file summary
 * (null on a pre-EBATT-908 build) and leaves the seeded objects in place; RA-900b/c/d prove
 * execute queues and sweeps every lane; RA-900e proves D-6 keeps a shared content object; RA-900f/g
 * prove a failed row is retryable through the route; RA-900h proves operator-only auth; RA-900i
 * proves the repeat is idempotent.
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
const MUTATION_TIMEOUT_MS = 120_000; // execute now includes the bounded R2 sweep
const R2_TIMEOUT_MS = 120_000;
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const WRANGLER_CONFIG = "wrangler.jsonc";

const PROJECT_DOCS_BUCKET = "ebatt-project-docs";
const DATASHEET_BUCKET = "ebatt-datasheets";
const WORKFLOW_BUCKET = "ebatt-workflow-outputs";

const OP = "adprobe900-op";
const OP_EMAIL = "adprobe900-op@example.test";
const OP_SESSION = "adprobe900-opsess";
const USER = "adprobe900-user";
const USER_EMAIL = "adprobe900-user@example.test";
const USER_SESSION = "adprobe900-usersess";
const A = "adprobe900-a";
const A_EMAIL = "adprobe900-a@example.test";
const B = "adprobe900-b";
const B_EMAIL = "adprobe900-b@example.test";
const O = "adprobe900-o";
const O_EMAIL = "adprobe900-o@example.test";

const P_A = `org_u_${A}`;
const P_B = `org_u_${B}`;
const P_O = `org_u_${O}`;
const PC_A = "pc_adprobe900-a";
const PC_O = "pc_adprobe900-o";
const DR_A = "dr_adprobe900-a";
const DR_O = "dr_adprobe900-o";
const DV_A_UNSHARED = "dv_adprobe900-a-unshared";
const DV_A_SHARED = "dv_adprobe900-a-shared";
const DV_O_SHARED = "dv_adprobe900-o-shared";
const PDU_A = "pdu_adprobe900-a";
const UDE_A = "ude_adprobe900-a";
const HS_A = "hs_adprobe900-a";

const SHA_UNSHARED = "a".repeat(64);
const SHA_SHARED = "b".repeat(64);
const UPLOAD_KEY = `project-docs/${A}/upload.pdf`;
const DATASHEET_KEY = `user-datasheets/${A}/datasheet.pdf`;
const SIMULATION_KEY = "simulations/sim_adprobe900.json.gz";
const UNSHARED_KEY = `objects/${SHA_UNSHARED}`;
const SHARED_KEY = `objects/${SHA_SHARED}`;
const RETRY_KEY = `project-docs/${B}/probe-retry.pdf`;
const RETRY_PENDING_ID = "adprobe900-pending-b";
const MISSING_DELETION = "ad_adprobe900_missing";

const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const EXECUTE_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/execute`;
const SWEEP_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/sweep`;

interface R2Object { bucket: string; key: string }

const SEEDED_OBJECTS: readonly R2Object[] = [
  { bucket: PROJECT_DOCS_BUCKET, key: UPLOAD_KEY },
  { bucket: DATASHEET_BUCKET, key: DATASHEET_KEY },
  { bucket: WORKFLOW_BUCKET, key: SIMULATION_KEY },
  { bucket: PROJECT_DOCS_BUCKET, key: UNSHARED_KEY },
  { bucket: PROJECT_DOCS_BUCKET, key: SHARED_KEY },
  { bucket: PROJECT_DOCS_BUCKET, key: RETRY_KEY },
];

const objectBytes = (key: string): Buffer => Buffer.from(`adprobe900:${key}`);
const SEEDED_BYTES = new Map(SEEDED_OBJECTS.map(({ key }) => [key, objectBytes(key)]));
const PREVIEW_OBJECT_KEYS = [UPLOAD_KEY, DATASHEET_KEY, SIMULATION_KEY, UNSHARED_KEY] as const;
const expectedPreviewBytes = (): number =>
  PREVIEW_OBJECT_KEYS.reduce((sum, key) => sum + (SEEDED_BYTES.get(key)?.length ?? 0), 0);

interface PreviewResult {
  deletionId: string;
  token: string | null;
  counts: { delete: number; scrub: number; keep: number };
  tables: Array<{ table: string; outcome: string; rows: number }>;
  r2: PreviewR2 | null;
}
interface PreviewR2 {
  files: number;
  bytes: number;
  sharedKept: number;
  refused: number;
  complete: boolean;
  buckets: Array<{ bucket: string; files: number; bytes: number; complete: boolean }>;
}

/** null is the pre-EBATT-908 shape; a present summary must be well formed. */
function r2Problem(r2: PreviewR2 | null): string | null {
  if (r2 === null) return null;
  if (!Number.isInteger(r2.files) || r2.files < 0) return `r2.files=${String(r2.files)}`;
  if (!Number.isInteger(r2.bytes) || r2.bytes < 0) return `r2.bytes=${String(r2.bytes)}`;
  if (!Number.isInteger(r2.sharedKept) || !Number.isInteger(r2.refused)) {
    return "r2 counts are not integers";
  }
  if (typeof r2.complete !== "boolean") return `r2.complete=${String(r2.complete)}`;
  if (!Array.isArray(r2.buckets)) return "r2.buckets is not an array";
  return null;
}
interface ExecuteResult {
  deletionId: string;
  status: string;
  counts: { delete: number; scrub: number; keep: number };
  r2Pending: number;
  alreadyExecuted: boolean;
}
interface SweepResult { status: string; r2Deleted: number; r2Pending: number }
interface Envelope<T> {
  success?: boolean;
  result?: T;
  error?: { type?: string; message?: string; details?: Record<string, unknown> };
}
interface Resp { status: number; text: string; json: Envelope<unknown> | null }

const probe = createProbe("EBATT-900");
let aPreview: PreviewResult | null = null;
let aHeldKey = "";
let bDeletionId = "";

const A_LITERAL = sqlLit(A);
const B_LITERAL = sqlLit(B);
const O_LITERAL = sqlLit(O);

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
    label: `EBATT-900 ${init.method ?? "GET"} ${path}`,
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

function errorReason(res: Resp): string {
  const details = res.json?.error?.details;
  return typeof details?.reason === "string" ? details.reason : "";
}

function rows(sql: string): Array<Record<string, unknown>> {
  return runSqlite(sql);
}

function scalar(sql: string): unknown {
  return rows(sql)[0]?.n;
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
      "project_document_uploads", "user_datasheet_extractions", "hybrid_simulations",
    ];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (rows("SELECT name FROM tenants WHERE id = 'ebatt'").length === 0) {
      return "local D1 lacks the ebatt tenant";
    }
    const operator = rows("SELECT kind FROM organisations WHERE id = 'org_ebatt'");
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
  const dir = mkdtempSync(join(tmpdir(), "ebatt-900-r2-"));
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
  const bytes = SEEDED_BYTES.get(object.key) ?? objectBytes(object.key);
  const dir = mkdtempSync(join(tmpdir(), "ebatt-900-r2-"));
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

/** Deletes every row this probe seeds, children before parents, plus its six R2 objects. */
function cleanup(): void {
  for (const object of SEEDED_OBJECTS) r2Delete(object);
  // Held keys are named only by the probe's own pending rows; read them before those go.
  const held = rows(`SELECT r2_key FROM account_deletion_r2_pending
     WHERE kind = 'held' AND deletion_id IN (
       SELECT id FROM account_deletions WHERE subject_id IN (${A_LITERAL}, ${B_LITERAL}, ${O_LITERAL}))`);
  for (const row of held) {
    r2Delete({ bucket: PROJECT_DOCS_BUCKET, key: String(row.r2_key) });
  }
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletion_r2_pending
 WHERE id = ${sqlLit(RETRY_PENDING_ID)}
    OR deletion_id IN (SELECT id FROM account_deletions WHERE subject_id IN (${A_LITERAL}, ${B_LITERAL}, ${O_LITERAL}));
DELETE FROM account_deletions WHERE subject_id IN (${A_LITERAL}, ${B_LITERAL}, ${O_LITERAL});
DELETE FROM user_datasheet_extractions WHERE id = ${sqlLit(UDE_A)};
DELETE FROM hybrid_simulations WHERE id = ${sqlLit(HS_A)};
DELETE FROM project_document_uploads WHERE id = ${sqlLit(PDU_A)};
DELETE FROM doc_versions WHERE id IN (
  ${sqlLit(DV_A_UNSHARED)}, ${sqlLit(DV_A_SHARED)}, ${sqlLit(DV_O_SHARED)});
DELETE FROM doc_register WHERE id IN (${sqlLit(DR_A)}, ${sqlLit(DR_O)});
DELETE FROM project_contexts WHERE id IN (${sqlLit(PC_A)}, ${sqlLit(PC_O)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OP)}, ${sqlLit(USER)}, ${A_LITERAL}, ${B_LITERAL}, ${O_LITERAL});
DELETE FROM organisations WHERE id IN (${sqlLit(P_A)}, ${sqlLit(P_B)}, ${sqlLit(P_O)});
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(OP)}, ${sqlLit(USER)}, ${A_LITERAL}, ${B_LITERAL}, ${O_LITERAL});
DELETE FROM users WHERE id IN (${sqlLit(OP)}, ${sqlLit(USER)}, ${A_LITERAL}, ${B_LITERAL}, ${O_LITERAL});`);
}

/** Seeds the two targets, the shared-reference account O, the operator and a plain user. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '900', 'active', 'ebatt', 'admin'),
  (${sqlLit(USER)}, ${sqlLit(USER_EMAIL)}, 'example.test', 'personal', 'RA', '900', 'active', 'ebatt', 'user'),
  (${A_LITERAL}, ${sqlLit(A_EMAIL)}, 'example.test', 'personal', 'Target', 'A', 'active', 'ebatt', 'user'),
  (${B_LITERAL}, ${sqlLit(B_EMAIL)}, 'example.test', 'personal', 'Target', 'B', 'active', 'ebatt', 'user'),
  (${O_LITERAL}, ${sqlLit(O_EMAIL)}, 'example.test', 'personal', 'Other', 'O', 'active', 'ebatt', 'user');

INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(P_A)}, ${sqlLit(`u-${A}`)}, 'personal', 'A Personal', ${A_LITERAL}),
  (${sqlLit(P_B)}, ${sqlLit(`u-${B}`)}, 'personal', 'B Personal', ${B_LITERAL}),
  (${sqlLit(P_O)}, ${sqlLit(`u-${O}`)}, 'personal', 'O Personal', ${O_LITERAL});

INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
  (${A_LITERAL}, ${sqlLit(P_A)}, 'owner', 'all', 1, 'signup'),
  (${B_LITERAL}, ${sqlLit(P_B)}, 'owner', 'all', 1, 'signup'),
  (${O_LITERAL}, ${sqlLit(P_O)}, 'owner', 'all', 1, 'signup');

INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES
  (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(USER_SESSION)}, ${sqlLit(USER)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);

INSERT INTO project_contexts (id, user_id, name, org_id) VALUES
  (${sqlLit(PC_A)}, ${A_LITERAL}, 'A sealed project', ${sqlLit(P_A)}),
  (${sqlLit(PC_O)}, ${O_LITERAL}, 'O project', ${sqlLit(P_O)});

INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id, org_id)
VALUES (${sqlLit(DR_A)}, ${sqlLit(PC_A)}, 'AD-900-A', 'A doc', 'TECHNICAL_DOCS', ${A_LITERAL}, ${sqlLit(P_A)});
INSERT INTO doc_versions (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES
  (${sqlLit(DV_A_UNSHARED)}, ${sqlLit(DR_A)}, 1, ${sqlLit(SHA_UNSHARED)}, ${sqlLit(UNSHARED_KEY)}, 18, 'unshared.bin', 'pdf', ${A_LITERAL}),
  (${sqlLit(DV_A_SHARED)}, ${sqlLit(DR_A)}, 2, ${sqlLit(SHA_SHARED)}, ${sqlLit(SHARED_KEY)}, 18, 'shared.bin', 'pdf', ${A_LITERAL});
INSERT INTO project_document_uploads
  (id, user_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
VALUES (${sqlLit(PDU_A)}, ${A_LITERAL}, 'upload.pdf', 'pdf', ${sqlLit(UPLOAD_KEY)}, 18, ${sqlLit(PC_A)}, ${sqlLit(P_A)});
INSERT INTO user_datasheet_extractions (id, user_id, filename, r2_key)
VALUES (${sqlLit(UDE_A)}, ${A_LITERAL}, 'datasheet.pdf', ${sqlLit(DATASHEET_KEY)});
INSERT INTO hybrid_simulations
  (id, user_id, project_context_id, org_id, topology, latitude, seed, input_json, r2_key)
VALUES (${sqlLit(HS_A)}, ${A_LITERAL}, ${sqlLit(PC_A)}, ${sqlLit(P_A)}, 1, 0, 1, '{}', ${sqlLit(SIMULATION_KEY)});

INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id, org_id)
VALUES (${sqlLit(DR_O)}, ${sqlLit(PC_O)}, 'AD-900-O', 'O doc', 'TECHNICAL_DOCS', ${O_LITERAL}, ${sqlLit(P_O)});
INSERT INTO doc_versions (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES (${sqlLit(DV_O_SHARED)}, ${sqlLit(DR_O)}, 1, ${sqlLit(SHA_SHARED)}, ${sqlLit(SHARED_KEY)}, 18, 'shared.bin', 'pdf', ${O_LITERAL});`);
}

/** Puts the six objects into local R2 and reads every one of them back. */
function seedR2(): void {
  for (const object of SEEDED_OBJECTS) r2Put(object);
}

/** All table row counts, so RA-900i can prove the repeat writes nothing. */
function snapshotCounts(): Map<string, number> {
  const names = rows(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).map((row) => String(row.name));
  const counts = new Map<string, number>();
  for (const name of names) {
    const quoted = `"${name.replace(/"/g, '""')}"`;
    counts.set(name, Number(scalar(`SELECT COUNT(*) AS n FROM ${quoted}`) ?? 0));
  }
  return counts;
}

function changedTables(before: Map<string, number>, after: Map<string, number>): string[] {
  const changed: string[] = [];
  for (const [table, count] of before) {
    if (after.get(table) !== count) changed.push(`${table} ${count}->${String(after.get(table))}`);
  }
  for (const [table, count] of after) {
    if (!before.has(table)) changed.push(`${table} new table with ${count} rows`);
  }
  return changed;
}

async function setupLeg(): Promise<LegVerdict> {
  const host = localHostProblem();
  if (host) return host;
  const missing = preflight();
  if (missing) return missing;
  seed();
  seedR2();
  return null;
}

async function legA(): Promise<LegVerdict> {
  const res = await postJson(PREVIEW_PATH, OP_SESSION, { email: A_EMAIL });
  if (res.status !== 200) return `A preview status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result?.token) return `A preview token=${String(result?.token)}`;
  const problem = r2Problem(result.r2);
  if (problem) return problem;
  if (result.r2 !== null) {
    if (!result.r2.complete) return `A preview r2.complete=${String(result.r2.complete)}`;
    if (result.r2.files !== 4) return `A preview r2.files=${String(result.r2.files)}`;
    if (result.r2.bytes !== expectedPreviewBytes()) {
      return `A preview r2.bytes=${String(result.r2.bytes)}`;
    }
    if (result.r2.sharedKept !== 1) return `A preview r2.sharedKept=${String(result.r2.sharedKept)}`;
    if (result.r2.refused !== 0) return `A preview r2.refused=${String(result.r2.refused)}`;
  }
  const total = result.counts.delete + result.counts.scrub + result.counts.keep;
  if (total <= 0) return `A preview counts are zero: ${JSON.stringify(result.counts)}`;
  aPreview = result;

  // The preview makes no R2 call: every seeded object must still be present after it.
  for (const object of SEEDED_OBJECTS) {
    if (r2Missing(object)) return `A preview removed a seeded object (${object.bucket})`;
  }
  return null;
}

async function legB(): Promise<LegVerdict> {
  const preview = aPreview;
  if (!preview?.token) return "no A preview to execute";
  const res = await postJson(EXECUTE_PATH(preview.deletionId), OP_SESSION, {
    token: preview.token, emailTyped: A_EMAIL,
  }, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `A execute status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as ExecuteResult | undefined;
  if (!result) return "A execute response has no result";
  if (result.status !== "d1_done") return `A result.status=${result.status}`;
  if (result.r2Pending < 1) return `A result.r2Pending=${String(result.r2Pending)}`;
  if (result.alreadyExecuted !== false) return `A alreadyExecuted=${String(result.alreadyExecuted)}`;
  if (JSON.stringify(result.counts) !== JSON.stringify(preview.counts)) {
    return `A counts ${JSON.stringify(result.counts)} != preview ${JSON.stringify(preview.counts)}`;
  }
  const kinds = rows(`SELECT kind FROM account_deletion_r2_pending
    WHERE deletion_id = ${sqlLit(preview.deletionId)}`);
  if (kinds.length !== 1) return `A deletion has ${kinds.length} pending rows, expected 1 held`;
  if (kinds[0].kind !== "held") return `A pending kind=${String(kinds[0].kind)}`;
  aHeldKey = `held-content/${preview.deletionId}/${SHA_UNSHARED}`;
  return null;
}

async function legC(): Promise<LegVerdict> {
  const preview = aPreview;
  if (!preview) return "no A preview";
  const user = rows(`SELECT account_status FROM users WHERE id = ${A_LITERAL}`)[0];
  if (String(user?.account_status) !== "deleted") return `A account_status=${String(user?.account_status)}`;
  const gone: ReadonlyArray<{ table: string; where: string }> = [
    { table: "project_contexts", where: `id = ${sqlLit(PC_A)}` },
    { table: "doc_register", where: `id = ${sqlLit(DR_A)}` },
    { table: "doc_versions", where: `id IN (${sqlLit(DV_A_UNSHARED)}, ${sqlLit(DV_A_SHARED)})` },
    { table: "project_document_uploads", where: `id = ${sqlLit(PDU_A)}` },
    { table: "user_datasheet_extractions", where: `id = ${sqlLit(UDE_A)}` },
    { table: "hybrid_simulations", where: `id = ${sqlLit(HS_A)}` },
  ];
  for (const check of gone) {
    const n = Number(scalar(`SELECT COUNT(*) AS n FROM ${check.table} WHERE ${check.where}`) ?? 0);
    if (n !== 0) return `${check.table} still has ${n} row(s)`;
  }
  const heldKey = aHeldKey || `held-content/${preview.deletionId}/${SHA_UNSHARED}`;
  const live: R2Object = { bucket: PROJECT_DOCS_BUCKET, key: UNSHARED_KEY };
  if (!r2Missing(live)) return "A live content object is still present";
  const held: R2Object = { bucket: PROJECT_DOCS_BUCKET, key: heldKey };
  if (r2Missing(held)) return "A held content object is absent";
  const got = r2Read(held);
  const want = SEEDED_BYTES.get(UNSHARED_KEY) ?? objectBytes(UNSHARED_KEY);
  if (!got.equals(want)) return `held content object changed (${got.byteLength} bytes)`;
  return null;
}

async function legD(): Promise<LegVerdict> {
  const gone: readonly R2Object[] = [
    { bucket: PROJECT_DOCS_BUCKET, key: UPLOAD_KEY },
    { bucket: DATASHEET_BUCKET, key: DATASHEET_KEY },
    { bucket: WORKFLOW_BUCKET, key: SIMULATION_KEY },
    { bucket: PROJECT_DOCS_BUCKET, key: UNSHARED_KEY },
  ];
  for (const object of gone) {
    if (!r2Missing(object)) return `object still present in ${object.bucket}`;
  }
  return null;
}

async function legE(): Promise<LegVerdict> {
  const object: R2Object = { bucket: PROJECT_DOCS_BUCKET, key: SHARED_KEY };
  if (r2Missing(object)) return "shared content object was deleted";
  const got = r2Read(object);
  const want = SEEDED_BYTES.get(SHARED_KEY) ?? objectBytes(SHARED_KEY);
  if (!got.equals(want)) return `shared content object changed (${got.byteLength} bytes)`;
  const row = rows(
    `SELECT sha256, r2_key FROM doc_versions WHERE id = ${sqlLit(DV_O_SHARED)}`,
  )[0];
  if (row === undefined) return "O doc_versions row was removed";
  if (row.sha256 !== SHA_SHARED || row.r2_key !== SHARED_KEY) return "O doc_versions row changed";
  return null;
}

async function legF(): Promise<LegVerdict> {
  const preview = await postJson(PREVIEW_PATH, OP_SESSION, { email: B_EMAIL });
  if (preview.status !== 200) return `B preview status ${preview.status}: ${preview.text.slice(0, 200)}`;
  const result = preview.json?.result as PreviewResult | undefined;
  if (!result?.token) return `B preview token=${String(result?.token)}`;
  bDeletionId = result.deletionId;

  const early = await postJson(SWEEP_PATH(bDeletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (early.status !== 409) return `sweep B before execute status ${early.status}, expected 409`;
  if (errorReason(early) !== "not_executed") {
    return `sweep B before execute reason=${JSON.stringify(errorReason(early))}`;
  }

  runSqlite(`INSERT INTO account_deletion_r2_pending
    (id, deletion_id, bucket, r2_key, kind)
    VALUES (${sqlLit(RETRY_PENDING_ID)}, ${sqlLit(bDeletionId)}, 'PROJECT_DOCS_UNKNOWN',
            ${sqlLit(RETRY_KEY)}, 'key')`);

  const res = await postJson(EXECUTE_PATH(bDeletionId), OP_SESSION, {
    token: result.token, emailTyped: B_EMAIL,
  }, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `B execute status ${res.status}: ${res.text.slice(0, 300)}`;
  const executed = res.json?.result as ExecuteResult | undefined;
  if (!executed) return "B execute response has no result";
  if (executed.status !== "d1_done") return `B status=${executed.status}`;
  if (executed.r2Pending !== 1) return `B r2Pending=${String(executed.r2Pending)}`;

  const first = rows(`SELECT attempts, last_error FROM account_deletion_r2_pending
    WHERE id = ${sqlLit(RETRY_PENDING_ID)}`)[0];
  if (Number(first?.attempts) < 1) return `B attempts=${String(first?.attempts)}`;
  if (first?.last_error === null || first?.last_error === undefined) return "B last_error is NULL";

  const repeat = await postJson(SWEEP_PATH(bDeletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (repeat.status !== 200) return `repeat sweep B status ${repeat.status}`;
  const repeated = repeat.json?.result as SweepResult | undefined;
  if (repeated?.r2Pending !== 1) return `repeat sweep B r2Pending=${String(repeated?.r2Pending)}`;
  const second = rows(`SELECT attempts FROM account_deletion_r2_pending
    WHERE id = ${sqlLit(RETRY_PENDING_ID)}`)[0];
  if (Number(second?.attempts) <= Number(first?.attempts)) {
    return `repeat sweep B attempts did not increase (${String(second?.attempts)})`;
  }
  return null;
}

async function legG(): Promise<LegVerdict> {
  if (bDeletionId === "") return "no B deletion to retry";
  runSqlite(`UPDATE account_deletion_r2_pending SET bucket = 'PROJECT_DOCS'
    WHERE id = ${sqlLit(RETRY_PENDING_ID)}`);

  const res = await postJson(SWEEP_PATH(bDeletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `retry sweep B status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as SweepResult | undefined;
  if (result?.status !== "complete") return `retry sweep B status=${String(result?.status)}`;
  if (result.r2Deleted !== 1) return `retry sweep B r2Deleted=${String(result.r2Deleted)}`;
  if (result.r2Pending !== 0) return `retry sweep B r2Pending=${String(result.r2Pending)}`;
  if (!r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: RETRY_KEY })) return "retry object still present";
  const deletion = rows(
    `SELECT status FROM account_deletions WHERE id = ${sqlLit(bDeletionId)}`,
  )[0];
  return String(deletion?.status) === "complete" ? null : `B deletion status=${String(deletion?.status)}`;
}

async function legH(): Promise<LegVerdict> {
  const none = await postJson(SWEEP_PATH(MISSING_DELETION), null, {}, MUTATION_TIMEOUT_MS);
  if (none.status !== 401) return `no-cookie sweep status ${none.status}, expected 401`;
  if (none.json?.error?.type !== "authentication_error") {
    return `no-cookie error.type=${String(none.json?.error?.type)}`;
  }

  const plain = await postJson(SWEEP_PATH(MISSING_DELETION), USER_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (plain.status !== 403) return `plain-user sweep status ${plain.status}, expected 403`;
  if (plain.json?.error?.type !== "authorization_error") {
    return `plain-user error.type=${String(plain.json?.error?.type)}`;
  }

  const missing = await postJson(SWEEP_PATH(MISSING_DELETION), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (missing.status !== 404) return `unknown-id sweep status ${missing.status}, expected 404`;
  if (errorReason(missing) !== "not_found") {
    return `unknown-id reason=${JSON.stringify(errorReason(missing))}`;
  }
  const body = JSON.stringify(missing.json);
  return body.includes("@") || body.includes("project-docs/") || body.includes(A)
    ? "unknown-id body carries a key, an email or a user id"
    : null;
}

async function legI(): Promise<LegVerdict> {
  const preview = aPreview;
  if (!preview) return "no A preview";
  const before = snapshotCounts();
  const res = await postJson(SWEEP_PATH(preview.deletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `repeat sweep A status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as SweepResult | undefined;
  if (result?.status !== "d1_done") return `repeat sweep A status=${String(result?.status)}`;
  if (result.r2Deleted !== 0) return `repeat sweep A r2Deleted=${String(result.r2Deleted)}`;
  if (result.r2Pending < 1) return `repeat sweep A r2Pending=${String(result.r2Pending)}`;
  const changed = changedTables(before, snapshotCounts());
  if (changed.length !== 0) return `not-yet-due repeat sweep A wrote rows: ${changed.join(", ")}`;
  const heldKey = aHeldKey || `held-content/${preview.deletionId}/${SHA_UNSHARED}`;
  if (r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: heldKey })) {
    return "not-yet-due repeat sweep removed the held key";
  }

  runSqlite(`UPDATE account_deletion_r2_pending
    SET created_at = datetime('now','-16 minutes')
    WHERE deletion_id = ${sqlLit(preview.deletionId)} AND kind = 'held'`);
  const release = await postJson(SWEEP_PATH(preview.deletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (release.status !== 200) return `release sweep A status ${release.status}: ${release.text.slice(0, 300)}`;
  const released = release.json?.result as SweepResult | undefined;
  if (released?.status !== "complete") return `release sweep A status=${String(released?.status)}`;
  if (released.r2Deleted !== 1) return `release sweep A r2Deleted=${String(released.r2Deleted)}`;
  if (released.r2Pending !== 0) return `release sweep A r2Pending=${String(released.r2Pending)}`;
  if (!r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: heldKey })) return "held key survived release";
  if (!r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: UNSHARED_KEY })) {
    return "objects/<hA> was restored despite no reference";
  }
  const deletion = rows(
    `SELECT status, completed_at FROM account_deletions WHERE id = ${sqlLit(preview.deletionId)}`,
  )[0];
  if (String(deletion?.status) !== "complete") return `A deletion status=${String(deletion?.status)}`;
  if (deletion?.completed_at === null || deletion?.completed_at === undefined) {
    return "A deletion completed_at is NULL";
  }
  return null;
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-r2-sweep.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }
  const host = localHostProblem();
  if (host) {
    console.error(`EBATT-900 refused before any SQL: ${host}`);
    process.exit(1);
  }
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-900 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      seedR2();
      cleanup();
      console.log("EBATT-900 seed check: seeded D1 and local R2, read back six objects, cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-900 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  try {
    await probe.leg("900setup", setupLeg);
    await probe.leg("900a", legA);
    await probe.leg("900b", legB);
    await probe.leg("900c", legC);
    await probe.leg("900d", legD);
    await probe.leg("900e", legE);
    await probe.leg("900f", legF);
    await probe.leg("900g", legG);
    await probe.leg("900h", legH);
    await probe.leg("900i", legI);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-900 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-900 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
