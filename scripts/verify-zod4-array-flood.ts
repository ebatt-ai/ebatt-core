/**
 * §8.A EBATT-748 (programme a9g-deps D6) and EBATT-BUGFIX-2299: zod 4.6.6 on a real Workers
 * preview — the array-flood fix of GHSA-mrhx-c7xc-m3w5 (Dependabot alert 138) and the worker's
 * answer to a flood against a schema that still has no maximum.
 *
 *   RA-F1  POST /api/v1/calculate/ieee485, no cookie, `loads` = 100,000 zeros. The schema caps
 *          `loads` at 50. → 400, success false, error.type "validation_error", and
 *          error.details.issues is exactly [{ path: "loads", message: "Maximum 50 load steps allowed" }].
 *          zod before 4.6.6 (3.x included) parses every element first and answers 100,001 issues,
 *          so this leg fails on any build without the fix.
 *   RA-F2  POST /api/v1/hybrid/simulations as the fixture user, battery.currents = 100,000 strings.
 *          `currents` is capped at 50 since EBATT-BUGFIX-2299 (MAX_DISCHARGE_POINTS), so zod 4
 *          short-circuits → 400 validation_error with exactly ONE issue at ["battery", "currents"].
 *          Before the cap it answered 100,000 issues, one per element.
 *   RA-F5  POST /api/v1/equipment-racks/optimize, no cookie, `profileIds` = 100,000 × "x".
 *          `profileIds` has .min(1) and no cap, and the route returns its issues through apiError,
 *          whose details.issues is bounded at 20 by EBATT-BUGFIX-2299. → 400 validation_error with
 *          exactly 20 issues, details.issueCount 100000, details.issuesTruncated true, and a body
 *          under 20,000 bytes. Chosen because it is cookieless (each request mints a fresh anon id,
 *          so the metered `equipmentrack` scope never runs out) and is off the simulations quota;
 *          it writes one anon_calc_quota row per run, like RA-1536.
 *   RA-F3  POST /api/v1/calculate/ieee485, no cookie, a valid body → 200, success true.
 *   RA-F4  POST /api/v1/hybrid/simulations as the fixture user, a valid body → 200 and a string
 *          result.id; the row is deleted by exact id afterwards (cleanup, not a leg).
 *
 * F3/F4 run after the floods, so they also prove the worker still serves both routes.
 * F2/F4 send the fixture session (E2E_SESSION_COOKIE, shared leg 0300): the simulations route
 * allows 10 POSTs an hour per user, counted before validation, and the shared `anonymous` bucket is
 * already spent by verify-ebatt-391-runtime, verify-hybrid-unmet-referral, verify-hybrid-verify-ext,
 * verify-mt-bf3-hybrid-ownership and verify-zod4-readiness. Without the cookie F2/F4 FAIL; they
 * never skip.
 * F1/F3/F5 send no cookie: each request mints a fresh anon id, so the anon quota never runs out.
 *
 * Usage: BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> npm run verify -- zod4-array-flood
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) as a literal: no src/ imports in probes. */
const SESSION_COOKIE_NAME = "ebatt_session";
const IEEE485_PATH = "/api/v1/calculate/ieee485";
const SIMULATIONS_PATH = "/api/v1/hybrid/simulations";
const EQUIPMENT_RACKS_PATH = "/api/v1/equipment-racks/optimize";
const FLOOD = 100_000;
/** MAX_VALIDATION_ISSUES (src/lib/api/response.ts) as a literal: no src/ imports in probes. */
const ISSUE_CAP = 20;
const BODY_LIMIT_BYTES = 20_000;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const POST_TIMEOUT_MS = 60_000;
const LOADS_CAP_MESSAGE = "Maximum 50 load steps allowed";
const NO_SESSION = "E2E_SESSION_COOKIE unset (shared leg 0300 seeds it)";

/** Literal copy of VALID_BODY in scripts/verify-ebatt-363-anon-quota-runtime.ts. */
const IEEE485_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 500,
      current: (500 * 1000) / 48,
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "Runtime probe load",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** Literal copy of SIMULATION_BODY in scripts/verify-zod4-readiness.ts. */
const SIMULATION_BODY = {
  topology: 1,
  controlMode: 1,
  latitude: -33.8,
  load: {
    summerLoad: Array(24).fill(40),
    winterLoad: Array(24).fill(35),
    summerSigma: 0.1,
    winterSigma: 0.1,
    hemisphere: "south",
  },
  generator: { nGen: 1, pGen: 60, lMin: 0.4, eFuel: 0.27, chgEff: 0.95, cFuel: 1.5 },
} as const;

/** Every battery field valid except `currents` (values from scripts/verify-hybrid-unmet-referral.ts). */
const BATTERY_WITHOUT_CURRENTS = {
  nBatt: 4,
  vDc: 48,
  times: [5, 10, 20],
  socMin: 0.3,
  socCyc: 0.8,
  soc0: 0.1,
  effConv: 0.95,
  pSet: 0,
  tSet: [0, 0],
} as const;

type Json = Record<string, unknown>;

interface Reply {
  status: number;
  json: Json | null;
  text: string;
}

const probe = createProbe("[§8.A] EBATT-748 / EBATT-BUGFIX-2299 zod array flood");

/** The simulation F4 created, deleted after the legs. Null when F4 failed. */
let simulationId: string | null = null;

function asRecord(value: unknown): Json | null {
  return value !== null && typeof value === "object" ? (value as Json) : null;
}

function sessionHeaders(): Record<string, string> {
  return { cookie: `${SESSION_COOKIE_NAME}=${SESSION}` };
}

/** POST a JSON body, retries 0 (a POST is not idempotent). */
async function post(path: string, body: unknown, label: string, headers: Record<string, string> = {}): Promise<Reply> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL, ...headers },
      body: JSON.stringify(body),
    },
    { retries: 0, label: `EBATT-748 ${label}`, timeoutMs: POST_TIMEOUT_MS },
  );
  try {
    return { status: res.status, json: JSON.parse(res.text) as Json, text: res.text };
  } catch (error) {
    void error;
    return { status: res.status, json: null, text: res.text };
  }
}

/** `error.details.issues` of the envelope (src/lib/api/response.ts), or null when absent. */
function issuesOf(json: Json | null): unknown[] | null {
  const issues = asRecord(asRecord(json?.error)?.details)?.issues;
  return Array.isArray(issues) ? issues : null;
}

/** `error.details` of the envelope, or null when absent. */
function detailsOf(json: Json | null): Json | null {
  return asRecord(asRecord(json?.error)?.details);
}

function head(text: string): string {
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

function verdict(problems: string[]): LegVerdict {
  return problems.length === 0 ? null : problems.join("; ");
}

/** What every refused flood must show: 400, success false, a validation_error. */
function refusal(reply: Reply): string[] {
  const problems: string[] = [];
  const type = asRecord(reply.json?.error)?.type;
  if (reply.status !== HTTP_BAD_REQUEST) problems.push(`status ${reply.status} (${head(reply.text)})`);
  if (reply.json?.success !== false) problems.push(`success=${String(reply.json?.success)}`);
  if (type !== "validation_error") problems.push(`error.type ${JSON.stringify(type)}`);
  return problems;
}

function samePath(path: unknown, want: readonly unknown[]): boolean {
  return Array.isArray(path) && path.length === want.length && path.every((part, i) => part === want[i]);
}

async function legF1(): Promise<LegVerdict> {
  const reply = await post(IEEE485_PATH, { loads: Array<number>(FLOOD).fill(0), batteryType: "vrla" }, "RA-F1");
  const problems = refusal(reply);
  const issues = issuesOf(reply.json);
  const only = asRecord(issues?.[0]);
  if (issues?.length !== 1) problems.push(`issues ${issues === null ? "missing" : issues.length} (want 1)`);
  else if (only?.path !== "loads" || only?.message !== LOADS_CAP_MESSAGE) problems.push(`issue ${JSON.stringify(only)}`);
  return verdict(problems);
}

async function legF2(): Promise<LegVerdict> {
  if (!SESSION) return NO_SESSION;
  const body = { ...SIMULATION_BODY, battery: { ...BATTERY_WITHOUT_CURRENTS, currents: Array<string>(FLOOD).fill("x") } };
  const started = Date.now();
  const reply = await post(SIMULATIONS_PATH, body, "RA-F2", sessionHeaders());
  console.log(`RA-F2 answer: ${reply.text.length} chars in ${Date.now() - started} ms`);
  const problems = refusal(reply);
  const issues = issuesOf(reply.json);
  if (issues?.length !== 1) problems.push(`issues ${issues === null ? "missing" : issues.length} (want 1)`);
  else if (!samePath(asRecord(issues[0])?.path, ["battery", "currents"])) problems.push(`issue ${JSON.stringify(issues[0])}`);
  return verdict(problems);
}

/** Uncapped array through apiError: the response bound cuts it to ISSUE_CAP and says how many it cut. */
async function legF5(): Promise<LegVerdict> {
  const body = {
    profileIds: Array<string>(FLOOD).fill("x"),
    demand: { explicit: [{ componentId: "probe-component", quantity: 1 }] },
  };
  const started = Date.now();
  const reply = await post(EQUIPMENT_RACKS_PATH, body, "RA-F5");
  console.log(`RA-F5 answer: ${reply.text.length} chars in ${Date.now() - started} ms`);
  const problems = refusal(reply);
  const details = detailsOf(reply.json);
  const issues = issuesOf(reply.json);
  if (issues?.length !== ISSUE_CAP) problems.push(`issues ${issues === null ? "missing" : issues.length} (want ${ISSUE_CAP})`);
  const stray = (issues ?? []).findIndex((issue, i) => asRecord(issue)?.path !== `profileIds.${i}`);
  if (stray !== -1) problems.push(`issue ${stray} ${JSON.stringify(issues?.[stray])}`);
  if (details?.issueCount !== FLOOD) problems.push(`issueCount ${JSON.stringify(details?.issueCount)} (want ${FLOOD})`);
  if (details?.issuesTruncated !== true) problems.push(`issuesTruncated ${JSON.stringify(details?.issuesTruncated)}`);
  if (reply.text.length >= BODY_LIMIT_BYTES) problems.push(`body ${reply.text.length} chars (want < ${BODY_LIMIT_BYTES})`);
  return verdict(problems);
}

async function legF3(): Promise<LegVerdict> {
  const reply = await post(IEEE485_PATH, IEEE485_BODY, "RA-F3");
  if (reply.status !== HTTP_OK) return `status ${reply.status} (${head(reply.text)})`;
  return reply.json?.success === true ? null : `success=${String(reply.json?.success)}`;
}

async function legF4(): Promise<LegVerdict> {
  if (!SESSION) return NO_SESSION;
  const reply = await post(SIMULATIONS_PATH, SIMULATION_BODY, "RA-F4", sessionHeaders());
  if (reply.status !== HTTP_OK) return `status ${reply.status} (${head(reply.text)})`;
  const id = asRecord(reply.json?.result)?.id;
  if (typeof id !== "string" || id.length === 0) return `result.id ${JSON.stringify(id)}`;
  simulationId = id;
  return null;
}

/** Deletes F4's row by exact id. Not a leg: its line carries no PASS/FAIL marker. */
async function cleanup(): Promise<void> {
  if (simulationId === null) return;
  try {
    const res = await probeFetch(`${BASE_URL}${SIMULATIONS_PATH}/${encodeURIComponent(simulationId)}`, {
      method: "DELETE",
      headers: sessionHeaders(),
    });
    console.log(`cleanup: DELETE ${simulationId} -> ${res.status}`);
  } catch (error) {
    void error;
    console.log(`cleanup: DELETE ${simulationId} -> transport failure`);
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-748 / EBATT-BUGFIX-2299 zod array flood → ${BASE_URL}`);
  await probe.leg("F1", legF1);
  await probe.leg("F2", legF2);
  await probe.leg("F5", legF5);
  await probe.leg("F3", legF3);
  await probe.leg("F4", legF4);
  await cleanup();
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-748 / EBATT-BUGFIX-2299 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});
