/**
 * EBATT-598 §8.A Runtime Acceptance — /api/v1/ai/chat and /api/leads/capture on a REAL Workers
 * preview after capture.ts began logging webhook failures (Sprint 1) and the chat route replaced
 * its private scheduleBackground with src/lib/schedule-background.ts (Sprint 2). #1425.
 *
 * WHY. Both changes are observability and refactor only, with no reachable response change. The
 * new lines fire only on a real webhook failure (needs a real lead) or a throwing waitUntil (not
 * provokable from outside the Worker). What a preview CAN prove: both routes still load in the
 * Worker build and answer invalid input as before. The lines themselves are proven by
 * src/__tests__/lead-pipeline-failure-signals.test.ts, src/__tests__/lib/fire-webhook.test.ts and
 * src/__tests__/ai/chat-route-persistence.test.ts group (h), NOT here.
 *
 * Legs (browser-free; no session; never a model call or captureLeadAsync):
 *   RA-598a  POST /api/v1/ai/chat without `messages` → < 500, or the in-handler 503
 *            "AI service not configured" (CI binds no ANTHROPIC_API_KEY; the route answers at
 *            step 1, before auth, so reaching it proves the module graph imported)
 *   RA-598b  POST /api/leads/capture, schema-invalid body → 400, success:false, no `pipeline`
 *
 * Legs print `PASS  RA-598<x>` / `FAIL  RA-598<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * `PASS  RA-`; no floor edit). Exit 1 on any FAIL.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-598-webhook-log-chat-schedule-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT = "/api/v1/ai/chat";
const LEADS = "/api/leads/capture";
const HTTP_BAD_REQUEST = 400;
const HTTP_SERVER_ERROR = 500;
const HTTP_SERVICE_UNAVAILABLE = 503;
const ip = `203.0.113.${1 + Math.floor(Math.random() * 254)}`;
// Deliberately missing `messages`: the chat route answers without a model call.
const CHAT_BODY = JSON.stringify({ ebatt598: "module-graph liveness probe, no model call" });
// Invalid on purpose: no email address, empty name — never a lead.
const BAD_LEAD = JSON.stringify({ email: "not-an-email", fullName: "", calculatorType: "ieee-485" });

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
function post(path: string, body: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}${path}`,
    { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body },
    { retries: 0, label: `ebatt-598 POST ${path}` },
  );
}

function slice(text: string): string {
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

/** RA-598a: the in-handler no-key 503 counts as loaded; any other 5xx means the route failed to import. */
function chatLoaded(res: ProbeResponse): Outcome {
  const noKey = res.status === HTTP_SERVICE_UNAVAILABLE && res.text.includes("AI service not configured");
  const ok = res.status > 0 && (res.status < HTTP_SERVER_ERROR || noKey);
  return [ok, `${res.status} ${slice(res.text)}`];
}

/** RA-598b: 400, success:false, a non-empty error, never a `pipeline` key. */
function leadRejected(res: ProbeResponse): Outcome {
  let body: { success?: unknown; error?: unknown; pipeline?: unknown } = {};
  try {
    body = JSON.parse(res.text) as typeof body;
  } catch {
    // asserted below
  }
  const problems: string[] = [];
  if (res.status !== HTTP_BAD_REQUEST) problems.push(`status ${res.status}`);
  if (body.success !== false) problems.push(`success=${String(body.success)}`);
  if (typeof body.error !== "string" || body.error.length === 0) problems.push("no error string");
  if ("pipeline" in body) problems.push("pipeline present: captureLeadAsync ran");
  return [problems.length === 0, problems.length ? problems.join("; ") : `400 ${JSON.stringify(body.error)}`];
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-598 chat + lead-capture probe → ${BASE_URL} (cf-connecting-ip ${ip}); no model call, no lead`);
  await leg("RA-598a", async () => chatLoaded(await post(CHAT, CHAT_BODY)));
  await leg("RA-598b", async () => leadRejected(await post(LEADS, BAD_LEAD)));

  const run = passed + failures.length;
  console.log(`RA-598: ${passed}/${run} passed${failures.length ? `; failed: ${failures.join(", ")}` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-598 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
