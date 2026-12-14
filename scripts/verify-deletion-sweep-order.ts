/**
 * EBATT-985 §8.A Runtime Acceptance — the deletion sweep pages the fewest-attempted rows first.
 * Browser-free, same-origin, local-D1 and local-R2 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build && node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-deletion-sweep-order.ts
 *   npx tsx scripts/verify-deletion-sweep-order.ts --seed-only   # preflight/seed/readback/cleanup
 *
 * Seeds only its own `adsweeporder` rows and one local R2 object, then deletes both; refuses a
 * non-local BASE_URL before any SQL. RA-563b proves the first sweep fills its page with the 50
 * permanently failing low-id rows (r2Deleted 0); RA-563c, the distinguishing leg, proves the
 * second sweep selects the untried good row ahead of them and removes it (r2Deleted 1). On the
 * pre-fix `ORDER BY id` the second sweep re-selects the same 50 failures and RA-563c fails.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
// Force module scope (no shared global with sibling scripts/ files).
export {};
const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SWEEP_TIMEOUT_MS = 120_000;
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const WRANGLER_CONFIG = "wrangler.jsonc";
const R2_BUCKET = "ebatt-project-docs";
const DELETION = "ad_adsweeporder";
const OP = "adsweeporder-op";
const OP_EMAIL = "adsweeporder-op@example.test";
const OP_SESSION = "adsweeporder-opsess";
const USER = "adsweeporder-user";
const USER_EMAIL = "adsweeporder-user@example.test";
const GOOD_ID = "adsweeporder-good";
const GOOD_KEY = `project-docs/${USER}/sweep-order-good.pdf`;
const FAIL_COUNT = 50;
const SWEEP_PATH = `/api/v1/admin/account-deletions/${DELETION}/sweep`;
const COUNTS = '{"totals":{"delete":0,"scrub":0,"keep":0},"tables":[]}';
const USER_LITERAL = sqlLit(USER);
const DELETION_LITERAL = sqlLit(DELETION);
interface R2Object { bucket: string; key: string }
const GOOD: R2Object = { bucket: R2_BUCKET, key: GOOD_KEY };
const GOOD_BYTES = Buffer.from(`ebatt-985:${GOOD_KEY}`);
interface Envelope<T> { result?: T; error?: { type?: string } }
interface SweepResult { status: string; r2Deleted: number; r2Pending: number }
interface Resp { status: number; text: string; json: Envelope<unknown> | null }
const probe = createProbe("EBATT-985");
const failId = (index: number): string => `adsweeporder-fail-${String(index).padStart(2, "0")}`;
const failKey = (index: number): string => `project-docs/${USER}/fail-${String(index).padStart(2, "0")}.pdf`;
function parse(text: string): Envelope<unknown> | null {
  try {
    return JSON.parse(text) as Envelope<unknown>;
  } catch {
    return null;
  }
}
const rows = (sql: string): Array<Record<string, unknown>> => runSqlite(sql);
const scalar = (sql: string): unknown => rows(sql)[0]?.n;
const count = (sql: string): number => Number(scalar(sql) ?? 0);
const tableExists = (name: string): boolean =>
  count(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`) === 1;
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
      "organisations", "memberships", "tenants",
    ];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (rows("SELECT name FROM tenants WHERE id = 'ebatt'").length === 0) {
      return "local D1 lacks the ebatt tenant";
    }
    const operator = rows("SELECT kind FROM organisations WHERE id = 'org_ebatt'");
    return String(operator[0]?.kind ?? "") === "operator"
      ? null
      : "local D1 lacks the org_ebatt operator organisation";
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}
/** Runs one `wrangler r2 object … --local`; the key stays out of the thrown message. */
function r2Command(args: readonly string[]): void {
  try {
    execFileSync("npx", ["wrangler", "r2", "object", ...args, "--local", "--config", WRANGLER_CONFIG], {
      stdio: ["ignore", "ignore", "pipe"], timeout: 120_000,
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
  const dir = mkdtempSync(join(tmpdir(), "ebatt-985-r2-"));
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
      ? String((error as { stderr: unknown }).stderr ?? "") : "";
    if (/not found|no such key|nosuchkey|404|does not exist/i.test(stderr)) return true;
    throw error;
  }
}
function r2Put(object: R2Object): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-985-r2-"));
  const file = join(dir, "object.bin");
  try {
    writeFileSync(file, GOOD_BYTES);
    r2Command(["put", r2Target(object), "--file", file]);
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
/** Removes every row this probe seeds, children before parents, plus its one R2 object. */
function cleanup(): void {
  r2Delete(GOOD);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletion_r2_pending WHERE deletion_id = ${DELETION_LITERAL}
  OR deletion_id IN (SELECT id FROM account_deletions WHERE subject_id = ${USER_LITERAL});
DELETE FROM account_deletions WHERE id = ${DELETION_LITERAL} OR subject_id = ${USER_LITERAL};
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(OP)}, ${USER_LITERAL});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OP)}, ${USER_LITERAL});
DELETE FROM users WHERE id IN (${sqlLit(OP)}, ${USER_LITERAL});`);
}
/** Seeds the operator, the target user, the deletion and its 51 pending rows. */
function seed(): void {
  cleanup();
  const pending = Array.from({ length: FAIL_COUNT }, (_, i) =>
    `(${sqlLit(failId(i))}, ${DELETION_LITERAL}, 'PROJECT_DOCS_UNKNOWN', ${sqlLit(failKey(i))}, 'key')`);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '985', 'active', 'ebatt', 'admin'),
  (${USER_LITERAL}, ${sqlLit(USER_EMAIL)}, 'example.test', 'personal', 'Target', '985', 'active', 'ebatt', 'user');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);
INSERT INTO account_deletions
  (id, subject_kind, subject_id, operator_user_id, status, counts_json, previewed_at, executed_at)
VALUES (${DELETION_LITERAL}, 'user', ${USER_LITERAL}, ${sqlLit(OP)}, 'd1_done', ${sqlLit(COUNTS)},
        '2026-12-05T00:00:00Z', '2026-12-05T00:00:00Z');
INSERT INTO account_deletion_r2_pending (id, deletion_id, bucket, r2_key, kind) VALUES
  ${pending.join(",\n  ")},
  (${sqlLit(GOOD_ID)}, ${DELETION_LITERAL}, 'PROJECT_DOCS', ${sqlLit(GOOD_KEY)}, 'key');`);
  r2Put(GOOD);
}
async function sweep(): Promise<Resp> {
  const res = await probeFetch(`${BASE_URL}${SWEEP_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${OP_SESSION}` },
    body: "{}",
  }, { retries: 0, timeoutMs: SWEEP_TIMEOUT_MS, label: `EBATT-985 POST ${SWEEP_PATH}` });
  return { status: res.status, text: res.text, json: parse(res.text) };
}
const failRows = (): number => count(`SELECT COUNT(*) AS n FROM account_deletion_r2_pending
 WHERE deletion_id = ${DELETION_LITERAL} AND id LIKE 'adsweeporder-fail-%'`);
async function legFixtures(): Promise<LegVerdict> {
  const missing = preflight();
  if (missing) return missing;
  seed();
  const got = r2Read(GOOD);
  if (!got.equals(GOOD_BYTES)) return `local R2 readback ${got.byteLength} bytes differs`;
  const deletion = rows(`SELECT status FROM account_deletions WHERE id = ${DELETION_LITERAL}`)[0];
  if (String(deletion?.status) !== "d1_done") return `deletion status=${String(deletion?.status)}`;
  if (failRows() !== FAIL_COUNT) return `fail rows=${String(failRows())}, expected ${FAIL_COUNT}`;
  const all = count(`SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ${DELETION_LITERAL}`);
  return all === 51 ? null : `pending rows=${String(all)}, expected 51`;
}
async function legFirstSweep(): Promise<LegVerdict> {
  const res = await sweep();
  if (res.status !== 200) return `sweep status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as SweepResult | undefined;
  if (result?.status !== "d1_done") return `status=${String(result?.status)}`;
  if (result.r2Deleted !== 0) return `r2Deleted=${String(result.r2Deleted)}, expected 0`;
  if (result.r2Pending !== 51) return `r2Pending=${String(result.r2Pending)}, expected 51`;
  const failed = count(`SELECT COUNT(*) AS n FROM account_deletion_r2_pending
   WHERE deletion_id = ${DELETION_LITERAL} AND id LIKE 'adsweeporder-fail-%'
     AND attempts = 1 AND last_error = 'key_shape_refused'`);
  if (failed !== FAIL_COUNT) return `${failed}/${FAIL_COUNT} fail rows recorded attempts=1/key_shape_refused`;
  const good = rows(`SELECT attempts, last_error FROM account_deletion_r2_pending WHERE id = ${sqlLit(GOOD_ID)}`)[0];
  if (Number(good?.attempts) !== 0) return `good attempts=${String(good?.attempts)}, expected 0`;
  if (good?.last_error !== null) return `good last_error=${String(good?.last_error)}, expected NULL`;
  return r2Missing(GOOD) ? "good object is absent after the first sweep" : null;
}
async function legSecondSweep(): Promise<LegVerdict> {
  const res = await sweep();
  if (res.status !== 200) return `sweep status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as SweepResult | undefined;
  if (result?.status !== "d1_done") return `status=${String(result?.status)}`;
  if (result.r2Deleted !== 1) return `r2Deleted=${String(result.r2Deleted)}, expected 1`;
  if (result.r2Pending !== 50) return `r2Pending=${String(result.r2Pending)}, expected 50`;
  if (count(`SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE id = ${sqlLit(GOOD_ID)}`) !== 0) {
    return "good row is still pending";
  }
  if (!r2Missing(GOOD)) return "good object is still present";
  if (failRows() !== FAIL_COUNT) return `${failRows()} fail rows remain, expected ${FAIL_COUNT}`;
  const deletion = rows(`SELECT status, completed_at FROM account_deletions WHERE id = ${DELETION_LITERAL}`)[0];
  if (String(deletion?.status) !== "d1_done") return `deletion status=${String(deletion?.status)}`;
  return deletion?.completed_at === null ? null : `completed_at=${String(deletion?.completed_at)}, expected NULL`;
}
async function legCleanup(): Promise<LegVerdict> {
  cleanup();
  if (count(`SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ${DELETION_LITERAL}`) !== 0) {
    return "pending rows remain after cleanup";
  }
  if (count(`SELECT COUNT(*) AS n FROM account_deletions WHERE id = ${DELETION_LITERAL}`) !== 0) {
    return "deletion row remains after cleanup";
  }
  return r2Missing(GOOD) ? null : "good object remains after cleanup";
}
async function main(): Promise<void> {
  if (process.argv.includes("--help")) {
    console.log("usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-deletion-sweep-order.ts [--seed-only]");
    return;
  }
  const host = localHostProblem();
  if (host) {
    probe.fail("563a", `refused before any SQL: ${host}`);
    probe.finish();
    return;
  }
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-985 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      if (!r2Read(GOOD).equals(GOOD_BYTES)) throw new Error("local R2 readback differs");
      cleanup();
      console.log("EBATT-985 seed check: seeded local D1 and local R2, read back one object, cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-985 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }
  try {
    await probe.leg("563a", legFixtures);
    await probe.leg("563b", legFirstSweep);
    await probe.leg("563c", legSecondSweep);
    await probe.leg("563z", legCleanup);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-985 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}
void main().catch((err) => {
  console.error(`EBATT-985 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
