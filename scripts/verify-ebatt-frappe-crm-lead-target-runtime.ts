/**
 * EBATT-FRAPPE-CRM §8.A Runtime Acceptance — the commercial-licence enquiry route and /api/contact on
 * a REAL Workers preview built with LEAD_CRM_TARGET=frappe-crm and CRM_URL set (wrangler.jsonc) and
 * no CRM_API_* secret (.dev.vars).
 *
 * WHY. A successful write lands in a production CRM (crm.ethospower.ai), which CI must never touch.
 * What a preview CAN prove: the licence route — which now imports the Frappe CRM client and the
 * target switch — loads in the Worker build, refuses a valid enquiry with a visible 503 before any
 * network call, and validates exactly as before; /api/contact (whose capture.ts gained the CRM
 * import in Sprint 2) still loads and rejects invalid input. RA-FCRMa's 503 shows only that SOME
 * client factory refused: on this preview the ERPNext factory would refuse too, so the leg does
 * NOT prove which branch ran. That the CRM branch is selected is proven by
 * src/__tests__/api/commercial-licence-enquiry-route.test.ts (the Frappe CRM target describe);
 * delivery to the CRM is proven by the operator live check (SPEC §8.A), never here.
 *
 * Legs (browser-free; no session; every request fails before any outbound call):
 *   RA-FCRMa  POST /api/v1/commercial-licence/enquiries, valid enquiry → 503
 *             "Service temporarily unavailable", success:false, no submitted value echoed
 *   RA-FCRMb  POST the same route, malformed JSON → 400 validation_error (unchanged)
 *   RA-FCRMc  POST /api/contact, schema-invalid body → 400, success:false, no pipeline (ONE POST:
 *             the route counts 5 POSTs per hour per isolate)
 *
 * cf-connecting-ip is drawn from TEST-NET-2 (198.51.100.x) so it never shares a rate-limit bucket
 * with the 579/591/595 probes (203.0.113.x) on the same CI preview.
 *
 * Legs print `PASS  RA-FCRM<x>` / `FAIL  RA-FCRM<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * `PASS  RA-`; no floor edit). Exit 1 on any FAIL.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-frappe-crm-lead-target-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Body = { success?: unknown; error?: unknown; pipeline?: unknown };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LICENCE = "/api/v1/commercial-licence/enquiries";
const CONTACT = "/api/contact";
const HTTP_BAD_REQUEST = 400;
const HTTP_SERVICE_UNAVAILABLE = 503;
const ip = `198.51.100.${1 + Math.floor(Math.random() * 254)}`;
// Valid on purpose (fixed example.com address): the preview has no CRM credentials, so it is refused.
const ENQUIRY = {
  name: "RA FCRM probe",
  company: "RA FCRM probe co",
  email: "ra-fcrm-probe@example.com",
  message: "RA-FCRM probe enquiry",
};
// Invalid on purpose (RA-591's BAD_CONTACT): no email address — never a lead.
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

/** retries: 0 — a POST is not idempotent, and both routes rate-limit by IP. */
function post(path: string, body: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}${path}`,
    { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body },
    { retries: 0, label: `ebatt-frappe-crm POST ${path}` },
  );
}

function parse(res: ProbeResponse): Body {
  try {
    return JSON.parse(res.text) as Body;
  } catch (error) {
    // Not JSON: the caller reports the status and the missing fields.
    console.log(`  (body is not JSON: ${error instanceof Error ? error.message : String(error)})`);
    return {};
  }
}

/** The apiError envelope: { success:false, error:{ type, message } }. */
function errorField(body: Body, key: "type" | "message"): unknown {
  return typeof body.error === "object" && body.error !== null ? (body.error as Record<string, unknown>)[key] : undefined;
}

function licenceRefused(res: ProbeResponse): Outcome {
  const body = parse(res);
  const problems: string[] = [];
  if (res.status !== HTTP_SERVICE_UNAVAILABLE) problems.push(`status ${res.status}`);
  if (body.success !== false) problems.push(`success=${String(body.success)}`);
  if (errorField(body, "message") !== "Service temporarily unavailable") {
    problems.push(`message ${JSON.stringify(errorField(body, "message"))}`);
  }
  const echoed = Object.values(ENQUIRY).filter((v) => res.text.includes(v));
  if (echoed.length) problems.push(`${echoed.length} submitted value(s) echoed`);
  return [problems.length === 0, problems.length ? problems.join("; ") : "503 before any CRM call; nothing echoed"];
}

function licenceMalformed(res: ProbeResponse): Outcome {
  const body = parse(res);
  const ok = res.status === HTTP_BAD_REQUEST && body.success === false && errorField(body, "type") === "validation_error";
  return [ok, `${res.status} ${JSON.stringify(errorField(body, "type"))}`];
}

function contactRejected(res: ProbeResponse): Outcome {
  const body = parse(res);
  const problems: string[] = [];
  if (res.status !== HTTP_BAD_REQUEST) problems.push(`status ${res.status}`);
  if (body.success !== false) problems.push(`success=${String(body.success)}`);
  if ("pipeline" in body) problems.push("pipeline present: captureLeadAsync ran");
  return [problems.length === 0, problems.length ? problems.join("; ") : "400, no pipeline"];
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-FRAPPE-CRM lead-target probe → ${BASE_URL} (cf-connecting-ip ${ip}); no request reaches a CRM`);
  await leg("RA-FCRMa", async () => licenceRefused(await post(LICENCE, JSON.stringify(ENQUIRY))));
  await leg("RA-FCRMb", async () => licenceMalformed(await post(LICENCE, "{not json")));
  await leg("RA-FCRMc", async () => contactRejected(await post(CONTACT, BAD_CONTACT)));

  const run = passed + failures.length;
  console.log(`RA-FCRM: ${passed}/${run} passed${failures.length ? `; failed: ${failures.join(", ")}` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-FRAPPE-CRM probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
