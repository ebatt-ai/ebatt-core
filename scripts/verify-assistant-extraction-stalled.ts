/**
 * EBATT-927 §8.A Runtime Acceptance — a stalled document extraction is reported
 * and retryable.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-assistant-extraction-stalled.ts
 *   npx tsx scripts/verify-assistant-extraction-stalled.ts --seed-only   # seed/readback/cleanup
 *
 * Browser-free and same-origin. It refuses a non-local BASE_URL before any SQL,
 * seeds ONE `project_document_uploads` row (status `extracting`, updated_at 600 s
 * behind) plus one local-R2 object at its r2_key, and deletes both in a finally
 * only when `seeded` is true (the EBATT-688 lesson). The preview binds no
 * Anthropic key, so the retry settles `error` / `provider_auth` — the probe
 * asserts the retry was ACCEPTED, not that extraction ran.
 *
 * Legs: 5010-seed, 5010-stalled-status, 5010-stalled-retry, 5010-fresh-retry,
 * 5010-cleanup. A missing E2E_SESSION_COOKIE fails the seed leg (never a skip).
 * The shared identity and its D1 rows are seeded by ra-legs/0300.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const UPLOAD_ID = "ra-ebatt-927-stalled";
const FILENAME = "ra-ebatt-927.pdf";
const R2_KEY = "project-docs/ra-ebatt-927/stalled.pdf";
const BUCKET = "ebatt-project-docs";
const STALL_SECONDS = 600;
const DETAIL_CHARS = 200;
/** A 1024-byte blob, so the D1 file_size_bytes and the R2 readback agree. */
const OBJECT_BYTES = Buffer.concat([
  Buffer.from("%PDF-1.4\n% EBATT-927 stalled-extraction fixture\n", "utf8"),
  Buffer.alloc(1024, 0x20),
]).subarray(0, 1024);

const uploadLiteral = sqlLit(UPLOAD_ID);
const userLiteral = sqlLit(FIXTURE.userId);
const r2Literal = sqlLit(R2_KEY);

const probe = createProbe("EBATT-927");

/** True once the INSERT succeeded; cleanup must never touch a row it did not seed. */
let seeded = false;
let tempDir: string | null = null;

function tempFile(name: string): string {
  tempDir ??= mkdtempSync(join(tmpdir(), "ebatt-927-r2-"));
  return join(tempDir, name);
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

function tableExists(): boolean {
  return (
    Number(
      runSqlite(
        `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit("project_document_uploads")}`,
      )[0]?.n,
    ) === 1
  );
}

function preflight(): string | null {
  try {
    if (!tableExists()) {
      return "local D1 lacks project_document_uploads — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

/** One `wrangler r2 object` call against the local bucket (never the deployed one). */
function r2(args: string[]): void {
  execFileSync("npx", ["wrangler", "r2", "object", ...args], {
    stdio: ["ignore", "ignore", "pipe"],
  });
}

function putObject(): void {
  const file = tempFile("object.bin");
  writeFileSync(file, OBJECT_BYTES);
  r2(["put", `${BUCKET}/${R2_KEY}`, "--local", "--config", "wrangler.jsonc", "--file", file]);
}

/** The object's bytes as the local R2 store returns them, or null when it is absent. */
function readObject(): Buffer | null {
  const file = tempFile("readback.bin");
  try {
    r2(["get", `${BUCKET}/${R2_KEY}`, "--local", "--config", "wrangler.jsonc", "--file", file]);
    return readFileSync(file);
  } catch {
    return null;
  }
}

function deleteObject(): void {
  try {
    r2(["delete", `${BUCKET}/${R2_KEY}`, "--local", "--config", "wrangler.jsonc"]);
  } catch {
    // Already absent is the success case.
  }
}

function readRow(): Record<string, unknown> | undefined {
  return runSqlite(
    `SELECT status, updated_at, extracted_params FROM project_document_uploads WHERE id = ${uploadLiteral}`,
  )[0];
}

function seedFixture(): void {
  // The shared fixture user is seeded by ra-legs/0300 in CI; a bare local
  // --seed-only run may not have it, and this probe must not depend on it.
  runSqlite("PRAGMA foreign_keys = OFF");
  runSqlite(`INSERT OR REPLACE INTO project_document_uploads
    (id, user_id, filename, file_type, r2_key, file_size_bytes,
     status, created_at, updated_at)
  VALUES
    (${uploadLiteral}, ${userLiteral}, ${sqlLit(FILENAME)}, 'pdf', ${r2Literal},
     ${sqlInt(OBJECT_BYTES.byteLength)}, 'extracting',
     unixepoch() - ${sqlInt(STALL_SECONDS)}, unixepoch() - ${sqlInt(STALL_SECONDS)})`);
  seeded = true;
  putObject();
}

function cleanup(): void {
  if (!seeded) return;
  runSqlite(`DELETE FROM project_document_uploads WHERE id = ${uploadLiteral}`);
  deleteObject();
  seeded = false;
}

function rowProblem(): string | null {
  const row = readRow();
  if (row === undefined) return "the seeded row is absent";
  if (row.status !== "extracting") return `status=${String(row.status)} (expected extracting)`;
  const age = Math.floor(Date.now() / 1000) - Number(row.updated_at);
  if (age < STALL_SECONDS) return `updated_at is ${age}s old (expected >= ${STALL_SECONDS})`;
  return null;
}

function objectProblem(): string | null {
  const got = readObject();
  if (got === null) return "the seeded R2 object is absent";
  return got.byteLength === OBJECT_BYTES.byteLength && got.equals(OBJECT_BYTES)
    ? null
    : `R2 readback ${got.byteLength} bytes, wrote ${OBJECT_BYTES.byteLength}`;
}

async function seedLeg(): Promise<LegVerdict> {
  const host = localHostProblem();
  if (host !== null) return host;
  if (SESSION === "") {
    return "E2E_SESSION_COOKIE is unset — the shared fixture session is required (a missing fixture fails, never skips)";
  }
  const missing = preflight();
  if (missing !== null) return missing;
  seedFixture();
  return rowProblem() ?? objectProblem();
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function bodyOf(value: unknown): { result?: Record<string, unknown> } {
  return value !== null && typeof value === "object"
    ? (value as { result?: Record<string, unknown> })
    : {};
}

async function authed(path: string, init: RequestInit, label: string) {
  return probeFetch(
    `${BASE_URL}${path}`,
    { ...init, redirect: "manual", headers: { cookie: COOKIE } },
    { retries: 0, timeoutMs: TIMEOUT_MS, label },
  );
}

async function stalledStatusLeg(): Promise<LegVerdict> {
  const res = await authed(
    `/api/v1/project-documents/${UPLOAD_ID}/status`,
    { method: "GET" },
    "RA-5010-stalled-status",
  );
  if (res.status !== 200) {
    return `GET status -> ${res.status} (expected 200): ${res.text.slice(0, DETAIL_CHARS)}`;
  }
  const body = bodyOf(parseJson(res.text));
  const result = body.result ?? {};
  if (result.status !== "extracting") return `status=${String(result.status)} (expected extracting)`;
  if (result.stalled !== true) return `stalled=${String(result.stalled)} (expected true)`;
  if (result.stalledCode !== "extraction_stalled") {
    return `stalledCode=${String(result.stalledCode)} (expected extraction_stalled)`;
  }
  return null;
}

async function stalledRetryLeg(): Promise<LegVerdict> {
  const res = await authed(
    `/api/v1/project-documents/${UPLOAD_ID}/retry`,
    { method: "POST" },
    "RA-5010-stalled-retry",
  );
  if (res.status < 200 || res.status >= 300) {
    return `POST retry -> ${res.status} (expected 2xx, not 409): ${res.text.slice(0, DETAIL_CHARS)}`;
  }
  const body = bodyOf(parseJson(res.text));
  const result = body.result ?? {};
  if (result.retried !== true) return `retried=${String(result.retried)} (expected true)`;
  if (result.status !== "error") return `status=${String(result.status)} (expected error)`;
  if (result.failureCode !== "provider_auth") {
    return `failureCode=${String(result.failureCode)} (expected provider_auth)`;
  }

  const row = readRow();
  if (row === undefined) return "the row disappeared after the retry";
  if (row.status !== "error") return `stored status=${String(row.status)} (expected error)`;
  const stored = parseJson(String(row.extracted_params ?? ""));
  const code = stored !== null && typeof stored === "object" ? (stored as { code?: unknown }).code : null;
  return code === "provider_auth"
    ? null
    : `stored extracted_params has code=${String(code)} (expected provider_auth)`;
}

async function freshRetryLeg(): Promise<LegVerdict> {
  runSqlite(`UPDATE project_document_uploads
      SET status = 'extracting', updated_at = unixepoch()
    WHERE id = ${uploadLiteral}`);
  const res = await authed(
    `/api/v1/project-documents/${UPLOAD_ID}/retry`,
    { method: "POST" },
    "RA-5010-fresh-retry",
  );
  if (res.status !== 409) {
    return `POST retry on a fresh extracting row -> ${res.status} (expected 409): ${res.text.slice(0, DETAIL_CHARS)}`;
  }
  const row = readRow();
  if (row === undefined) return "the row disappeared after the refused retry";
  return row.status === "extracting"
    ? null
    : `a refused retry changed the row to ${String(row.status)} (expected extracting)`;
}

async function cleanupLeg(): Promise<LegVerdict> {
  if (!seeded) return null;
  cleanup();
  const row = readRow();
  if (row !== undefined) return "the seeded row still reads back after DELETE";
  if (readObject() !== null) return "the seeded R2 object still reads back after delete";
  return null;
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-assistant-extraction-stalled.ts [--seed-only]";
}

/** `--seed-only`: seed, read back both stores, clean up; no preview and no cookie. */
function runSeedOnly(): never {
  try {
    const missing = preflight();
    if (missing !== null) throw new Error(missing);
    seedFixture();
    const problem = rowProblem() ?? objectProblem();
    if (problem !== null) throw new Error(problem);
  } catch (err) {
    try {
      cleanup();
    } catch (cleanupErr) {
      console.error(`EBATT-927 cleanup failed: ${errorText(cleanupErr)}`);
    }
    console.error(`EBATT-927 seed check failed: ${errorText(err)}`);
    process.exit(1);
  }
  try {
    cleanup();
    if (readRow() !== undefined) throw new Error("the row still reads back after cleanup");
    if (readObject() !== null) throw new Error("the R2 object still reads back after cleanup");
    console.log("EBATT-927 seed check: seeded the stalled row and R2 object, read both back, cleaned");
    process.exit(0);
  } catch (err) {
    console.error(`EBATT-927 seed check failed: ${errorText(err)}`);
    process.exit(1);
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }
  const host = localHostProblem();
  if (host !== null) {
    console.error(`EBATT-927 refused before any SQL: ${host}`);
    process.exit(1);
  }
  if (SEED_ONLY) runSeedOnly();

  try {
    const seedOk = await probe.leg("5010-seed", seedLeg);
    if (seedOk) {
      await probe.leg("5010-stalled-status", stalledStatusLeg);
      await probe.leg("5010-stalled-retry", stalledRetryLeg);
      await probe.leg("5010-fresh-retry", freshRetryLeg);
    }
    await probe.leg("5010-cleanup", cleanupLeg);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-927 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  probe.fail("5010x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
