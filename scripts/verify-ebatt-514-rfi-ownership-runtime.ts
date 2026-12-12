/**
 * EBATT-514 §8.A Runtime Acceptance — RFI ownership on the REST lane
 * (GET / POST /api/v1/rfis bound to listRfisForUser / createRfiForUser), plus
 * a module-load check of the AI lane's edited comms-tools.ts (RA-514h).
 * Proven on a REAL Workers preview, not a vitest mock.
 *
 * WHAT THESE LEGS PROVE.
 *
 *   RA-514a — a same-tenant non-owner POSTing a schema-valid RFI into the
 *   fixture owner's comms project (FIXTURE.commsProjectId)
 *   gets 403 with `success: false`, and no `rfiId` appears anywhere in the
 *   response.
 *
 *   RA-514b — AC#2 denial identity. The same non-owner, the same body, against
 *   a project id that cannot exist. Status, `error`, the `metadata` key set and
 *   every `metadata` field except `requestId` must equal RA-514a's (`apiError`
 *   stamps a fresh requestId into every response, src/lib/api/response.ts).
 *
 *   RA-514c — the other namespace answers a clean 4xx. The OWNER POSTs with
 *   FIXTURE.commsRefusedProjectId, a project they own in the namespace the
 *   comms tables do not store, so the comms gate refuses it; the response
 *   must be 4xx, never contain `D1_ERROR`, and never carry an `rfiId`.
 *
 *   RA-514d — an unresolvable link versionId is refused with the project
 *   denial. The OWNER POSTs into their own FIXTURE.commsProjectId with a
 *   versionId that was never seeded. The route gate admits the owner, so this
 *   is the one leg that reaches createRfiForUser's gate and link-version
 *   resolver. It must answer 403 with `success: false`, an `error` deep-equal
 *   to RA-514a's, no `rfiId` and no `D1_ERROR`. Before EBATT-514 this was a
 *   500 from rfi_links.version_id's FK (0021:27).
 *
 *   RA-514e — nothing was written. The owner's RFI count for
 *   FIXTURE.commsProjectId (GET /api/v1/rfis, i.e. listRfisForUser's JOIN
 *   SQL on real D1) is read before RA-514a and again after RA-514d; both reads
 *   are 200 with a numeric count and the counts are equal. The pre-count keeps
 *   the leg correct on local reruns against a dirty D1.
 *
 *   RA-514f — the owner creates an RFI (201). Same owner and project, the
 *   owned FIXTURE.docVersionId as its link, with an initialMessage. It must
 *   answer 201 with `success: true` and a string `result.rfiId`, and the
 *   owner's list must then show RA-514e's post-count + 1 with that id in it.
 *   It is the only leg that shows the whole write path ADMITTING an owner on
 *   real D1: the route gate, createRfiForUser's gate, the version resolver
 *   returning an owned version, and every batch FK (0021:15, :16, :26, :27,
 *   and messages.thread_id, 0055:96). A scoped list that always returned []
 *   fails the count + 1.
 *
 *   RA-514g — AC#2 on the read side. The non-owner GETs the owner's comms
 *   project (after RA-514f wrote an RFI into it) and a never-seeded project.
 *   Both are 403; the first response does not contain RA-514f's rfiId; the
 *   `error` and stable `metadata` fields are equal across the two.
 *
 *   RA-514h — the chat route loads the edited comms-tools.ts. A POST to
 *   /api/v1/ai/chat with no `messages` answers < 500, or the no-key 503
 *   `AI service not configured` returned from INSIDE the handler. Either
 *   proves the module graph createAllTools → createCommsTools (manageRFI's
 *   new createRfiForUser / listRfisForUser / ownership imports) imported on
 *   the Worker. No model call is made.
 *
 * WHAT THESE LEGS DO NOT PROVE.
 *
 *   RA-514a, b, c and g are ROUTE-LEVEL. The REST route's comms project
 *   gate (src/app/api/v1/rfis/route.ts, `verifyCommsProjectOwnership`,
 *   Sprint 2 of EBATT-781) runs BEFORE the query layer, so they do not
 *   isolate the query-layer project gate. That gate is pinned by unit Q1–Q3
 *   (src/__tests__/comms/rfi-ownership.test.ts) and R1–R2
 *   (src/__tests__/comms/rfi-callsite-binding.test.ts). They pin the unchanged
 *   REST contract on the tree that carries the new functions.
 *
 *   Linking ANOTHER USER's version is unit-only (Q4/Q5): the seed has no doc
 *   version owned by the non-owner. RA-514d uses a nonexistent version; both
 *   take the same resolver shortfall path.
 *
 *   RA-514h proves MODULE LOAD only. Driving `manageRFI` itself needs a model
 *   call and a model-dependent tool choice, so the tool's list gate, denial
 *   mapping, ctx threading and D-1 (raiser = session user) are unit-only:
 *   T1–T8 in src/__tests__/comms/rfi-tool-binding.test.ts.
 *
 * WRITES EXACTLY ONE RFI ON SUCCESS (RA-514f): 1 thread, 1 RFI, 1 rfi_links row
 * and 1 message, all under FIXTURE.commsProjectId, in the preview's D1 — in
 * CI the job's ephemeral local D1. Every other leg is a denial, a read or (RA-514h)
 * a chat POST that writes nothing; a
 * regression that admits RA-514a/b/c/d would write more. The seed's EBATT-514
 * cleanup deletes (scripts/seed-runtime-acceptance-e2e.ts buildCleanupSql)
 * clear them child-first on a re-seed.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print as `PASS  RA-514x` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh:51` counts legs with
 * `grep -cE 'PASS  RA-'`. Adding legs only raises the floor, so no
 * `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing fixture var or an unreachable preview emits every
 * leg as a FAILURE and exits 1, so the legs are still counted.
 *
 * FIXTURE. Session tokens come from `scripts/seed-runtime-acceptance-e2e.ts`'s
 * printed exports, RAW (this probe builds the `ebatt_session=<value>` header
 * itself): `E2E_SESSION_COOKIE` (the owner), `E2E_NONOWNER_SESSION` (a
 * SAME-TENANT non-owner). FIXTURE.commsProjectId, FIXTURE.commsRefusedProjectId
 * and FIXTURE.docVersionId are imported from the seed module (importing it never runs the seed). No `Origin`
 * header is sent: `authenticateRequest` rejects session auth only when one is
 * present and not allowed, and Node's fetch sends none.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + projects
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_NONOWNER_SESSION=<token> \
 *          npm run verify -- ebatt-514-rfi-ownership-runtime
 *        (CI leg: .github/ra-legs/1000-ebatt-514-rfi-ownership-runtime.sh)
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";

/** A project the fixture owner owns in the other namespace, so the comms gate refuses it (RA-514c). */
const REFUSED_PROJECT_ID = FIXTURE.commsRefusedProjectId;

/** The owner's comms project: the namespace the comms gate admits (src/lib/comms/project-gate.ts). */
const COMMS_PROJECT_ID = FIXTURE.commsProjectId;

/** UUID-shaped and never seeded (RA-514b, RA-514g). */
const ABSENT_PROJECT_ID = "514e0000-0000-4000-8000-0000000000de";

/** UUID-shaped, never seeded, and distinct from ABSENT_PROJECT_ID (RA-514d). */
const ABSENT_VERSION_ID = "514e0000-0000-4000-8000-0000000000f0";

/** The only `metadata` key allowed to differ between two denials (see RA-514b). */
const VOLATILE_METADATA_KEY = "requestId";

const RFIS_PATH = "/api/v1/rfis";
const CHAT_PATH = "/api/v1/ai/chat";

/** Deliberately missing `messages`: the chat route answers without a model call. */
const CHAT_BODY = { ebatt514: "module-graph liveness probe, no model call" };

const LEG_A = "RA-514a RFI POST denies a same-tenant non-owner with 403";
const LEG_B = "RA-514b unowned-project denial is indistinguishable from not-found";
const LEG_C = "RA-514c an id the comms gate refuses gets a clean 4xx, no D1_ERROR";
const LEG_D = "RA-514d an owner linking an unresolvable versionId gets the project denial";
const LEG_E = "RA-514e the owner's RFI count is unchanged across the denials";
const LEG_F = "RA-514f the owner creates an RFI with an owned version link (201) and lists it";
const LEG_G = "RA-514g RFI GET denies a non-owner identically for unowned and absent projects";
const LEG_H = "RA-514h chat route loads the edited comms-tools module";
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

/** A body that satisfies createRfiSchema (src/lib/comms/schemas.ts); projectId and the link versionId vary. */
function rfiBody(projectId: string, versionId: string): Record<string, unknown> {
  return {
    projectId,
    title: "EBATT-514 §8.A probe",
    raisedByPartyId: "e2e-ra-514",
    createdBy: "e2e-ra-514",
    links: [{ versionId, linkType: "REFERENCE" }],
    initialMessage: "EBATT-514 §8.A probe question",
  };
}

async function postRfi(
  projectId: string,
  session: string,
  label: string,
  versionId: string = FIXTURE.docVersionId,
): Promise<ProbeResult> {
  // retries: 0 — a POST is not idempotent (probe-fetch SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${RFIS_PATH}`,
    {
      method: "POST",
      headers: { cookie: cookieHeader(session), "content-type": "application/json" },
      body: JSON.stringify(rfiBody(projectId, versionId)),
    },
    { label, retries: 0 },
  );
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

async function getRfis(projectId: string, session: string, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${RFIS_PATH}?projectId=${encodeURIComponent(projectId)}`,
    { headers: { cookie: cookieHeader(session) } },
    { label, retries: 0 },
  );
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

interface OwnerList {
  count: number | undefined;
  /** Listed RFI ids (empty unless the GET answered 200 with an array). */
  ids: string[];
  detail: string;
}

/** The owner's RFI count and ids; count is `undefined` if the GET did not answer 200 with a numeric count. */
async function ownerList(label: string): Promise<OwnerList> {
  const res = await getRfis(COMMS_PROJECT_ID, SESSION, label);
  const result = asRecord(res.json?.result);
  const count = result?.count;
  const listed = res.status === 200 && Array.isArray(result?.rfis) ? result.rfis : [];
  return {
    count: res.status === 200 && typeof count === "number" ? count : undefined,
    ids: listed.map((r: unknown) => asRecord(r)?.id).filter((id): id is string => typeof id === "string"),
    detail: `${res.status} ${slice(res.text)}`,
  };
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

/** RA-514a–d: the four denials. Returns RA-514a's response, the reference denial. */
async function runDenialLegs(): Promise<ProbeResult> {
  // RA-514a — non-owner, the owner's comms project.
  const unowned = await postRfi(COMMS_PROJECT_ID, NONOWNER, "§8.A EBATT-514 RA-514a non-owner POST");
  check(
    LEG_A,
    unowned.status === 403 && unowned.json?.success === false && !unowned.text.includes("rfiId"),
    `got ${unowned.status} (201 = non-owner admitted and a row written; 400 = body no ` +
      `longer satisfies createRfiSchema; 500 = route threw) — ${slice(unowned.text)}`,
  );

  // RA-514b — AC#2: unowned vs absent, same non-owner session and body.
  const absent = await postRfi(ABSENT_PROJECT_ID, NONOWNER, "§8.A EBATT-514 RA-514b nonexistent project POST");
  const identity = denialIdentity(unowned, absent);
  check(LEG_B, identity.ok, identity.detail);

  // RA-514c — owner, a project the comms gate refuses: clean 4xx, never the raw FK error.
  const other = await postRfi(REFUSED_PROJECT_ID, SESSION, "§8.A EBATT-514 RA-514c other namespace POST");
  check(
    LEG_C,
    other.status >= 400 && other.status < 500 && !other.text.includes("D1_ERROR") && !other.text.includes("rfiId"),
    `got ${other.status} (5xx or D1_ERROR = the refused id reached the ` +
      `INSERT; 201 = admitted and written) — ${slice(other.text)}`,
  );

  // RA-514d — owner, own comms project, a link versionId that resolves to no owned project.
  const badVersion = await postRfi(
    COMMS_PROJECT_ID,
    SESSION,
    "§8.A EBATT-514 RA-514d unresolvable version POST",
    ABSENT_VERSION_ID,
  );
  check(
    LEG_D,
    badVersion.status === 403 &&
      badVersion.json?.success === false &&
      asRecord(badVersion.json?.error) !== undefined &&
      !badVersion.text.includes("rfiId") &&
      !badVersion.text.includes("D1_ERROR") &&
      deepEqual(badVersion.json?.error, unowned.json?.error),
    `got ${badVersion.status} (500 = the version reached the INSERT (FK 0021:27), the ` +
      `pre-EBATT-514 behaviour; 201 = admitted and written; 403 with a different error = a ` +
      `distinguishable denial) — ${slice(badVersion.text)} vs RA-514a ${slice(unowned.text)}`,
  );

  return unowned;
}

/** RA-514f — the owner creates an RFI with an owned version link; returns its id when one was created. */
async function checkOwnerCreate(after: OwnerList): Promise<string | undefined> {
  const res = await postRfi(COMMS_PROJECT_ID, SESSION, "§8.A EBATT-514 RA-514f owner create POST");
  const rfiId = asRecord(res.json?.result)?.rfiId;
  const created = res.status === 201 && res.json?.success === true && typeof rfiId === "string";
  const afterCreate = await ownerList("§8.A EBATT-514 RA-514f owner list after create");
  check(
    LEG_F,
    created &&
      !res.text.includes("D1_ERROR") &&
      after.count !== undefined &&
      afterCreate.count === after.count + 1 &&
      afterCreate.ids.includes(rfiId as string),
    `got ${res.status} (403 = the gate or version resolver denied a real owner; ` +
      `500 = a batch FK or insert failed); count ${String(after.count)} -> ` +
      `${String(afterCreate.count)}, id listed: ${afterCreate.ids.includes(String(rfiId))} — ` +
      `${slice(res.text)} / list ${afterCreate.detail}`,
  );
  return typeof rfiId === "string" ? rfiId : undefined;
}

/** RA-514g — non-owner GETs: unowned (holding RA-514f's RFI) vs absent. */
async function checkNonOwnerRead(createdRfiId: string | undefined): Promise<void> {
  const unowned = await getRfis(COMMS_PROJECT_ID, NONOWNER, "§8.A EBATT-514 RA-514g non-owner GET");
  const absent = await getRfis(ABSENT_PROJECT_ID, NONOWNER, "§8.A EBATT-514 RA-514g nonexistent project GET");
  const identity = denialIdentity(unowned, absent);
  // If RA-514f produced no id it is already red; the leak check then has nothing to look for.
  const leaked = createdRfiId !== undefined && unowned.text.includes(createdRfiId);
  check(
    LEG_G,
    unowned.status === 403 && absent.status === 403 && !leaked && identity.ok,
    `unowned=${unowned.status} absent=${absent.status}, RA-514f rfiId leaked: ${leaked}; ${identity.detail}`,
  );
}

/** RA-514h — the chat route's tool registry (which includes comms-tools.ts) imports. */
async function checkChatLiveness(): Promise<void> {
  const chat = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CHAT_BODY),
    },
    { label: "§8.A EBATT-514 RA-514h chat route module-graph liveness POST", retries: 0 },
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
  const before = await ownerList("§8.A EBATT-514 RA-514e owner list before");

  await runDenialLegs();

  // RA-514e — the owner's count, before RA-514a and after RA-514d.
  const after = await ownerList("§8.A EBATT-514 RA-514e owner list after");
  check(
    LEG_E,
    before.count !== undefined && after.count === before.count,
    `before=${String(before.count)} after=${String(after.count)} ` +
      `(undefined = owner GET not 200 with a count) — before ${before.detail} / after ${after.detail}`,
  );

  const createdRfiId = await checkOwnerCreate(after);
  await checkNonOwnerRead(createdRfiId);
  await checkChatLiveness();
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-514 runtime acceptance against ${BASE_URL}`);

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
  console.log("\n[§8.A] PASSED — all EBATT-514 runtime acceptance legs green.");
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
