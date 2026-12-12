/**
 * EBATT-595 §8.A Runtime Acceptance — /api/auth/signup and /api/leads/capture on a REAL Workers
 * preview after signup moved captureLeadAsync onto ctx.waitUntil (Sprint 1) and
 * /api/leads/capture stopped returning integration error strings (Sprint 2).
 *
 * WHY. Both changes sit behind a successful validation; reaching them means a real account
 * (signup) or a real lead (ERPNext Lead, Listmonk subscriber, n8n call, Resend email), which CI
 * must never create. What a preview CAN prove: both routes — signup now imports
 * src/lib/schedule-background.ts — still load in the Worker build and reject invalid input exactly
 * as before. The waitUntil scheduling and the boolean-only pipeline are proven by
 * src/__tests__/signup-lead-capture.test.ts, src/__tests__/lib/schedule-background.test.ts and
 * src/__tests__/leads-capture-route.test.ts, NOT here.
 *
 * Legs (browser-free; no session; every request fails before any outbound call or D1 write):
 *   RA-595a  POST /api/leads/capture, malformed JSON → 400 "Invalid JSON payload", no pipeline
 *   RA-595b  POST /api/leads/capture, schema-invalid body → 400, no pipeline
 *   RA-595c  POST /api/auth/signup, schema-invalid body → 400 "Validation failed" + details
 *            (SignupSchema.parse throws before the env read, rate limit, Turnstile, signupUser)
 *   RA-595d  GET on both routes → 405 "Method not allowed"
 *
 * Legs print `PASS  RA-595<x>` / `FAIL  RA-595<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * `PASS  RA-`; no floor edit). Exit 1 on any FAIL.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-595-lead-capture-response-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Body = {
  success?: unknown;
  error?: unknown;
  details?: unknown;
  pipeline?: unknown;
  requires_verification?: unknown;
};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LEADS = "/api/leads/capture";
const SIGNUP = "/api/auth/signup";
const HTTP_BAD_REQUEST = 400;
const HTTP_METHOD_NOT_ALLOWED = 405;
const ip = `203.0.113.${1 + Math.floor(Math.random() * 254)}`;
// Invalid on purpose: no email address, empty names, consent false — never a lead, never an account.
const BAD_LEAD = JSON.stringify({ email: "not-an-email", fullName: "", calculatorType: "ieee-485" });
const BAD_SIGNUP = JSON.stringify({ email: "not-an-email", first_name: "", last_name: "", consent: false });

let passed = 0;
const failures: string[] = [];

function check(id: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${id} — ${detail}`);
  if (ok) passed += 1;
  else failures.push(id);
}

/** Runs one leg; a thrown error becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<Outcome>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** retries: 0 — a POST is not idempotent. */
function send(path: string, init: RequestInit): Promise<ProbeResponse> {
  return probeFetch(`${BASE_URL}${path}`, init, { retries: 0, label: `ebatt-595 ${init.method ?? "GET"} ${path}` });
}

function post(path: string, body: string): Promise<ProbeResponse> {
  return send(path, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body,
  });
}

function parse(res: ProbeResponse): Body {
  try {
    return JSON.parse(res.text) as Body;
  } catch {
    return {};
  }
}

/** /api/leads/capture: 400, success:false, a non-empty error (optionally exact), no-store, never a `pipeline` key. */
function leadRejected(res: ProbeResponse, exactError?: string): Outcome {
  const body = parse(res);
  const problems: string[] = [];
  if (res.status !== HTTP_BAD_REQUEST) problems.push(`status ${res.status}`);
  if (body.success !== false) problems.push(`success=${String(body.success)}`);
  if (typeof body.error !== "string" || body.error.length === 0) problems.push("no error string");
  if (exactError !== undefined && body.error !== exactError) problems.push(`error ${JSON.stringify(body.error)}`);
  if ("pipeline" in body) problems.push("pipeline present: captureLeadAsync ran");
  if (!(res.headers.get("cache-control") ?? "").includes("no-store")) {
    problems.push(`cache-control ${res.headers.get("cache-control")}`);
  }
  return [problems.length === 0, problems.length ? problems.join("; ") : `400 ${JSON.stringify(body.error)}`];
}

/** /api/auth/signup: 400, success:false, "Validation failed", a non-empty details array, no success-only key. */
function signupRejected(res: ProbeResponse): Outcome {
  const body = parse(res);
  const problems: string[] = [];
  if (res.status !== HTTP_BAD_REQUEST) problems.push(`status ${res.status}`);
  if (body.success !== false) problems.push(`success=${String(body.success)}`);
  if (body.error !== "Validation failed") problems.push(`error ${JSON.stringify(body.error)}`);
  const issues = Array.isArray(body.details) ? body.details.length : 0;
  if (issues === 0) problems.push("no validation details");
  if ("requires_verification" in body) problems.push("requires_verification present: signupUser ran");
  return [problems.length === 0, problems.length ? problems.join("; ") : `400 "Validation failed" (${issues} issue(s))`];
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-595 signup + lead-capture probe → ${BASE_URL} (cf-connecting-ip ${ip}); no request reaches signupUser or captureLeadAsync`);
  await leg("RA-595a", async () => leadRejected(await post(LEADS, "{"), "Invalid JSON payload"));
  await leg("RA-595b", async () => leadRejected(await post(LEADS, BAD_LEAD)));
  await leg("RA-595c", async () => signupRejected(await post(SIGNUP, BAD_SIGNUP)));
  await leg("RA-595d", async () => {
    const found: string[] = [];
    for (const path of [LEADS, SIGNUP]) {
      const res = await send(path, { method: "GET" });
      if (res.status !== HTTP_METHOD_NOT_ALLOWED || parse(res).error !== "Method not allowed") {
        found.push(`${path}: ${res.status} ${res.text.slice(0, 80)}`);
      }
    }
    return [found.length === 0, found.length ? found.join("; ") : "both routes load in the Worker and answer GET with 405"];
  });

  const run = passed + failures.length;
  console.log(`RA-595: ${passed}/${run} passed${failures.length ? `; failed: ${failures.join(", ")}` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-595 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
