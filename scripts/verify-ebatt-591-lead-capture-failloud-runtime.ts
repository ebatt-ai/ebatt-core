/**
 * EBATT-591 §8.A Runtime Acceptance — the lead-capture routes on a REAL Workers preview after
 * capture.ts gained its failure log line (Sprint 1) and CRM-failure alert (Sprint 2).
 *
 * WHY. The new behaviour sits behind a successful validation; reaching it means a real lead (a
 * real ERPNext Lead, Listmonk subscriber, n8n call, Resend email), which CI must never create.
 * What a preview CAN prove: /api/leads/capture and /api/contact — both import capture.ts at module
 * top level — still load in the Worker build and reject invalid input exactly as before, and no
 * request reached captureLeadAsync (no `pipeline` key). The log line and the alert are proven by
 * src/__tests__/lead-pipeline-failure-signals.test.ts, NOT here.
 *
 * Legs (browser-free; no session; every request fails before any outbound call):
 *   RA-591a  POST /api/leads/capture, malformed JSON → 400 "Invalid JSON payload"
 *   RA-591b  POST /api/leads/capture, schema-invalid body → 400, no pipeline
 *   RA-591c  POST /api/contact, schema-invalid body → 400, no pipeline (ONE POST: the route counts
 *            every POST against 5/hour before validation; per-run TEST-NET-3 cf-connecting-ip)
 *   RA-591d  GET on both routes → 405 "Method not allowed"
 *
 * Legs print `PASS  RA-591<x>` / `FAIL  RA-591<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * `PASS  RA-`; no floor edit). Exit 1 on any FAIL.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-591-lead-capture-failloud-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Body = { success?: unknown; error?: unknown; pipeline?: unknown };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LEADS = "/api/leads/capture";
const CONTACT = "/api/contact";
const HTTP_BAD_REQUEST = 400;
const HTTP_METHOD_NOT_ALLOWED = 405;
const ip = `203.0.113.${1 + Math.floor(Math.random() * 254)}`;
// Invalid on purpose — no email address anywhere, never a lead.
const BAD_LEAD = JSON.stringify({ email: "not-an-email", fullName: "", calculatorType: "ieee-485" });
const BAD_CONTACT = JSON.stringify({ name: "", email: "not-an-email", interest: "General Inquiry", message: "short" });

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

/** retries: 0 — a POST is not idempotent, and /api/contact counts every one. */
function send(path: string, init: RequestInit): Promise<ProbeResponse> {
  return probeFetch(`${BASE_URL}${path}`, init, { retries: 0, label: `ebatt-591 ${init.method ?? "GET"} ${path}` });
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

/** 400, success:false, a non-empty error (optionally exact), no-store, and never a `pipeline` key. */
function rejected(res: ProbeResponse, exactError?: string): Outcome {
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

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-591 lead-capture probe → ${BASE_URL} (cf-connecting-ip ${ip}); no request reaches captureLeadAsync`);
  await leg("RA-591a", async () => rejected(await post(LEADS, "{"), "Invalid JSON payload"));
  await leg("RA-591b", async () => rejected(await post(LEADS, BAD_LEAD)));
  await leg("RA-591c", async () => rejected(await post(CONTACT, BAD_CONTACT)));
  await leg("RA-591d", async () => {
    const found: string[] = [];
    for (const path of [LEADS, CONTACT]) {
      const res = await send(path, { method: "GET" });
      if (res.status !== HTTP_METHOD_NOT_ALLOWED || parse(res).error !== "Method not allowed") {
        found.push(`${path}: ${res.status} ${res.text.slice(0, 80)}`);
      }
    }
    return [found.length === 0, found.length ? found.join("; ") : "both routes load in the Worker and answer GET with 405"];
  });

  const run = passed + failures.length;
  console.log(`RA-591: ${passed}/${run} passed${failures.length ? `; failed: ${failures.join(", ")}` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-591 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
