/**
 * EBATT-487 §8.A runtime acceptance — browser-free, deterministic gate (#923).
 *
 * Proves the two unit conversions at the `calculateIEEE485BatterySize` call site
 * in src/lib/workflow/phase-executors.ts hold on a REAL Workers runtime
 * (opennextjs-cloudflare preview → workerd + local D1), not just under vitest
 * mocks. Sprint 1 pinned 120/115 against the real engine in a unit test; this
 * drives the same numbers through the real HTTP route — the only evidence the
 * §8.A gate accepts (drawings-500, #304).
 *
 * It builds its own fixture over HTTP as the seeded E2E session — create project
 * (48 V) → start workflow → execute `load-profile` (one 500 W / 480 min load at
 * 25 °C) → advance → execute `ieee485-calc` — and asserts EXACT capacities:
 *   RA-3  designMargin 0.15    ⇒ requiredCellCapacity === 120
 *   RA-6  designMargin omitted ⇒ schema default 0.10 ⇒ === 115
 *   RA-4  peakCurrent within 1e-9 of 10.416666666666666 (pins watts→kW)
 *   RA-5  designMargin echoed as 1.15 (pins fraction→factor)
 *   RA-7  the capacity is a number, and is neither 11 nor 10417
 * No magnitude bands: an 11 Ah undersize is "tens of Ah" and would pass one.
 *
 * WHAT THIS PROBE DOES NOT COVER — do not word any handoff or as-built to imply
 * otherwise: it touches NO UI surface, no PDF, and NOT the AI-assistant tool
 * path (which additionally requires a `workflowId` on the chat request,
 * src/app/api/v1/ai/chat/route.ts:474-490). It exercises the REST workflow
 * execute route only.
 *
 * Prereqs (see .github/workflows/e2e-runtime-acceptance.yml): apply the local D1
 * migrations, run scripts/seed-runtime-acceptance-e2e.ts (it exports
 * E2E_SESSION_COOKIE), start `npm run preview:local -- --port 8787` (CI uses
 * 8788), then run this file under tsx with BASE_URL pointing at that port.
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints status + observed body).
 */
import { probeFetch } from "./lib/probe-fetch";
import { responseDetail } from "./lib/probe-response-detail";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// `localhost`, never `127.0.0.1`: the CORS gate at auth-middleware.ts:94-106
// matches `origin.startsWith("http://localhost:")`.
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE;

/** The spec §8.A fixture: 500 W for 480 min on a 48 V VRLA string at 25 °C. */
const LOAD_WATTS = 500;
const DURATION_MINUTES = 480;
const SYSTEM_VOLTAGE = 48;
const AMBIENT_C = 25;
const CAPACITY_MARGIN_015 = 120;
const CAPACITY_DEFAULT_MARGIN = 115;
const PEAK_CURRENT_A = 10.416666666666666;
const PEAK_TOLERANCE = 1e-9;

/**
 * Only the fields the legs read. The payload sits at `result`, NOT at the top
 * level — response.ts:42-53 wraps the executor's `{ success, data }`
 * (phase-executors.ts:117-121, passed through unchanged at orchestrator.ts:207),
 * so the capacity is at `body.result.data.requiredCellCapacity`. `body.data.*`
 * is `undefined`, which is why RA-7 carries a `typeof` guard below.
 */
interface Envelope {
  result?: { id?: unknown; newPhase?: unknown; data?: Record<string, unknown> };
}
interface Res { status: number; body: Envelope | null; text: string }

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** RA-0: a fixture step must be 2xx; on failure print the step, its status and a body slice. */
function fixtureOk(tag: string, step: string, res: Res): boolean {
  const ok = res.status >= 200 && res.status < 300;
  check(`RA-0 ${tag} ${step} → 2xx`, ok, responseDetail(res.status, res.text, 200));
  return ok;
}

async function post(path: string, body: unknown, cookie: string, label: string): Promise<Res> {
  // Retries stay 0 (probeFetch's default): every POST here creates rows and is
  // NOT idempotent — probe-fetch SPEC §4.3, verify-expert-confirmation-runtime.ts:46-47.
  const headers = { "content-type": "application/json", cookie };
  const init = { method: "POST", headers, body: JSON.stringify(body) };
  const res = await probeFetch(`${BASE_URL}${path}`, init, { label });
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    /* a non-JSON body stays null and is printed in the failing leg's detail */
  }
  return { status: res.status, body: parsed, text: res.text };
}

/**
 * Steps 1-5 for one designMargin case. Returns the step-5 `ieee485-calc`
 * response plus the two fixture facts RA-2 asserts.
 */
async function sizeOneCase(
  cookie: string,
  tag: string,
  designMargin?: number,
): Promise<{ calc: Res; projectId: unknown; newPhase: unknown }> {
  const project = { name: `EBATT-487 RA ${tag}`, systemVoltage: SYSTEM_VOLTAGE };
  const created = await post("/api/v1/workflow/projects", project, cookie, `${tag} create project`);
  const projectId = created.body?.result?.id;
  // A failed fixture step returns early with `calc` = that response, so RA-2..RA-7 FAIL.
  if (!fixtureOk(tag, "create project", created) || typeof projectId !== "string") {
    return { calc: created, projectId, newPhase: undefined };
  }

  const base = `/api/v1/workflow/projects/${projectId}/workflow`;
  const started = await post(base, {}, cookie, `${tag} start workflow`);
  if (!fixtureOk(tag, "start workflow", started)) return { calc: started, projectId, newPhase: undefined };
  const profile = {
    loads: [
      { name: "RA load", powerWatts: LOAD_WATTS, durationMinutes: DURATION_MINUTES, priority: 1 },
    ],
    ambientTemperatureC: AMBIENT_C,
    designAutonomyMinutes: DURATION_MINUTES,
    // Omit the key entirely in the default case so schemas.ts:50's `.default(0.10)`
    // is what applies — passing 0.10 explicitly would not exercise that path.
    ...(designMargin === undefined ? {} : { designMargin }),
  };
  const loaded = await post(`${base}/execute`, profile, cookie, `${tag} load-profile`);
  if (!fixtureOk(tag, "load-profile", loaded)) return { calc: loaded, projectId, newPhase: undefined };
  const advanced = await post(`${base}/advance`, {}, cookie, `${tag} advance`);
  if (!fixtureOk(tag, "advance", advanced)) return { calc: advanced, projectId, newPhase: undefined };
  // ieee485-calc takes no input (execute/route.ts:121).
  const calc = await post(`${base}/execute`, {}, cookie, `${tag} ieee485-calc`);
  return { calc, projectId, newPhase: advanced.body?.result?.newPhase };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-487 workflow IEEE 485 unit parity against ${BASE_URL}`);

  // RA-1 — a missing cookie is a hard failure, never a skip (EBATT-395: a
  // skipped leg is a green tick over an unrun assertion).
  if (!SESSION) {
    console.error("[§8.A] FAILED: RA-1 E2E_SESSION_COOKIE is unset — run the seed step first");
    process.exit(1);
  }
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
  const runId = Date.now().toString(36);

  const a = await sizeOneCase(cookie, `margin015-${runId}`, 0.15);
  const b = await sizeOneCase(cookie, `default-${runId}`);
  const { requiredCellCapacity: cap, peakCurrent: peak, designMargin: margin } =
    a.calc.body?.result?.data ?? {};
  const capDefault = b.calc.body?.result?.data?.requiredCellCapacity;

  check("RA-2 fixture built over HTTP: project created and advance reports 'ieee485-calc'",
    typeof a.projectId === "string" && a.newPhase === "ieee485-calc",
    `projectId=${JSON.stringify(a.projectId)} newPhase=${JSON.stringify(a.newPhase)}`);

  check(`RA-3 designMargin 0.15 → HTTP 200 and requiredCellCapacity === ${CAPACITY_MARGIN_015} exactly`,
    a.calc.status === 200 && cap === CAPACITY_MARGIN_015,
    `status=${a.calc.status} capacity=${JSON.stringify(cap)} body=${JSON.stringify(a.calc.body)}`);
  check(`RA-4 peakCurrent within ${PEAK_TOLERANCE} of ${PEAK_CURRENT_A} (pins watts→kW)`,
    typeof peak === "number" && Math.abs(peak - PEAK_CURRENT_A) < PEAK_TOLERANCE,
    `got ${JSON.stringify(peak)}`);
  check("RA-5 designMargin echoed as the factor 1.15 (pins fraction→factor end to end)",
    margin === 1.15, `got ${JSON.stringify(margin)}`);
  check(`RA-6 designMargin omitted → schema default 0.10 → requiredCellCapacity === ${CAPACITY_DEFAULT_MARGIN} exactly`,
    b.calc.status === 200 && capDefault === CAPACITY_DEFAULT_MARGIN,
    `status=${b.calc.status} capacity=${JSON.stringify(capDefault)} body=${JSON.stringify(b.calc.body)}`);

  // The `typeof` guard is load-bearing: `undefined !== 11 && undefined !== 10417`
  // is `true`, so negations alone would pass green on a wrong property path.
  check("RA-7 capacity is a number and is neither 11 (watts-only fix) nor 10417 (both defects)",
    typeof cap === "number" && cap !== 11 && cap !== 10417,
    `got ${JSON.stringify(cap)}`);

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] EBATT-487 workflow unit parity: all assertions passed.");
}

void main();
