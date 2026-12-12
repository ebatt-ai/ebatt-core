/**
 * EBATT-BUGFIX-1520 §8.A Runtime Acceptance — a failed project API call on the
 * real Worker answers with the `apiError` envelope, and the client's own
 * `apiErrorMessage` reads its string message (never "[object Object]").
 *
 * Browser-free, over HTTP. Runs against a real opennext/workerd preview
 * (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- ebatt-bugfix-1520-error-message
 *
 * Legs:
 *   RA-1520a  POST /api/v1/projects, no cookie, no Origin header, body
 *             {"name":"ra-1520"} → 401, a JSON envelope with success === false
 *             and a non-empty string error.message.
 *   RA-1520b  apiErrorMessage(<RA-1520a's real Worker body>, 401) equals
 *             body.error.message and does not contain "[object". FAILs (never
 *             skips) when RA-1520a produced no parseable body.
 *   RA-1520c  PATCH /api/v1/projects/does-not-exist, no cookie (another provider
 *             path) → 401 envelope with a string message, and apiErrorMessage
 *             on it equals body.error.message without "[object".
 *
 * NO Origin header is sent (the realistic same-origin server path). The
 * preview's wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46)
 * presents an Origin of BASE_URL as a non-tenant origin, so auth-middleware.ts
 * answers it with a 403 before the 401 this probe asserts.
 *
 * Anonymous only: no session cookie, no seed, no D1 writes. Authentication runs
 * before the write-rate limiter, so no rate-limited write is consumed. The
 * expected message varies by tenant, so the probe asserts equality with
 * body.error.message, never a hard-coded string.
 *
 * What it does not prove: the React rendering of the message in the New Project
 * modal — vitest covers that (project-create-modal.test.tsx renders err.message).
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { apiErrorMessage } from "../src/lib/api/client-error-message";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_UNAUTHORIZED = 401;
const PROJECTS_PATH = "/api/v1/projects";
const MISSING_ID = "does-not-exist";
const REQUEST_BODY = JSON.stringify({ name: "ra-1520" });
const OBJECT_MARKER = "[object";

interface EnvelopeResult { status: number; body: unknown; message: string | null; type: string | null }

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

async function leg(name: string, run: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await run();
    check(name, ok, detail);
  } catch (err) {
    check(name, false, `transport error — ${String(err)}`);
  }
}

/** One anonymous JSON request; parses the body and pulls out the envelope's error fields. */
async function anonymousRequest(method: string, path: string): Promise<EnvelopeResult> {
  const r = await probeFetch(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" }, // no Origin — see header comment
    body: REQUEST_BODY,
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-BUGFIX-1520 ${method} ${path}` });
  let body: unknown = null;
  try { body = JSON.parse(r.text); } catch { body = null; } // non-JSON reported via message === null
  const err = (body as { error?: { message?: unknown; type?: unknown } } | null)?.error;
  const message = typeof err?.message === "string" && err.message.trim().length > 0 ? err.message : null;
  const type = typeof err?.type === "string" ? err.type : null;
  return { status: r.status, body, message, type };
}

function isEnvelope401(r: EnvelopeResult): boolean {
  const success = (r.body as { success?: unknown } | null)?.success;
  return r.status === HTTP_UNAUTHORIZED && success === false && r.message !== null;
}

/** apiErrorMessage on a real Worker body equals its error.message and is never "[object …]". */
function clientReads(r: EnvelopeResult): [boolean, string] {
  const out = apiErrorMessage(r.body, r.status);
  const ok = r.message !== null && out === r.message && !out.includes(OBJECT_MARKER);
  return [ok, `apiErrorMessage=${JSON.stringify(out)} error.message=${JSON.stringify(r.message)}`];
}

let createResult: EnvelopeResult | null = null;

async function anonymousCreate(): Promise<[boolean, string]> {
  const r = await anonymousRequest("POST", PROJECTS_PATH);
  createResult = r;
  return [isEnvelope401(r), `status=${r.status} error.type=${r.type} error.message=${JSON.stringify(r.message)}`];
}

async function clientReadsCreate(): Promise<[boolean, string]> {
  if (createResult === null) return [false, "RA-1520a produced no response body"];
  if (createResult.body === null) return [false, `RA-1520a body was not JSON (status=${createResult.status})`];
  return clientReads(createResult);
}

async function anonymousPatch(): Promise<[boolean, string]> {
  const r = await anonymousRequest("PATCH", `${PROJECTS_PATH}/${MISSING_ID}`);
  const [readsOk, readsDetail] = clientReads(r);
  return [isEnvelope401(r) && readsOk, `status=${r.status} error.type=${r.type} ${readsDetail}`];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1520 §8.A project error-message probe against ${BASE_URL}`);

  await leg("RA-1520a anonymous POST /api/v1/projects returns the 401 apiError envelope", anonymousCreate);
  await leg("RA-1520b apiErrorMessage reads the real Worker body's error.message", clientReadsCreate);
  await leg("RA-1520c anonymous PATCH /api/v1/projects/<id> envelope read by apiErrorMessage", anonymousPatch);

  if (failures.length > 0) {
    console.error(`EBATT-BUGFIX-1520 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-BUGFIX-1520 §8.A: all legs passed (RA-1520a–c)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
