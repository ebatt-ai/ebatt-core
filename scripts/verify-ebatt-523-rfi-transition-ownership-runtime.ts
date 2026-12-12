/**
 * EBATT-523 §8.A Runtime Acceptance — RFI status transition ownership on the
 * REST lane (POST /api/v1/rfis/[id]/transition bound to
 * transitionRfiStatusForUser), plus a module-load check of the AI lane's
 * edited comms-tools.ts (RA-523h). Proven on a REAL Workers preview, not a
 * vitest mock.
 *
 * SETUP (not a leg). The owner POSTs one RFI (no links, no initial message)
 * into FIXTURE.commsProjectId and must get 201 with a string `rfiId`,
 * called R below. If setup fails, RA-523a, b, d, e, f and g FAIL with the
 * setup detail; they never fall back to another id. RA-523c and RA-523h do
 * not need R and still run.
 *
 * WHAT THESE LEGS PROVE.
 *
 *   RA-523a — a same-tenant non-owner POSTing `{ newStatus: "VOID" }` to R's
 *   transition route gets 403 with `success: false`, and `transitioned` does
 *   not appear anywhere in the response.
 *
 *   RA-523b — AC#2 denial identity (EBATT-523 D-2). The same non-owner and
 *   body against an RFI id that was never seeded. Status, `error`, the
 *   `metadata` key set and every `metadata` field except `requestId` must
 *   equal RA-523a's (`apiError` stamps a fresh requestId into every
 *   response, src/lib/api/response.ts). Before EBATT-523 a missing RFI
 *   answered 404 'RFI not found', so this leg was red.
 *
 *   RA-523c — the OWNER naming the never-seeded RFI id gets the same 403,
 *   with `success: false` and an `error` deep-equal to RA-523a's. Before
 *   EBATT-523: 404.
 *
 *   RA-523d — the non-owner's VOID wrote nothing. The owner's list
 *   (GET /api/v1/rfis, listRfisForUser) shows R with `status === "OPEN"` and
 *   `closedAt === null`.
 *
 *   RA-523e — the owner asking OPEN → CLOSED (not a valid transition) gets
 *   400 `validation_error` with the message
 *   'Cannot transition from OPEN to CLOSED', and no `D1_ERROR`. This shows
 *   transitionRfiStatusForUser's owner-join SELECT runs on real D1, admits
 *   the owner and reads the status.
 *
 *   RA-523f — the owner's OPEN → ANSWERED answers 200 with `success: true`
 *   and `result` deep-equal `{ transitioned: true, newStatus: "ANSWERED" }`;
 *   the owner's list then shows R as ANSWERED with `closedAt === null`
 *   (the non-terminal UPDATE keyed on (id, project_id)).
 *
 *   RA-523g — the owner's ANSWERED → CLOSED answers 200 with `result`
 *   deep-equal `{ transitioned: true, newStatus: "CLOSED" }`; the list then
 *   shows R as CLOSED with a numeric `closedAt` (the terminal UPDATE,
 *   `unixepoch()`). A resolver that always denied fails e, f and g; an
 *   UPDATE that matched no row fails f's and g's list checks.
 *
 *   RA-523h — the chat route loads the edited comms-tools.ts. A POST to
 *   /api/v1/ai/chat with no `messages` answers < 500, or the no-key 503
 *   `AI service not configured` returned from INSIDE the handler. Either
 *   proves the module graph createAllTools → createCommsTools (manageRFI's
 *   new transitionRfiStatusForUser import) imported on the Worker. No model
 *   call is made.
 *
 * WHAT THESE LEGS DO NOT PROVE.
 *
 *   RA-523a, b, c and d are ROUTE-LEVEL. The route's comms project gate
 *   (`verifyCommsProjectOwnership`) runs
 *   BEFORE the query layer, so they do not isolate the query-layer denial.
 *   That denial is pinned by unit Q12, Q13 (src/__tests__/comms/rfi-ownership.test.ts)
 *   and A5 (src/__tests__/comms/auth-ownership.test.ts); the query's tenant
 *   predicate is unit-only (Q10, Q11). Isolating it on the edge would need a
 *   session whose tenant disagrees with its user, i.e. a new seeded session
 *   in the shared seed, which is a shared append point and was not added.
 *
 *   The project binding is not driven on the edge. The REST lane passes
 *   `projectId: null` by design (EBATT-523 D-1), and driving `manageRFI`
 *   needs a model call. Q11, T10 and T11 pin it.
 *
 *   RA-523h proves MODULE LOAD only. The tool's gate, denial mapping and ctx
 *   threading are unit-only: T9–T14 in src/__tests__/comms/rfi-tool-binding.test.ts.
 *
 *   The other-user's-RFI case is exercised on the edge only through RA-523a,
 *   and that is route-level.
 *
 * WRITES: 1 thread and 1 RFI per run (setup), then 2 status updates on that
 * RFI (RA-523f, RA-523g), all under FIXTURE.commsProjectId in the
 * preview's D1 — in CI the job's ephemeral local D1. Every other leg is a
 * denial, a read, an invalid transition that writes nothing, or (RA-523h) a
 * chat POST that writes nothing. The seed's EBATT-514 cleanup deletes
 * (scripts/seed-runtime-acceptance-e2e.ts buildCleanupSql) clear them on a
 * re-seed. Every leg keys on R, never on counts, so a dirty local D1 does
 * not disturb it.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print as `PASS  RA-523x` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh:51` counts legs with
 * `grep -cE 'PASS  RA-'`. Adding legs only raises the floor, so no
 * `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing fixture var or an unreachable preview emits every
 * leg as a FAILURE and exits 1, so the legs are still counted.
 *
 * FIXTURE. Session tokens come from `scripts/seed-runtime-acceptance-e2e.ts`'s
 * printed exports, RAW (this probe builds the `ebatt_session=<value>` header
 * itself): `E2E_SESSION_COOKIE` (the owner) and `E2E_NONOWNER_SESSION` (a
 * SAME-TENANT non-owner). FIXTURE.commsProjectId is imported from the seed
 * module (importing it never runs the seed). No `Origin` header is sent:
 * `authenticateRequest` rejects session auth only when one is present and not
 * allowed, and Node's fetch sends none.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + projects
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_NONOWNER_SESSION=<token> \
 *          npm run verify -- ebatt-523-rfi-transition-ownership-runtime
 *        (CI leg: .github/ra-legs/1050-ebatt-523-rfi-transition-ownership-runtime.sh)
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";

/** The owner's comms project: the namespace the comms gate admits (src/lib/comms/project-gate.ts). */
const COMMS_PROJECT_ID = FIXTURE.commsProjectId;

/** UUID-shaped and never seeded (RA-523b, RA-523c). */
const ABSENT_RFI_ID = "523e0000-0000-4000-8000-0000000000de";

/** The only `metadata` key allowed to differ between two denials (see RA-523b). */
const VOLATILE_METADATA_KEY = "requestId";

const RFIS_PATH = "/api/v1/rfis";
const CHAT_PATH = "/api/v1/ai/chat";

/** Deliberately missing `messages`: the chat route answers without a model call. */
const CHAT_BODY = { ebatt523: "module-graph liveness probe, no model call" };

/** The state machine's refusal text for OPEN → CLOSED (rfi-queries.ts VALID_RFI_TRANSITIONS). */
const INVALID_OPEN_TO_CLOSED = "Cannot transition from OPEN to CLOSED";

const LEG_A = "RA-523a RFI transition denies a same-tenant non-owner with 403";
const LEG_B = "RA-523b unowned-RFI denial is indistinguishable from a nonexistent RFI";
const LEG_C = "RA-523c the owner naming a nonexistent RFI gets the same 403";
const LEG_D = "RA-523d the non-owner's VOID wrote nothing (RFI still OPEN)";
const LEG_E = "RA-523e the owner's invalid OPEN to CLOSED gets a clean 400, no D1_ERROR";
const LEG_F = "RA-523f the owner's OPEN to ANSWERED is admitted and persisted";
const LEG_G = "RA-523g the owner's ANSWERED to CLOSED is admitted and sets closedAt";
const LEG_H = "RA-523h chat route loads the edited comms-tools module";
const LEGS = [LEG_A, LEG_B, LEG_C, LEG_D, LEG_E, LEG_F, LEG_G, LEG_H] as const;

const failures: string[] = [];
const reported = new Set<string>();

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  reported.add(name);
  if (!ok) failures.push(name);
}

/** First 300 chars of a body — enough to see a D1 error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

interface ProbeResult {
  status: number;
  text: string;
  /** Parsed body, or `undefined` when the response was not JSON (e.g. a 500 HTML page). */
  json: Record<string, unknown> | undefined;
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object") {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Not JSON — a Worker crash page or an HTML error. The leg's assertion
    // fails with the body slice in its detail.
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function cookieHeader(session: string): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
}

/** Structural equality over JSON-shaped values (order-insensitive for objects). */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (typeof a !== "object") return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao).sort();
  const bk = Object.keys(bo).sort();
  if (!deepEqual(ak, bk)) return false;
  return ak.every((k) => deepEqual(ao[k], bo[k]));
}

interface DenialIdentity {
  ok: boolean;
  detail: string;
}

/** Every caller-observable field of two denials equal except the per-response requestId (AC#2). */
function denialIdentity(unowned: ProbeResult, absent: ProbeResult): DenialIdentity {
  const sameStatus = unowned.status === absent.status;
  const errorPresent = asRecord(unowned.json?.error) !== undefined;
  const errorsEqual = deepEqual(unowned.json?.error, absent.json?.error);
  const metaA = asRecord(unowned.json?.metadata);
  const metaB = asRecord(absent.json?.metadata);
  const metaKeysEqual =
    metaA !== undefined &&
    metaB !== undefined &&
    deepEqual(Object.keys(metaA).sort(), Object.keys(metaB).sort());
  const metaStableFieldsEqual =
    metaKeysEqual &&
    Object.keys(metaA)
      .filter((k) => k !== VOLATILE_METADATA_KEY)
      .every((k) => deepEqual(metaA[k], metaB[k]));
  return {
    ok: sameStatus && errorPresent && errorsEqual && metaStableFieldsEqual,
    detail:
      `unowned=${unowned.status} nonexistent=${absent.status}; ` +
      `error present: ${errorPresent}, error deep-equal: ${errorsEqual}, ` +
      `metadata key sets equal: ${metaKeysEqual}, ` +
      `metadata stable fields equal: ${metaStableFieldsEqual}; ` +
      `unowned body ${slice(unowned.text)} vs nonexistent body ${slice(absent.text)}`,
  };
}

interface Setup {
  rfiId: string | undefined;
  detail: string;
}

/** Setup: the owner creates the RFI the legs transition (no links: 1 thread + 1 RFI). */
async function createOwnerRfi(): Promise<Setup> {
  // retries: 0 — a POST is not idempotent (probe-fetch SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${RFIS_PATH}`,
    {
      method: "POST",
      headers: { cookie: cookieHeader(SESSION), "content-type": "application/json" },
      body: JSON.stringify({
        projectId: COMMS_PROJECT_ID,
        title: "EBATT-523 §8.A probe",
        raisedByPartyId: "e2e-ra-523",
        createdBy: "e2e-ra-523",
      }),
    },
    { label: "§8.A EBATT-523 setup owner RFI create", retries: 0 },
  );
  const rfiId = asRecord(parseJson(res.text)?.result)?.rfiId;
  return {
    rfiId: res.status === 201 && typeof rfiId === "string" ? rfiId : undefined,
    detail: `setup create got ${res.status} ${slice(res.text)}`,
  };
}

async function transition(
  rfiId: string,
  session: string,
  newStatus: string,
  label: string,
): Promise<ProbeResult> {
  // retries: 0 — a transition POST is not idempotent.
  const res = await probeFetch(
    `${BASE_URL}${RFIS_PATH}/${encodeURIComponent(rfiId)}/transition`,
    {
      method: "POST",
      headers: { cookie: cookieHeader(session), "content-type": "application/json" },
      body: JSON.stringify({ newStatus }),
    },
    { label, retries: 0 },
  );
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

/** The owner's view of one RFI via GET /api/v1/rfis (listRfisForUser); undefined when not listed. */
async function ownerRfi(rfiId: string, label: string): Promise<Record<string, unknown> | undefined> {
  const res = await probeFetch(
    `${BASE_URL}${RFIS_PATH}?projectId=${encodeURIComponent(COMMS_PROJECT_ID)}`,
    { headers: { cookie: cookieHeader(SESSION) } },
    { label, retries: 0 },
  );
  const rfis = asRecord(parseJson(res.text)?.result)?.rfis;
  return Array.isArray(rfis) ? rfis.map(asRecord).find((r) => r?.id === rfiId) : undefined;
}

/** Short description of a listed RFI for a leg's failure detail. */
function describeRow(row: Record<string, unknown> | undefined): string {
  return row === undefined
    ? "R not in the owner's list"
    : `status=${String(row.status)} closedAt=${String(row.closedAt)}`;
}

/** RA-523a–c: the three denials. Without the setup RFI, RA-523c is compared against RA-523b's denial. */
async function runDenialLegs(rfiId: string | undefined, setupDetail: string): Promise<void> {
  let unowned: ProbeResult | undefined;
  if (rfiId === undefined) {
    check(LEG_A, false, setupDetail);
  } else {
    unowned = await transition(rfiId, NONOWNER, "VOID", "§8.A EBATT-523 RA-523a non-owner transition");
    check(
      LEG_A,
      unowned.status === 403 && unowned.json?.success === false && !unowned.text.includes("transitioned"),
      `got ${unowned.status} (200 = non-owner admitted and R voided; 500 = route threw) — ${slice(unowned.text)}`,
    );
  }

  // RA-523b — AC#2: unowned vs never-seeded RFI, same non-owner session and body.
  const absent = await transition(ABSENT_RFI_ID, NONOWNER, "VOID", "§8.A EBATT-523 RA-523b nonexistent RFI transition");
  if (unowned === undefined) {
    check(LEG_B, false, `${setupDetail}; nonexistent got ${absent.status} ${slice(absent.text)}`);
  } else {
    const identity = denialIdentity(unowned, absent);
    check(LEG_B, identity.ok, `${identity.detail} (404 'RFI not found' = the pre-EBATT-523 behaviour)`);
  }

  // RA-523c — the owner, the never-seeded RFI: the same 403 (was 404).
  const ownerAbsent = await transition(ABSENT_RFI_ID, SESSION, "VOID", "§8.A EBATT-523 RA-523c owner nonexistent RFI transition");
  const reference = unowned ?? absent;
  check(
    LEG_C,
    ownerAbsent.status === 403 &&
      ownerAbsent.json?.success === false &&
      asRecord(ownerAbsent.json?.error) !== undefined &&
      deepEqual(ownerAbsent.json?.error, reference.json?.error),
    `got ${ownerAbsent.status} (404 = the pre-EBATT-523 behaviour) — ${slice(ownerAbsent.text)} ` +
      `vs ${unowned === undefined ? "RA-523b (no setup RFI)" : "RA-523a"} ${slice(reference.text)}`,
  );
}

/** RA-523d–g: nothing written by the denial, then the owner's invalid, non-terminal and terminal transitions. */
async function runOwnerLegs(rfiId: string | undefined, setupDetail: string): Promise<void> {
  if (rfiId === undefined) {
    for (const leg of [LEG_D, LEG_E, LEG_F, LEG_G]) check(leg, false, setupDetail);
    return;
  }

  const untouched = await ownerRfi(rfiId, "§8.A EBATT-523 RA-523d owner list after denial");
  check(
    LEG_D,
    untouched?.status === "OPEN" && untouched.closedAt === null,
    `${describeRow(untouched)} (VOID = the non-owner's transition was written)`,
  );

  const invalid = await transition(rfiId, SESSION, "CLOSED", "§8.A EBATT-523 RA-523e owner invalid transition");
  const invalidError = asRecord(invalid.json?.error);
  check(
    LEG_E,
    invalid.status === 400 &&
      invalidError?.type === "validation_error" &&
      invalidError.message === INVALID_OPEN_TO_CLOSED &&
      !invalid.text.includes("D1_ERROR"),
    `got ${invalid.status} (403 = the owner-join resolver denied a real owner; 500 / D1_ERROR = ` +
      `the composed SELECT failed on real D1) — ${slice(invalid.text)}`,
  );

  const answered = await transition(rfiId, SESSION, "ANSWERED", "§8.A EBATT-523 RA-523f owner OPEN to ANSWERED");
  const afterAnswer = await ownerRfi(rfiId, "§8.A EBATT-523 RA-523f owner list after ANSWERED");
  check(
    LEG_F,
    answered.status === 200 &&
      answered.json?.success === true &&
      deepEqual(answered.json?.result, { transitioned: true, newStatus: "ANSWERED" }) &&
      afterAnswer?.status === "ANSWERED" &&
      afterAnswer.closedAt === null,
    `got ${answered.status} ${slice(answered.text)}; list ${describeRow(afterAnswer)} ` +
      "(200 with OPEN listed = the UPDATE matched no row)",
  );

  const closed = await transition(rfiId, SESSION, "CLOSED", "§8.A EBATT-523 RA-523g owner ANSWERED to CLOSED");
  const afterClose = await ownerRfi(rfiId, "§8.A EBATT-523 RA-523g owner list after CLOSED");
  check(
    LEG_G,
    closed.status === 200 &&
      deepEqual(closed.json?.result, { transitioned: true, newStatus: "CLOSED" }) &&
      afterClose?.status === "CLOSED" &&
      typeof afterClose.closedAt === "number",
    `got ${closed.status} ${slice(closed.text)}; list ${describeRow(afterClose)} ` +
      "(closedAt null = the terminal UPDATE did not set unixepoch())",
  );
}

/** RA-523h — the chat route's tool registry (which includes comms-tools.ts) imports. */
async function checkChatLiveness(): Promise<void> {
  const chat = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CHAT_BODY),
    },
    { label: "§8.A EBATT-523 RA-523h chat route module-graph liveness POST", retries: 0 },
  );
  // The 503 `AI service not configured` is returned from INSIDE the POST
  // handler (no ANTHROPIC_API_KEY in CI), so reaching it proves the module
  // graph — createAllTools → createCommsTools — imported (EBATT-434 T3).
  const chatUnconfigured = chat.status === 503 && chat.text.includes("AI service not configured");
  check(
    LEG_H,
    chat.status > 0 && (chat.status < 500 || chatUnconfigured),
    `got ${chat.status} ${slice(chat.text)}. A 5xx other than the no-key 503 means ` +
      "the chat route's tool registry failed to import (comms-tools.ts is in it)",
  );
}

async function runLegs(): Promise<void> {
  const setup = await createOwnerRfi();
  await runDenialLegs(setup.rfiId, setup.detail);
  await runOwnerLegs(setup.rfiId, setup.detail);
  await checkChatLiveness();
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-523 runtime acceptance against ${BASE_URL}`);

  const missing = [
    BASE_URL ? "" : "BASE_URL",
    SESSION ? "" : "E2E_SESSION_COOKIE",
    NONOWNER ? "" : "E2E_NONOWNER_SESSION",
  ].filter(Boolean);

  if (missing.length > 0) {
    // A missing fixture var is a broken harness, not an absent requirement.
    const detail =
      `${missing.join(", ")} unset — run scripts/seed-runtime-acceptance-e2e.ts ` +
      "and export what it prints. This probe never skips (SPEC §8.A).";
    for (const leg of LEGS) check(leg, false, detail);
  } else {
    await runLegs();
  }

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-523 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip. Every
  // leg not yet reported is emitted as FAIL so the census still counts it.
  const detail = err instanceof Error ? err.message : String(err);
  for (const leg of LEGS) {
    if (!reported.has(leg)) check(leg, false, `transport error — ${detail}`);
  }
  console.error(`[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
