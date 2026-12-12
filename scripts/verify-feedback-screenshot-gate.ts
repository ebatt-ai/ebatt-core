/**
 * EBATT-861 §8.A Runtime Acceptance — feedback screenshots are served only through the
 * operator-admin route (#2793, PRD P2 / owner decision OD-2). Browser-free and model-free.
 *
 * Run against a real Workers preview with migrated local D1 and local R2:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- feedback-screenshot-gate
 *
 * Seeds an operator admin (super_admin + org_ebatt membership), a signed-in non-admin and their
 * sessions directly in local D1, and one PNG object in local R2 with a readback comparison. All
 * seeded rows and the R2 object are deleted in `finally`.
 *
 * Legs (each prints `PASS  RA-861x` / `FAIL  RA-861x`; exit 1 on any FAIL):
 *   RA-861a  anonymous GET → 401 authentication_error
 *   RA-861b  non-admin session → 403 authorization_error
 *   RA-861c  operator-admin session → 200 image/png with the seeded bytes
 *   RA-861d  operator admin, well-formed unseeded id → 404 validation_error
 *   RA-861e  operator admin, malformed id → 400 validation_error (before any R2 read)
 *
 * The builder can check the D1 and R2 seed without a preview:
 *   PROBE_SEED_ONLY=1 npx tsx scripts/verify-feedback-screenshot-gate.ts
 *
 * Does NOT prove: that the deployed bucket's r2.dev public access is off — that is the operator's
 * post-deploy step (spec §9).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const ROUTE = "/api/v1/admin/feedback/screenshots";
const WRANGLER_CONFIG = "wrangler.jsonc";
const R2_BUCKET = "ebatt-feedback-screenshots";

const OPERATOR_USER_ID = "861e0000-0000-4000-8000-000000000001";
const OPERATOR_SESSION_ID = "861e0000-0000-4000-8000-0000000000a1";
const OPERATOR_EMAIL = "ra861-operator@e2e.invalid";
const NON_ADMIN_USER_ID = "861e0000-0000-4000-8000-000000000002";
const NON_ADMIN_SESSION_ID = "861e0000-0000-4000-8000-0000000000a2";
const NON_ADMIN_EMAIL = "ra861-user@e2e.invalid";

const SEEDED_ID = "861e00000000000000000001";
const MISSING_ID = "861e00000000000000000002";
const SEEDED_KEY = `screenshots/${SEEDED_ID}.png`;
const R2_OBJECT_PATH = `${R2_BUCKET}/${SEEDED_KEY}`;
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const probe = createProbe("EBATT-861");

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  headers: Headers;
  json: Json | null;
  text: string;
  rawBody: Uint8Array;
}

function parseJson(raw: string): Json | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Json) : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** `error.type` from a shipped-envelope response, or "" when the body is not one. */
function errorType(call: ApiCall): string {
  const error = call.json?.error;
  if (typeof error !== "object" || error === null) return "";
  const type = (error as Json).type;
  return typeof type === "string" ? type : "";
}

async function call(path: string, sessionId?: string): Promise<ApiCall> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-861-probe",
    "x-forwarded-for": "127.0.0.1",
  };
  if (sessionId) headers.cookie = `${COOKIE}=${sessionId}`;
  const res = await probeFetch(`${BASE_URL}${path}`, { method: "GET", headers }, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-861 GET ${path}`,
  });
  return {
    status: res.status,
    headers: res.headers,
    json: parseJson(res.text),
    text: res.text,
    rawBody: res.rawBody,
  };
}

function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const firstKey = Object.keys(row)[0];
  const value = row[firstKey];
  return value === null || value === undefined ? "" : String(value);
}

/** Deletes every D1 row this probe owns, FK-safe (children first). */
function cleanupD1(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM memberships WHERE user_id IN (${sqlLit(OPERATOR_USER_ID)}, ${sqlLit(NON_ADMIN_USER_ID)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(OPERATOR_SESSION_ID)}, ${sqlLit(NON_ADMIN_SESSION_ID)})
  OR user_id IN (${sqlLit(OPERATOR_USER_ID)}, ${sqlLit(NON_ADMIN_USER_ID)});
DELETE FROM users WHERE id IN (${sqlLit(OPERATOR_USER_ID)}, ${sqlLit(NON_ADMIN_USER_ID)})
  OR email IN (${sqlLit(OPERATOR_EMAIL)}, ${sqlLit(NON_ADMIN_EMAIL)});`);
}

/** Seeds the operator admin, the non-admin and both sessions; only the operator gets org_ebatt. */
function seedD1(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(OPERATOR_USER_ID)}, ${sqlLit(OPERATOR_EMAIL)}, 1, 'e2e.invalid', 'business',
   'RA', '861-operator', 'active', 'ebatt', 'super_admin'),
  (${sqlLit(NON_ADMIN_USER_ID)}, ${sqlLit(NON_ADMIN_EMAIL)}, 1, 'e2e.invalid', 'business',
   'RA', '861-user', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(OPERATOR_SESSION_ID)}, ${sqlLit(OPERATOR_USER_ID)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1),
  (${sqlLit(NON_ADMIN_SESSION_ID)}, ${sqlLit(NON_ADMIN_USER_ID)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO memberships (user_id, org_id, role, source)
VALUES (${sqlLit(OPERATOR_USER_ID)}, 'org_ebatt', 'owner', 'operator');`);
}

/** One wrangler R2 call against local storage only — never the deployed bucket. */
function runR2(args: string[]): void {
  try {
    execFileSync("npx", ["wrangler", "r2", "object", ...args, "--local", "--config", WRANGLER_CONFIG], {
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error: unknown) {
    const stderr =
      error && typeof error === "object" && "stderr" in error
        ? String((error as { stderr: unknown }).stderr ?? "")
        : "";
    process.stderr.write(stderr);
    throw error;
  }
}

/** Puts the PNG into local R2 and fails loudly unless the CLI reads the same bytes back. */
function seedR2(): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-861-r2-"));
  const file = join(dir, "object.png");
  const readback = join(dir, "readback.png");
  try {
    writeFileSync(file, PNG_BYTES);
    runR2(["put", R2_OBJECT_PATH, "--file", file]);
    runR2(["get", R2_OBJECT_PATH, "--file", readback]);
    const got = readFileSync(readback);
    if (!got.equals(PNG_BYTES)) {
      throw new Error(
        `local R2 readback mismatch for ${R2_OBJECT_PATH}: wrote ${PNG_BYTES.byteLength} bytes, ` +
          `read back ${got.byteLength}; the route would not stream the seeded PNG`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Deletes the seeded object; an absent object is the expected state before the seed. */
function cleanupR2(): void {
  try {
    runR2(["delete", R2_OBJECT_PATH]);
  } catch (error: unknown) {
    void error;
  }
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'memberships', 'tenants', 'organisations')`);
  if (tables.length !== 5) {
    throw new Error(
      `local D1 is missing a fixture table (found ${tables.length}/5) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  if (valueOf(`SELECT id FROM tenants WHERE id = 'ebatt'`) !== "ebatt") {
    throw new Error(`local D1 has no tenants row for ebatt — run \`${APPLY_MIGRATIONS}\` first`);
  }
  if (valueOf(`SELECT id FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`) !== "org_ebatt") {
    throw new Error(`local D1 has no operator organisation org_ebatt — run \`${APPLY_MIGRATIONS}\` first`);
  }
  const anonymous = await call(`${ROUTE}/${SEEDED_ID}`);
  if (anonymous.status === 404) {
    throw new Error(
      `anonymous GET ${ROUTE}/${SEEDED_ID} answered 404 instead of 401 — the preview was built ` +
        "without this sprint's route (stale build?)",
    );
  }
  if (anonymous.status !== 401) {
    throw new Error(
      `anonymous GET ${ROUTE}/${SEEDED_ID} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-861a: no cookie is refused before any object lookup. */
async function legA(): Promise<string | null> {
  const r = await call(`${ROUTE}/${SEEDED_ID}`);
  return r.status === 401 && r.json?.success === false && errorType(r) === "authentication_error"
    ? null
    : `GET ${r.status} success=${String(r.json?.success)} error.type=${errorType(r)}; ${r.text.slice(0, 300)}`;
}

/** RA-861b: a signed-in user without a platform role is refused. */
async function legB(): Promise<string | null> {
  const r = await call(`${ROUTE}/${SEEDED_ID}`, NON_ADMIN_SESSION_ID);
  return r.status === 403 && errorType(r) === "authorization_error"
    ? null
    : `GET ${r.status} error.type=${errorType(r)}; ${r.text.slice(0, 300)}`;
}

/** RA-861c: the operator admin receives the PNG bytes that were seeded. */
async function legC(): Promise<string | null> {
  const r = await call(`${ROUTE}/${SEEDED_ID}`, OPERATOR_SESSION_ID);
  const contentType = r.headers.get("content-type") ?? "";
  const cacheControl = r.headers.get("cache-control") ?? "";
  const nosniff = r.headers.get("x-content-type-options") ?? "";
  const bytesMatch = Buffer.from(r.rawBody).equals(PNG_BYTES);
  return r.status === 200 && contentType.startsWith("image/png") && bytesMatch &&
    cacheControl.includes("private, no-store") && nosniff === "nosniff"
    ? null
    : `GET ${r.status} content-type=${contentType} bytes=${r.rawBody.byteLength} ` +
      `expected=${PNG_BYTES.byteLength} bytesMatch=${bytesMatch} cache-control=${cacheControl} ` +
      `nosniff=${nosniff}`;
}

/** RA-861d: a well-formed id with no object is a 404 envelope. */
async function legD(): Promise<string | null> {
  const r = await call(`${ROUTE}/${MISSING_ID}`, OPERATOR_SESSION_ID);
  return r.status === 404 && errorType(r) === "validation_error"
    ? null
    : `GET ${r.status} error.type=${errorType(r)}; ${r.text.slice(0, 300)}`;
}

/** RA-861e: a malformed id is 400, proving validation precedes the R2 read. */
async function legE(): Promise<string | null> {
  const r = await call(`${ROUTE}/not-a-feedback-id`, OPERATOR_SESSION_ID);
  return r.status === 400 && errorType(r) === "validation_error"
    ? null
    : `GET ${r.status} error.type=${errorType(r)}; ${r.text.slice(0, 300)}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanupD1();
    cleanupR2();
    seedD1();
    seedR2();
    cleanupD1();
    cleanupR2();
    console.log("EBATT-861 seed ok");
    return;
  }
  try {
    await preflight();
    cleanupD1();
    cleanupR2();
    seedD1();
    seedR2();
    seeded = true;
    console.log(`EBATT-861 seeded ${OPERATOR_EMAIL}; BASE_URL=${BASE_URL}`);
    await probe.leg("861a", legA);
    await probe.leg("861b", legB);
    await probe.leg("861c", legC);
    await probe.leg("861d", legD);
    await probe.leg("861e", legE);
  } catch (error) {
    probe.fail("861-setup", errorText(error));
  } finally {
    if (seeded) {
      cleanupD1();
      cleanupR2();
    }
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-feedback-screenshot-gate.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-861 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
