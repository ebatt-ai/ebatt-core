/**
 * EBATT-BUGFIX-2965 §8.A Runtime Acceptance — the doc-register versions route
 * accepts only the content-addressed key of the bytes it describes, and only when
 * that object exists (issue ebatt-ai/ebatt#2965). Browser-free and model-free.
 *
 * Run against a real Workers preview with migrated local D1 and local R2:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- doc-version-key
 *
 * Seeds only its own `2965e000-*` user, session, project and doc_register row in
 * local D1, plus its own `objects/<sha256>` object in local R2. Every row and both
 * R2 keys are deleted in `finally`.
 *
 * Legs (each prints `PASS  RA-2965x` / `FAIL  RA-2965x`; exit 1 on any FAIL):
 *   RA-2965a  anonymous POST → 401 (preview/route preflight; a missing preview is a FAIL)
 *   RA-2965b  foreign-shaped r2Key → 422 validation_error, no doc_versions row, key not echoed
 *   RA-2965c  objects/<sha256 of never-uploaded bytes> → 422 "Uploaded file not found", no row
 *   RA-2965d  object put + CLI readback, then the matching POST → 201, stored key/sha match,
 *             and GET …/download returns exactly those bytes
 *
 * The builder can check the D1 seed without a preview:
 *   PROBE_SEED_ONLY=1 npx tsx scripts/verify-doc-version-key.ts
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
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
const WRANGLER_CONFIG = "wrangler.jsonc";
const R2_BUCKET = "ebatt-project-docs";

const USER_ID = "2965e000-0000-4000-8000-000000000001";
const SESSION_ID = "2965e000-0000-4000-8000-0000000000a1";
const EMAIL = "ra2965-user@e2e.invalid";
const PROJECT_ID = "2965e000-0000-4000-8000-000000000003";
const DOC_ID = "2965e000-0000-4000-8000-000000000021";

const PDF_BYTES = Buffer.from(
  "%PDF-1.4\nEBATT-BUGFIX-2965 runtime acceptance fixture\n",
);
const OTHER_BYTES = Buffer.from(
  "%PDF-1.4\nEBATT-BUGFIX-2965 bytes that are never uploaded\n",
);
const SHA = createHash("sha256").update(PDF_BYTES).digest("hex");
const MISSING_SHA = createHash("sha256").update(OTHER_BYTES).digest("hex");
const R2_KEY = `objects/${SHA}`;
const MISSING_KEY = `objects/${MISSING_SHA}`;
const R2_OBJECT_PATH = `${R2_BUCKET}/${R2_KEY}`;
const MISSING_OBJECT_PATH = `${R2_BUCKET}/${MISSING_KEY}`;
const FOREIGN_KEY = "packages/x/1.zip";
const VERSIONS_ROUTE = `/api/v1/doc-register/${DOC_ID}/versions`;
const DOWNLOAD_ROUTE = `/api/v1/doc-register/${DOC_ID}/download?projectId=${PROJECT_ID}`;

const probe = createProbe("EBATT-BUGFIX-2965");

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

/** `error.message` from a shipped-envelope response, or "" when the body is not one. */
function errorMessage(call: ApiCall): string {
  const error = call.json?.error;
  if (typeof error !== "object" || error === null) return "";
  const message = (error as Json).message;
  return typeof message === "string" ? message : "";
}

function baseHeaders(sessionId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-2965-probe",
    "x-forwarded-for": "127.0.0.1",
  };
  if (sessionId) headers.cookie = `${COOKIE}=${sessionId}`;
  return headers;
}

async function call(
  path: string,
  init: RequestInit,
  sessionId?: string,
): Promise<ApiCall> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { ...baseHeaders(sessionId), ...(init.headers ?? {}) },
  }, { timeoutMs: TIMEOUT_MS, retries: 0, label: `EBATT-2965 ${init.method ?? "GET"} ${path}` });
  return {
    status: res.status,
    headers: res.headers,
    json: parseJson(res.text),
    text: res.text,
    rawBody: res.rawBody,
  };
}

function postVersions(body: Record<string, unknown>, sessionId?: string): Promise<ApiCall> {
  return call(
    VERSIONS_ROUTE,
    {
      method: "POST",
      body: JSON.stringify({ projectId: PROJECT_ID, ...body }),
      headers: { "content-type": "application/json" },
    },
    sessionId,
  );
}

function download(sessionId: string): Promise<ApiCall> {
  return call(DOWNLOAD_ROUTE, { method: "GET" }, sessionId);
}

/** First column of the first row, as a string; "" when the query returned no row. */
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
DELETE FROM revision_events WHERE project_id = ${sqlLit(PROJECT_ID)} OR doc_id = ${sqlLit(DOC_ID)};
DELETE FROM doc_versions WHERE doc_id = ${sqlLit(DOC_ID)};
DELETE FROM doc_register WHERE project_id = ${sqlLit(PROJECT_ID)} OR id = ${sqlLit(DOC_ID)};
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} OR user_id = ${sqlLit(USER_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)} OR email = ${sqlLit(EMAIL)};`);
}

/** Seeds this probe's user, session, project and document row in local D1. */
function seedD1(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(EMAIL)}, 1, 'e2e.invalid', 'business',
   'RA', '2965-user', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO project_contexts (id, user_id, name, tenant_id)
VALUES (${sqlLit(PROJECT_ID)}, ${sqlLit(USER_ID)}, 'RA-2965 project', 'ebatt');
INSERT INTO doc_register
  (id, tenant_id, project_id, doc_number, title, doc_type, originator,
   current_rev, current_status, user_id)
VALUES
  (${sqlLit(DOC_ID)}, 'ebatt', ${sqlLit(PROJECT_ID)}, 'RA-2965', 'RA-2965 drawing',
   'DRAWING', 'USER', 1, 'S0', ${sqlLit(USER_ID)});`);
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

/** Puts the fixture bytes at objects/<sha256> and fails unless the CLI reads them back equal. */
function seedR2(): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-2965-r2-"));
  const file = join(dir, "object.pdf");
  const readback = join(dir, "readback.pdf");
  try {
    writeFileSync(file, PDF_BYTES);
    runR2(["put", R2_OBJECT_PATH, "--file", file]);
    runR2(["get", R2_OBJECT_PATH, "--file", readback]);
    const got = readFileSync(readback);
    if (!got.equals(PDF_BYTES)) {
      throw new Error(
        `local R2 readback mismatch for ${R2_OBJECT_PATH}: wrote ${PDF_BYTES.byteLength} bytes, ` +
          `read back ${got.byteLength}`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Deletes both R2 keys; an absent object is the expected state before the seed. */
function cleanupR2(): void {
  for (const path of [R2_OBJECT_PATH, MISSING_OBJECT_PATH]) {
    try {
      runR2(["delete", path]);
    } catch (error: unknown) {
      void error;
    }
  }
}

function cleanup(): void {
  cleanupD1();
  cleanupR2();
}

/** RA-2965a: no cookie is refused before any object lookup; a dead preview is a FAIL. */
async function legA(): Promise<string | null> {
  const r = await call(VERSIONS_ROUTE, {
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json" },
  });
  return r.status === 401 && errorType(r) === "authentication_error"
    ? null
    : `POST ${r.status} success=${String(r.json?.success)} error.type=${errorType(r)}; ${r.text.slice(0, 300)}`;
}

/** RA-2965b: a foreign-shaped key is refused 422 before any bucket access or D1 write. */
async function legB(): Promise<string | null> {
  const r = await postVersions({
    sha256: SHA,
    r2Key: FOREIGN_KEY,
    fileSizeBytes: PDF_BYTES.byteLength,
    filename: "ra2965.pdf",
    fileType: "application/pdf",
  }, SESSION_ID);
  const rows = valueOf(`SELECT COUNT(*) FROM doc_versions WHERE doc_id = ${sqlLit(DOC_ID)}`);
  const echoesKey = r.text.includes(FOREIGN_KEY);
  return r.status === 422 && errorType(r) === "validation_error" && rows === "0" && !echoesKey
    ? null
    : `POST ${r.status} error.type=${errorType(r)} rows=${rows} echoesKey=${echoesKey}; ${r.text.slice(0, 300)}`;
}

/** RA-2965c: an objects/<sha256> whose bytes were never uploaded is refused 422. */
async function legC(): Promise<string | null> {
  const r = await postVersions({
    sha256: MISSING_SHA,
    r2Key: MISSING_KEY,
    fileSizeBytes: OTHER_BYTES.byteLength,
    filename: "ra2965-missing.pdf",
    fileType: "application/pdf",
  }, SESSION_ID);
  const rows = valueOf(`SELECT COUNT(*) FROM doc_versions WHERE doc_id = ${sqlLit(DOC_ID)}`);
  return r.status === 422 && errorType(r) === "validation_error" &&
    errorMessage(r) === "Uploaded file not found" && rows === "0"
    ? null
    : `POST ${r.status} error.type=${errorType(r)} message=${errorMessage(r)} rows=${rows}; ${r.text.slice(0, 300)}`;
}

/** RA-2965d: after the object exists, the matching request is accepted and downloads those bytes. */
async function legD(): Promise<string | null> {
  seedR2();
  const r = await postVersions({
    sha256: SHA,
    r2Key: R2_KEY,
    fileSizeBytes: PDF_BYTES.byteLength,
    filename: "ra2965.pdf",
    fileType: "application/pdf",
    changeReason: "RA-2965 content-addressed key",
  }, SESSION_ID);
  if (r.status !== 201) {
    return `POST ${r.status} error.type=${errorType(r)} message=${errorMessage(r)}; ${r.text.slice(0, 300)}`;
  }

  const rows = runSqlite(
    `SELECT r2_key, sha256 FROM doc_versions WHERE doc_id = ${sqlLit(DOC_ID)}
     ORDER BY rev_number DESC LIMIT 1`,
  );
  const row = rows[0];
  const storedKey = row === undefined ? "" : String(row.r2_key);
  const storedSha = row === undefined ? "" : String(row.sha256);
  if (storedKey !== R2_KEY || storedSha !== SHA) {
    return `stored r2_key=${storedKey} sha256=${storedSha}, expected ${R2_KEY} / ${SHA}`;
  }

  const file = await download(SESSION_ID);
  const bytesMatch = Buffer.from(file.rawBody).equals(PDF_BYTES);
  return file.status === 200 && bytesMatch
    ? null
    : `download ${file.status} bytes=${file.rawBody.byteLength} expected=${PDF_BYTES.byteLength} bytesMatch=${bytesMatch}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    try {
      cleanup();
      seedD1();
      seedR2();
      const docRows = valueOf(`SELECT COUNT(*) FROM doc_register WHERE id = ${sqlLit(DOC_ID)}`);
      const userRows = valueOf(`SELECT COUNT(*) FROM users WHERE id = ${sqlLit(USER_ID)}`);
      cleanup();
      probe.check(
        "2965seed",
        docRows === "1" && userRows === "1",
        `doc rows=${docRows} user rows=${userRows} (seed + readback + cleanup)`,
      );
    } catch (error) {
      try {
        cleanup();
      } catch (cleanupError) {
        void cleanupError;
      }
      probe.fail("2965seed", errorText(error));
    }
    probe.finish();
    return;
  }

  let preflightDetail = "";
  try {
    cleanup();
    seedD1();
    seeded = true;
    console.log(`EBATT-BUGFIX-2965 seeded ${EMAIL}; BASE_URL=${BASE_URL}`);

    const aOk = await probe.leg("2965a", async () => {
      try {
        return await legA();
      } catch (error) {
        preflightDetail = errorText(error);
        throw error;
      }
    });
    if (!aOk) {
      const detail = preflightDetail || "preflight RA-2965a failed — the preview did not answer";
      probe.fail("2965b", detail);
      probe.fail("2965c", detail);
      probe.fail("2965d", detail);
    } else {
      await probe.leg("2965b", legB);
      await probe.leg("2965c", legC);
      await probe.leg("2965d", legD);
    }
  } catch (error) {
    probe.fail("2965-setup", errorText(error));
  } finally {
    if (seeded) {
      try {
        cleanup();
      } catch (error) {
        probe.fail("2965clean", errorText(error));
      }
    }
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-doc-version-key.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-2965 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
