/**
 * §8.A EBATT-744 zod-4 readiness (final sprint): the auth validation `details` payload and the
 * two custom messages the sprint rewrites, proved against a real Workers preview.
 *
 * WHY. Sprints 1-4 removed every zod-3-only construct from the tree; sprint 5 rewrites the
 * consent and cabinet-category messages into forms zod 3.25.76 and zod 4.6.6 both accept.
 * vitest mocks the Worker, so what this probe proves is that the preview answers:
 *
 *   RA-Z1  POST /api/auth/login  {"email":"not-an-email"} → 400 "Invalid email address",
 *          `details` an array naming `email` with "Invalid email format".
 *   RA-Z2  POST /api/auth/signup (invalid email) → 400 "Validation failed", `details` names `email`.
 *   RA-Z3  POST /api/auth/verify {"token":""} → 400 "Invalid verification token",
 *          main `details` message "Verification token required".
 *   RA-Z4  POST /api/v1/hybrid/simulations (literal VALID_POST_BODY, no credentials) → 200 and a
 *          string `result.id`. Precondition for Z5-Z6: if it fails they FAIL, never skip.
 *   RA-Z5  POST /api/v1/hybrid/simulations/{id}/contact with `consent: false` → 400,
 *          `error.details.issues` has path ["consent"] and "Please agree to receive your design report".
 *   RA-Z6  the same body without `consent` → same.
 *
 * Z5/Z6 are refused before updateSimulationContact, captureLeadAsync and the emails, so no leg
 * sends mail. Nothing is seeded in SQL: Z4's row is deleted by exact id through the API after Z6.
 * The anonymous user row comes from shared leg 0300 (scripts/seed-runtime-acceptance-e2e.ts).
 *
 * Legs print `PASS  RA-Z<n>` / `FAIL  RA-Z<n>` (two spaces: scripts/ra-floor-guard.sh counts
 * `PASS  RA-`). Exit 1 on any FAIL or on a leg that recorded nothing.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- zod4-readiness
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LOGIN_PATH = "/api/auth/login";
const SIGNUP_PATH = "/api/auth/signup";
const VERIFY_PATH = "/api/auth/verify";
const SIMULATIONS_PATH = "/api/v1/hybrid/simulations";
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const POST_TIMEOUT_MS = 60_000;
const CONSENT_MESSAGE = "Please agree to receive your design report";

/** Satisfies createSimulationSchema (src/lib/hybrid-calculator/schemas.ts) — a literal copy of
 *  scripts/verify-ebatt-391-runtime.ts's VALID_POST_BODY, per the probe convention (no src/ imports,
 *  so a change to app code cannot make this probe pass). */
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
  generator: {
    nGen: 1,
    pGen: 60,
    lMin: 0.4,
    eFuel: 0.27,
    chgEff: 0.95,
    cFuel: 1.5,
  },
} as const;

const probe = createProbe("[§8.A] EBATT-744 zod-4 readiness");

type Json = Record<string, unknown>;

interface Issue {
  path?: unknown[];
  message?: unknown;
}

/** The simulation Z4 created, deleted after Z6. Null when Z4 failed. */
let simulationId: string | null = null;

function asRecord(value: unknown): Json | null {
  return value !== null && typeof value === "object" ? (value as Json) : null;
}

/** POST a JSON body with retries: 0 (a POST is not idempotent) and the label of the leg. */
async function post(
  path: string,
  body: unknown,
  label: string,
  timeoutMs?: number,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify(body),
    },
    { retries: 0, label: `EBATT-744 ${label}`, timeoutMs },
  );
  try {
    return { status: res.status, json: JSON.parse(res.text) as Json, text: res.text };
  } catch (error) {
    void error;
    return { status: res.status, json: null, text: res.text };
  }
}

/** True when one entry of an array-shaped `details` names `key` (optionally with `message`). */
function hasIssue(list: unknown, key: string, message?: string): boolean {
  return (
    Array.isArray(list) &&
    (list as Issue[]).some(
      (issue) => issue.path?.[0] === key && (message === undefined || issue.message === message),
    )
  );
}

/** The route's `error.details.issues` (src/lib/api/response.ts nests `details` under `error`). */
function issuesOf(json: Json | null): unknown {
  const error = asRecord(json?.error);
  return asRecord(error?.details)?.issues;
}

/** Null when nothing went wrong, else one line naming every problem. */
function verdict(problems: string[]): LegVerdict {
  return problems.length === 0 ? null : problems.join("; ");
}

function bodyDetail(text: string): string {
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

async function legZ1(): Promise<LegVerdict> {
  const { status, json, text } = await post(LOGIN_PATH, { email: "not-an-email" }, "RA-Z1");
  const problems: string[] = [];
  if (status !== HTTP_BAD_REQUEST) problems.push(`status ${status} (${bodyDetail(text)})`);
  if (json?.success !== false) problems.push(`success=${String(json?.success)}`);
  if (json?.error !== "Invalid email address") problems.push(`error ${JSON.stringify(json?.error)}`);
  if (!hasIssue(json?.details, "email", "Invalid email format")) {
    problems.push(`details ${JSON.stringify(json?.details)}`);
  }
  return verdict(problems);
}

async function legZ2(): Promise<LegVerdict> {
  const { status, json, text } = await post(
    SIGNUP_PATH,
    { email: "not-an-email", first_name: "Probe", last_name: "Zod", consent: true },
    "RA-Z2",
  );
  const problems: string[] = [];
  if (status !== HTTP_BAD_REQUEST) problems.push(`status ${status} (${bodyDetail(text)})`);
  if (json?.success !== false) problems.push(`success=${String(json?.success)}`);
  if (json?.error !== "Validation failed") problems.push(`error ${JSON.stringify(json?.error)}`);
  if (!hasIssue(json?.details, "email")) problems.push(`details ${JSON.stringify(json?.details)}`);
  return verdict(problems);
}

async function legZ3(): Promise<LegVerdict> {
  const { status, json, text } = await post(VERIFY_PATH, { token: "" }, "RA-Z3");
  const problems: string[] = [];
  const issues = json?.details;
  const messageNamed =
    Array.isArray(issues) &&
    (issues as Issue[]).some((issue) => issue.message === "Verification token required");
  if (status !== HTTP_BAD_REQUEST) problems.push(`status ${status} (${bodyDetail(text)})`);
  if (json?.success !== false) problems.push(`success=${String(json?.success)}`);
  if (json?.error !== "Invalid verification token") problems.push(`error ${JSON.stringify(json?.error)}`);
  if (!messageNamed) problems.push(`details ${JSON.stringify(issues)}`);
  return verdict(problems);
}

async function legZ4(): Promise<LegVerdict> {
  const { status, json, text } = await post(SIMULATIONS_PATH, SIMULATION_BODY, "RA-Z4", POST_TIMEOUT_MS);
  if (status !== HTTP_OK) return `status ${status} (${bodyDetail(text)})`;
  const result = asRecord(json?.result);
  if (typeof result?.id !== "string" || result.id.length === 0) {
    return `result.id ${JSON.stringify(result?.id)}`;
  }
  simulationId = result.id;
  return null;
}

/** Z5/Z6 refuse a contact body: 400, and `error.details.issues` names consent with the message. */
async function refusedContact(id: string, body: unknown, label: string): Promise<LegVerdict> {
  const { status, json, text } = await post(
    `${SIMULATIONS_PATH}/${encodeURIComponent(id)}/contact`,
    body,
    label,
  );
  const problems: string[] = [];
  if (status !== HTTP_BAD_REQUEST) problems.push(`status ${status} (${bodyDetail(text)})`);
  if (!hasIssue(issuesOf(json), "consent", CONSENT_MESSAGE)) {
    problems.push(`details ${JSON.stringify(json?.error)}`);
  }
  return verdict(problems);
}

async function legZ5(): Promise<LegVerdict> {
  if (simulationId === null) return "no simulation (RA-Z4 failed)";
  return refusedContact(simulationId, { email: "probe@e2e.invalid", fullName: "Probe", consent: false }, "RA-Z5");
}

async function legZ6(): Promise<LegVerdict> {
  if (simulationId === null) return "no simulation (RA-Z4 failed)";
  return refusedContact(simulationId, { email: "probe@e2e.invalid", fullName: "Probe" }, "RA-Z6");
}

/** Deletes Z4's row by exact id. Not a leg: its line carries no PASS/FAIL marker and no verdict. */
async function cleanup(): Promise<void> {
  if (simulationId === null) return;
  try {
    const res = await probeFetch(`${BASE_URL}${SIMULATIONS_PATH}/${encodeURIComponent(simulationId)}`, {
      method: "DELETE",
    });
    console.log(`cleanup: DELETE ${simulationId} -> ${res.status}`);
  } catch (error) {
    void error;
    console.log(`cleanup: DELETE ${simulationId} -> transport failure`);
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-744 zod-4 readiness → ${BASE_URL}; no leg sends mail`);
  await probe.leg("Z1", legZ1);
  await probe.leg("Z2", legZ2);
  await probe.leg("Z3", legZ3);
  await probe.leg("Z4", legZ4);
  await probe.leg("Z5", legZ5);
  await probe.leg("Z6", legZ6);
  await cleanup();
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-744 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});
