/**
 * EBATT-350 §8.A runtime acceptance — browser-free reproduction/gate for
 * POST /api/v1/doc-register/save (the 3b new-document branch) on a real
 * Workers runtime. RA-3 (e2e/ebatt-335-add-charger.runtime.spec.ts) POSTs a
 * multipart DCSC_REPORT/S0 document to this route on a real preview and
 * observes HTTP 500 (rebaseline failure 22). The route swallows the true
 * cause into a generic apiError('internal_error', 'An unexpected error
 * occurred', …) and only logs the real err.message server-side
 * (event: 'doc_register_save_error' + requestId,
 * src/app/api/v1/doc-register/save/route.ts) — so the cause is NOT readable
 * from the HTTP response; it must be grepped from the preview log.
 *
 * Assertions:
 *   A  cookie-free save → 401 authentication_error, never 500 (runs in BOTH
 *      modes incl. LIVE_CONTRACT_ONLY; proves the auth gate short-circuits
 *      before the write path and the route's import graph loads on workerd).
 *   B  authed multipart DCSC_REPORT/S0 + minimal PDF + self-computed sha256 →
 *      201 with result.docRegisterId (the 3b new-document branch completes on
 *      the edge). THIS is what returns 500 today: on any non-2xx this probe
 *      prints the status + body slice + X-Request-Id + the exact grep to
 *      recover the swallowed err.message, then exits 1 — the load-bearing
 *      Sprint-1 capture, NOT a swallowed failure.
 *   B2 a SECOND consecutive authed save → 201 (idempotency / CI-re-run
 *      orphan-row guard; §8.A third assertion). Reached only once B passes;
 *      a non-2xx here is itself a captured stage (e.g. the doc-number.ts
 *      collision-retry gap the spec's Sprint-2 candidate map calls out).
 *
 * Node 20 global fetch sends NO Origin header — immune to the preview-only
 * CORS-Origin artifact that makes the Playwright RA-3 leg flaky (see the
 * e2e-runtime-acceptance.yml header + docs/test-plans/EBATT-269-runtime-
 * acceptance.md). No Chromium needed — RA-3's edge behaviour becomes a hard,
 * reproducible gate.
 *
 * Prereqs (spec §8.A): d1 migrations apply DB --local; seed-runtime-acceptance
 * -e2e (FIXTURE session + owned project); npm run preview (port 8788); then
 * BASE_URL=http://localhost:8788 npx tsx scripts/verify-doc-register-save-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 runs ONLY the cookie-free assertion A: B/B2 need the
 * FIXTURE session, which exists only in local D1 and must NEVER be seeded into
 * production. Exit 0 = all executed assertions passed; exit 1 = a failure.
 */
import { createHash } from "node:crypto";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SAVE_PATH = "/api/v1/doc-register/save";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

// Minimal PDF bytes (same shape as the RA-3 spec) + a self-computed digest, so
// the bytes and the sha256 the route recomputes over them always agree (the
// route 400s on a sha256 mismatch — save/route.ts). Computed inside the probe
// on purpose: bytes and hash can never drift apart.
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const SHA256 = createHash("sha256").update(PDF).digest("hex");

interface SaveEnvelope {
  success?: boolean;
  result?: { docRegisterId?: string };
  docRegisterId?: string;
  error?: { type?: unknown };
}

interface SaveResponse {
  status: number;
  text: string;
  requestId: string;
}

/** A fresh multipart body per call — a FormData/Blob is single-use once sent. */
function buildForm(): FormData {
  const form = new FormData();
  form.append("pdfBlob", new Blob([PDF], { type: "application/pdf" }), "report.pdf");
  form.append("projectId", FIXTURE.projectId);
  form.append("docType", "DCSC_REPORT");
  form.append("status", "S0");
  form.append("sha256", SHA256);
  form.append("title", "DC System Configuration");
  return form;
}

/** POST the multipart save form; optionally with the FIXTURE session cookie. */
async function postSave(cookie?: string): Promise<SaveResponse> {
  // #557: bounded, non-retrying — this multipart POST writes a document register
  // row, so it is NOT idempotent (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${SAVE_PATH}`,
    {
      method: "POST",
      headers: cookie ? { cookie } : {},
      body: buildForm(),
    },
    { label: "§8.A doc register save" },
  );
  return {
    status: res.status,
    text: res.text,
    requestId: res.headers.get("x-request-id") ?? "(none)",
  };
}

function is2xx(status: number): boolean {
  return status >= 200 && status < 300;
}

function parseEnvelope(text: string): SaveEnvelope | null {
  try {
    return JSON.parse(text) as SaveEnvelope;
  } catch {
    return null;
  }
}

function docIdOf(text: string): string | undefined {
  const body = parseEnvelope(text);
  return body?.result?.docRegisterId ?? body?.docRegisterId;
}

function errorTypeOf(text: string): unknown {
  return parseEnvelope(text)?.error?.type;
}

/**
 * Print the swallowed-500 recovery diagnostics for a non-2xx authed save, then
 * exit 1. This IS the Sprint-1 capture behaviour — the route hides err.message
 * behind a generic 500, so surface everything needed to grep the preview log.
 */
function captureAndExit(label: string, r: SaveResponse): never {
  console.error(`[FAIL] ${label}: POST ${SAVE_PATH} returned ${r.status} (want 201)`);
  console.error(`  body: ${r.text.slice(0, 800)}`);
  console.error(`  X-Request-Id: ${r.requestId}`);
  console.error(`  → grep /tmp/preview.log for 'doc_register_save_error' + that requestId`);
  console.error(`    to read the real err.message (route swallows it into a generic 500).`);
  process.exit(1);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-350 doc-register/save runtime acceptance against ${BASE_URL}`);

  // A — cookie-free: the auth gate must 401, never 500. Runs in BOTH modes;
  // an Origin-free Node fetch short-circuits at the auth gate before the write.
  const anon = await postSave();
  if (anon.status !== 401 || errorTypeOf(anon.text) !== "authentication_error") {
    console.error(`[FAIL] A: cookie-free save → ${anon.status} (want 401 authentication_error)`);
    console.error(`  body: ${anon.text.slice(0, 400)}`);
    process.exit(1);
  }
  console.log(`[ok] A — cookie-free save → 401 authentication_error (never 500)`);

  if (LIVE_CONTRACT_ONLY) {
    console.log(`[§8.A] LIVE_CONTRACT_ONLY: skipping B/B2 (need the local-D1 FIXTURE session).`);
    return;
  }

  // B — the seeded RA-3 contract, browser-free: expect 201 + result.docRegisterId.
  // On any non-2xx this is the load-bearing Sprint-1 reproduction/capture.
  const first = await postSave(COOKIE);
  if (!is2xx(first.status)) captureAndExit("B", first);
  const firstId = docIdOf(first.text);
  if (!firstId) {
    console.error(`[FAIL] B: ${first.status} but no docRegisterId in the envelope`);
    console.error(`  body: ${first.text.slice(0, 800)}`);
    process.exit(1);
  }
  console.log(`[ok] B — save → ${first.status} with docRegisterId=${firstId}`);

  // B2 — a second consecutive authed save must also 201 (idempotency / CI-re-run
  // orphan-row guard). Reached only once B passes; a non-2xx here is a valid
  // captured stage (e.g. the missing UNIQUE-collision retry in save.ts's 3b branch).
  const second = await postSave(COOKIE);
  if (!is2xx(second.status)) captureAndExit("B2", second);
  const secondId = docIdOf(second.text);
  if (!secondId) {
    console.error(`[FAIL] B2: ${second.status} but no docRegisterId on the re-run`);
    console.error(`  body: ${second.text.slice(0, 800)}`);
    process.exit(1);
  }
  console.log(`[ok] B2 — consecutive re-run save → ${second.status} with docRegisterId=${secondId}`);

  console.log(`\n[§8.A] all executed doc-register/save runtime acceptance assertions passed.`);
}

void main();
