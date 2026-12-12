/**
 * EBATT-909 §8.A Runtime Acceptance — the reversible content hold.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-content-hold.ts
 *   npx tsx scripts/verify-ad-content-hold.ts --seed-only   # preflight/seed/readback/cleanup
 *
 * The probe seeds only `adprobe909` rows through scripts/lib/local-d1-sqlite.ts and seeds local R2
 * through `wrangler r2 object … --local`, then deletes both in a finally. It refuses a non-local
 * BASE_URL before any SQL. `h` is the SHA-256 of the exact seeded bytes, so a restored object's
 * hash can be compared to the key that named it. 909a proves execute moves an unshared content
 * object to the hold; 909b proves the due filter releases nothing before the hold ends; 909c
 * proves a reference that reappears during the hold restores the object byte-identically; 909d
 * proves a forged cross-deletion held key is refused without touching R2; 909e proves a due held
 * row with no reference is discarded; 909f proves cleanup removed every seeded row and key.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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

const OP = "adprobe909-op";
const OP_EMAIL = "adprobe909-op@example.test";
const OP_SESSION = "adprobe909-opsess";
const A = "adprobe909-a";
const A_EMAIL = "adprobe909-a@example.test";
const B = "adprobe909-b";
const B_EMAIL = "adprobe909-b@example.test";
const R = "adprobe909-r";
const R_EMAIL = "adprobe909-r@example.test";

const P_A = `org_u_${A}`;
const P_B = `org_u_${B}`;
const P_R = `org_u_${R}`;
const PC_A = "pc_adprobe909-a";
const PC_B = "pc_adprobe909-b";
const PC_R = "pc_adprobe909-r";
const DR_A = "dr_adprobe909-a";
const DR_B = "dr_adprobe909-b";
const DR_R = "dr_adprobe909-r";
const DV_A = "dv_adprobe909-a";
const DV_B = "dv_adprobe909-b";
const DV_R_RACED = "dv_adprobe909-r-raced";
const FORGED_PENDING_ID = "adprobe909-forged-b";

const A_BYTES = Buffer.from("adprobe909:target-a-content");
const B_BYTES = Buffer.from("adprobe909:target-b-content");
const H_A = createHash("sha256").update(A_BYTES).digest("hex");
const H_B = createHash("sha256").update(B_BYTES).digest("hex");
const OBJECT_A = { bucket: PROJECT_DOCS_BUCKET, key: `objects/${H_A}` };
const OBJECT_B = { bucket: PROJECT_DOCS_BUCKET, key: `objects/${H_B}` };
const CONTENT_BYTES = new Map<string, Buffer>([[OBJECT_A.key, A_BYTES], [OBJECT_B.key, B_BYTES]]);

const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const EXECUTE_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/execute`;
const SWEEP_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/sweep`;

interface R2Object { bucket: string; key: string }

interface PreviewResult {
  deletionId: string;
  token: string | null;
  counts: { delete: number; scrub: number; keep: number };
  r2: null;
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

const probe = createProbe("EBATT-909");
let aDeletionId = "";
let bDeletionId = "";
let aHeldKey = "";
let bHeldKey = "";

const A_LITERAL = sqlLit(A);
const B_LITERAL = sqlLit(B);
const R_LITERAL = sqlLit(R);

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
    label: `EBATT-909 ${init.method ?? "GET"} ${path}`,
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
  const dir = mkdtempSync(join(tmpdir(), "ebatt-909-r2-"));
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

/** Writes exact bytes to local R2 and reads them back, so the seed itself is proved. */
function r2Put(object: R2Object): void {
  const bytes = CONTENT_BYTES.get(object.key);
  if (bytes === undefined) throw new Error(`no seeded bytes for ${object.bucket}/${object.key}`);
  const dir = mkdtempSync(join(tmpdir(), "ebatt-909-r2-"));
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

/** Deletes every row this probe seeds, children before parents, plus its live and held keys. */
function cleanup(): void {
  r2Delete(OBJECT_A);
  r2Delete(OBJECT_B);
  // Held keys are named only by the probe's own pending rows; read them before those go.
  const held = rows(`SELECT r2_key FROM account_deletion_r2_pending
     WHERE kind = 'held' AND deletion_id IN (
       SELECT id FROM account_deletions WHERE subject_id IN (${A_LITERAL}, ${B_LITERAL}))`);
  for (const row of held) {
    r2Delete({ bucket: PROJECT_DOCS_BUCKET, key: String(row.r2_key) });
  }
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletion_r2_pending
 WHERE id = ${sqlLit(FORGED_PENDING_ID)}
    OR deletion_id IN (SELECT id FROM account_deletions WHERE subject_id IN (${A_LITERAL}, ${B_LITERAL}));
DELETE FROM account_deletions WHERE subject_id IN (${A_LITERAL}, ${B_LITERAL});
DELETE FROM doc_versions WHERE id IN (${sqlLit(DV_A)}, ${sqlLit(DV_B)}, ${sqlLit(DV_R_RACED)});
DELETE FROM doc_register WHERE id IN (${sqlLit(DR_A)}, ${sqlLit(DR_B)}, ${sqlLit(DR_R)});
DELETE FROM project_contexts WHERE id IN (${sqlLit(PC_A)}, ${sqlLit(PC_B)}, ${sqlLit(PC_R)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OP)}, ${A_LITERAL}, ${B_LITERAL}, ${R_LITERAL});
DELETE FROM organisations WHERE id IN (${sqlLit(P_A)}, ${sqlLit(P_B)}, ${sqlLit(P_R)});
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(OP)}, ${A_LITERAL}, ${B_LITERAL}, ${R_LITERAL});
DELETE FROM users WHERE id IN (${sqlLit(OP)}, ${A_LITERAL}, ${B_LITERAL}, ${R_LITERAL});`);
}

/** Seeds the operator, the two targets, the racing account R and both content references. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '909', 'active', 'ebatt', 'admin'),
  (${A_LITERAL}, ${sqlLit(A_EMAIL)}, 'example.test', 'personal', 'Target', 'A', 'active', 'ebatt', 'user'),
  (${B_LITERAL}, ${sqlLit(B_EMAIL)}, 'example.test', 'personal', 'Target', 'B', 'active', 'ebatt', 'user'),
  (${R_LITERAL}, ${sqlLit(R_EMAIL)}, 'example.test', 'personal', 'Racer', 'R', 'active', 'ebatt', 'user');

INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(P_A)}, ${sqlLit(`u-${A}`)}, 'personal', 'A Personal', ${A_LITERAL}),
  (${sqlLit(P_B)}, ${sqlLit(`u-${B}`)}, 'personal', 'B Personal', ${B_LITERAL}),
  (${sqlLit(P_R)}, ${sqlLit(`u-${R}`)}, 'personal', 'R Personal', ${R_LITERAL});

INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
  (${A_LITERAL}, ${sqlLit(P_A)}, 'owner', 'all', 1, 'signup'),
  (${B_LITERAL}, ${sqlLit(P_B)}, 'owner', 'all', 1, 'signup'),
  (${R_LITERAL}, ${sqlLit(P_R)}, 'owner', 'all', 1, 'signup');

INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES
  (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);

INSERT INTO project_contexts (id, user_id, name, org_id) VALUES
  (${sqlLit(PC_A)}, ${A_LITERAL}, 'A sealed project', ${sqlLit(P_A)}),
  (${sqlLit(PC_B)}, ${B_LITERAL}, 'B sealed project', ${sqlLit(P_B)}),
  (${sqlLit(PC_R)}, ${R_LITERAL}, 'R project', ${sqlLit(P_R)});

INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id, org_id)
VALUES
  (${sqlLit(DR_A)}, ${sqlLit(PC_A)}, 'AD-909-A', 'A doc', 'TECHNICAL_DOCS', ${A_LITERAL}, ${sqlLit(P_A)}),
  (${sqlLit(DR_B)}, ${sqlLit(PC_B)}, 'AD-909-B', 'B doc', 'TECHNICAL_DOCS', ${B_LITERAL}, ${sqlLit(P_B)}),
  (${sqlLit(DR_R)}, ${sqlLit(PC_R)}, 'AD-909-R', 'R doc', 'TECHNICAL_DOCS', ${R_LITERAL}, ${sqlLit(P_R)});

INSERT INTO doc_versions (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES
  (${sqlLit(DV_A)}, ${sqlLit(DR_A)}, 1, ${sqlLit(H_A)}, ${sqlLit(OBJECT_A.key)}, ${A_BYTES.byteLength}, 'a.bin', 'pdf', ${A_LITERAL}),
  (${sqlLit(DV_B)}, ${sqlLit(DR_B)}, 1, ${sqlLit(H_B)}, ${sqlLit(OBJECT_B.key)}, ${B_BYTES.byteLength}, 'b.bin', 'pdf', ${B_LITERAL});`);
}

/** Puts both live content objects into local R2 and reads each one back. */
function seedR2(): void {
  r2Put(OBJECT_A);
  r2Put(OBJECT_B);
}

/** All table row counts, so 909b can prove a not-yet-due sweep writes nothing. */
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

function pendingHeldCount(deletionId: string): number {
  return Number(scalar(
    `SELECT COUNT(*) AS n FROM account_deletion_r2_pending
      WHERE deletion_id = ${sqlLit(deletionId)} AND kind = 'held'`,
  ) ?? 0);
}

function pendingCountFor(deletionId: string): number {
  return Number(scalar(
    `SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ${sqlLit(deletionId)}`,
  ) ?? 0);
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
  const preview = await postJson(PREVIEW_PATH, OP_SESSION, { email: A_EMAIL });
  if (preview.status !== 200) return `A preview status ${preview.status}: ${preview.text.slice(0, 200)}`;
  const result = preview.json?.result as PreviewResult | undefined;
  if (!result?.token) return `A preview token=${String(result?.token)}`;
  aDeletionId = result.deletionId;

  const res = await postJson(EXECUTE_PATH(aDeletionId), OP_SESSION, {
    token: result.token, emailTyped: A_EMAIL,
  }, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `A execute status ${res.status}: ${res.text.slice(0, 300)}`;
  const executed = res.json?.result as ExecuteResult | undefined;
  if (!executed) return "A execute response has no result";
  if (executed.status !== "d1_done") return `A status=${executed.status}`;
  if (executed.r2Pending < 1) return `A r2Pending=${String(executed.r2Pending)}`;

  if (!r2Missing(OBJECT_A)) return "A live content object is still present";
  aHeldKey = `held-content/${aDeletionId}/${H_A}`;
  const held: R2Object = { bucket: PROJECT_DOCS_BUCKET, key: aHeldKey };
  if (r2Missing(held)) return "A held content object is absent";
  const got = r2Read(held);
  if (!got.equals(A_BYTES)) return `held content object changed (${got.byteLength} bytes)`;
  if (pendingHeldCount(aDeletionId) < 1) return "A deletion has no held pending row";
  const content = Number(scalar(
    `SELECT COUNT(*) AS n FROM account_deletion_r2_pending
      WHERE deletion_id = ${sqlLit(aDeletionId)} AND kind = 'content'`,
  ) ?? 0);
  return content === 0 ? null : `A deletion still has ${content} content row(s)`;
}

async function legB(): Promise<LegVerdict> {
  if (aDeletionId === "") return "no A deletion to repeat";
  const before = snapshotCounts();
  const res = await postJson(SWEEP_PATH(aDeletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `immediate sweep A status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as SweepResult | undefined;
  if (result?.status !== "d1_done") return `immediate sweep A status=${String(result?.status)}`;
  if (result.r2Deleted !== 0) return `immediate sweep A r2Deleted=${String(result.r2Deleted)}`;
  if (result.r2Pending < 1) return `immediate sweep A r2Pending=${String(result.r2Pending)}`;
  const changed = changedTables(before, snapshotCounts());
  if (changed.length !== 0) return `not-yet-due sweep A wrote rows: ${changed.join(", ")}`;
  if (aHeldKey === "" || r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: aHeldKey })) {
    return "immediate sweep removed the held key";
  }
  return null;
}

async function legC(): Promise<LegVerdict> {
  if (aDeletionId === "") return "no A deletion to restore";
  runSqlite(`INSERT INTO doc_versions
      (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
    VALUES (${sqlLit(DV_R_RACED)}, ${sqlLit(DR_R)}, 1, ${sqlLit(H_A)}, ${sqlLit(OBJECT_A.key)},
            ${A_BYTES.byteLength}, 'raced.bin', 'pdf', ${R_LITERAL})`);
  runSqlite(`UPDATE account_deletion_r2_pending
      SET created_at = datetime('now','-16 minutes')
    WHERE deletion_id = ${sqlLit(aDeletionId)} AND kind = 'held'`);

  const res = await postJson(SWEEP_PATH(aDeletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `restore sweep A status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as SweepResult | undefined;
  if (result?.status !== "complete") return `restore sweep A status=${String(result?.status)}`;
  if (result.r2Deleted !== 1) return `restore sweep A r2Deleted=${String(result.r2Deleted)}`;
  if (result.r2Pending !== 0) return `restore sweep A r2Pending=${String(result.r2Pending)}`;
  if (r2Missing(OBJECT_A)) return "objects/<hA> was not restored";
  const restored = r2Read(OBJECT_A);
  const hash = createHash("sha256").update(restored).digest("hex");
  if (hash !== H_A) return `restored bytes hash ${hash} != ${H_A}`;
  if (aHeldKey === "" || !r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: aHeldKey })) {
    return "held key survived the restore";
  }
  const pending = pendingCountFor(aDeletionId);
  return pending === 0 ? null : `A queue still has ${pending} row(s)`;
}

async function legD(): Promise<LegVerdict> {
  if (aDeletionId === "") return "no A deletion to forge against";
  const preview = await postJson(PREVIEW_PATH, OP_SESSION, { email: B_EMAIL });
  if (preview.status !== 200) return `B preview status ${preview.status}: ${preview.text.slice(0, 200)}`;
  const result = preview.json?.result as PreviewResult | undefined;
  if (!result?.token) return `B preview token=${String(result?.token)}`;
  bDeletionId = result.deletionId;

  const res = await postJson(EXECUTE_PATH(bDeletionId), OP_SESSION, {
    token: result.token, emailTyped: B_EMAIL,
  }, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `B execute status ${res.status}: ${res.text.slice(0, 300)}`;
  const executed = res.json?.result as ExecuteResult | undefined;
  if (!executed) return "B execute response has no result";
  if (executed.status !== "d1_done") return `B status=${executed.status}`;
  if (executed.r2Pending < 1) return `B r2Pending=${String(executed.r2Pending)}`;
  if (!r2Missing(OBJECT_B)) return "B live content object is still present";
  bHeldKey = `held-content/${bDeletionId}/${H_B}`;
  if (r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: bHeldKey })) {
    return "B held content object is absent";
  }

  const forgedKey = `held-content/${aDeletionId}/${H_B}`;
  runSqlite(`INSERT INTO account_deletion_r2_pending
      (id, deletion_id, bucket, r2_key, kind, created_at)
    VALUES (${sqlLit(FORGED_PENDING_ID)}, ${sqlLit(bDeletionId)}, 'PROJECT_DOCS',
            ${sqlLit(forgedKey)}, 'held', datetime('now','-16 minutes'))`);
  const swept = await postJson(SWEEP_PATH(bDeletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (swept.status !== 200) return `forged sweep B status ${swept.status}: ${swept.text.slice(0, 300)}`;
  const sweepResult = swept.json?.result as SweepResult | undefined;
  if (sweepResult?.status !== "d1_done") return `forged sweep B status=${String(sweepResult?.status)}`;

  const forged = rows(`SELECT attempts, last_error FROM account_deletion_r2_pending
    WHERE id = ${sqlLit(FORGED_PENDING_ID)}`)[0];
  if (forged === undefined) return "forged held row was removed instead of refused";
  if (Number(forged.attempts) < 1) return `forged attempts=${String(forged.attempts)}`;
  if (String(forged.last_error) !== "key_shape_refused") {
    return `forged last_error=${String(forged.last_error)}`;
  }
  if (!r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: forgedKey })) {
    return "forged held key reached R2";
  }
  if (r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: bHeldKey })) {
    return "not-yet-due B held key was touched";
  }
  if (!r2Missing(OBJECT_B)) return "not-yet-due B live key was touched";
  runSqlite(`DELETE FROM account_deletion_r2_pending WHERE id = ${sqlLit(FORGED_PENDING_ID)}`);
  return pendingHeldCount(bDeletionId) >= 1 ? null : "B lost its real held row";
}

async function legE(): Promise<LegVerdict> {
  if (bDeletionId === "") return "no B deletion to release";
  runSqlite(`UPDATE account_deletion_r2_pending
      SET created_at = datetime('now','-16 minutes')
    WHERE deletion_id = ${sqlLit(bDeletionId)} AND kind = 'held'`);
  const res = await postJson(SWEEP_PATH(bDeletionId), OP_SESSION, {}, MUTATION_TIMEOUT_MS);
  if (res.status !== 200) return `release sweep B status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as SweepResult | undefined;
  if (result?.status !== "complete") return `release sweep B status=${String(result?.status)}`;
  if (result.r2Deleted !== 1) return `release sweep B r2Deleted=${String(result.r2Deleted)}`;
  if (result.r2Pending !== 0) return `release sweep B r2Pending=${String(result.r2Pending)}`;
  if (!r2Missing(OBJECT_B)) return "objects/<hB> was restored despite no reference";
  if (bHeldKey === "" || !r2Missing({ bucket: PROJECT_DOCS_BUCKET, key: bHeldKey })) {
    return "held key survived the discard";
  }
  const pending = pendingCountFor(bDeletionId);
  return pending === 0 ? null : `B queue still has ${pending} row(s)`;
}

async function cleanupLeg(): Promise<LegVerdict> {
  cleanup();
  for (const object of [OBJECT_A, OBJECT_B]) {
    if (!r2Missing(object)) return `live key survived cleanup (${object.key.slice(0, 8)}…)`;
  }
  for (const key of [aHeldKey, bHeldKey]) {
    if (key !== "" && !r2Missing({ bucket: PROJECT_DOCS_BUCKET, key })) {
      return "held key survived cleanup";
    }
  }
  const users = Number(scalar(
    `SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(OP)}, ${A_LITERAL}, ${B_LITERAL}, ${R_LITERAL})`,
  ) ?? 0);
  if (users !== 0) return `${users} seeded user row(s) remain`;
  const deletions = Number(scalar(
    `SELECT COUNT(*) AS n FROM account_deletions WHERE subject_id IN (${A_LITERAL}, ${B_LITERAL})`,
  ) ?? 0);
  if (deletions !== 0) return `${deletions} account_deletions row(s) remain`;
  const versions = Number(scalar(
    `SELECT COUNT(*) AS n FROM doc_versions
      WHERE id IN (${sqlLit(DV_A)}, ${sqlLit(DV_B)}, ${sqlLit(DV_R_RACED)})`,
  ) ?? 0);
  if (versions !== 0) return `${versions} doc_versions row(s) remain`;
  const registers = Number(scalar(
    `SELECT COUNT(*) AS n FROM doc_register WHERE id IN (${sqlLit(DR_A)}, ${sqlLit(DR_B)}, ${sqlLit(DR_R)})`,
  ) ?? 0);
  if (registers !== 0) return `${registers} doc_register row(s) remain`;
  const projects = Number(scalar(
    `SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${sqlLit(PC_A)}, ${sqlLit(PC_B)}, ${sqlLit(PC_R)})`,
  ) ?? 0);
  return projects === 0 ? null : `${projects} project_contexts row(s) remain`;
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-content-hold.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }
  const host = localHostProblem();
  if (host) {
    console.error(`EBATT-909 refused before any SQL: ${host}`);
    process.exit(1);
  }
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-909 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      seedR2();
      cleanup();
      console.log("EBATT-909 seed check: seeded D1 and both local R2 objects, read back, cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-909 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  try {
    await probe.leg("909setup", setupLeg);
    await probe.leg("909a", legA);
    await probe.leg("909b", legB);
    await probe.leg("909c", legC);
    await probe.leg("909d", legD);
    await probe.leg("909e", legE);
    await probe.leg("909f", cleanupLeg);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-909 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-909 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
