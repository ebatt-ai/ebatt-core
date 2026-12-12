/**
 * EBATT-506 §8.A Runtime Acceptance — transmittal authorization on the REST
 * lane, and module load of the edited AI tool. Proven on a REAL Workers
 * preview, not a vitest mock.
 *
 * WHAT THESE LEGS PROVE.
 *
 *   RA-506a — a same-tenant non-owner POSTing a schema-valid transmittal into
 *   the fixture owner's comms project (FIXTURE.commsProjectId)
 *   gets 403 with `success: false`, and no `transmittalId` appears anywhere in
 *   the response.
 *
 *   RA-506b — AC#2 denial identity. The same non-owner, the same body, against
 *   a project id that cannot exist. Status, `error`, the `metadata` key set and
 *   every `metadata` field except `requestId` must equal RA-506a's — the
 *   comparison RA-499c makes (`apiError` stamps a fresh requestId into every
 *   response, src/lib/api/response.ts).
 *
 *   RA-506c — the other namespace answers a clean 4xx. The OWNER POSTs with
 *   FIXTURE.commsRefusedProjectId, a project they own in the namespace the
 *   comms tables do not store, so the comms gate refuses it; the response must
 *   be 4xx, never 5xx, never contain `D1_ERROR`, and never carry a
 *   `transmittalId`.
 *
 *   RA-506d — nothing was written. The owner's transmittal count for
 *   FIXTURE.commsProjectId (GET /api/v1/transmittals) is read before RA-506a
 *   and again after RA-506c, RA-506f and RA-506h; both reads are 200 and the counts are
 *   equal. The pre-count keeps the leg correct on local reruns against a dirty D1.
 *
 *   RA-506e — module load of the edited AI tool. POST /api/v1/ai/chat with a
 *   body deliberately missing `messages` (the EBATT-434 liveness pattern). The
 *   chat route builds its tool registry from createAllTools → createCommsTools,
 *   so a non-5xx answer, or the handler's own no-key 503 `AI service not
 *   configured`, proves the edited comms-tools.ts imported on the edge.
 *
 *   RA-506f — an unresolvable versionId is refused with the project denial
 *   (EBATT-506 Sprint 3, spec §4.3). The OWNER POSTs into their own
 *   FIXTURE.commsProjectId with a versionId that was never seeded. The
 *   route gate and the query-layer gate both admit the owner, so this is the
 *   one leg that reaches version resolution inside createTransmittal. It must
 *   answer 403 with `success: false`, an `error` deep-equal to RA-506a's (spec
 *   §4.2 — no distinguishable reason), no `transmittalId`, and no `D1_ERROR`.
 *   It runs before RA-506d's post-count, so RA-506d also proves it wrote
 *   nothing.
 *
 *   RA-506h — an absent PORTAL manufacturer gets the recipient error, not the
 *   project denial (EBATT-506 Sprint 4, spec §4.4). The OWNER POSTs into their
 *   own FIXTURE.commsProjectId with the owned FIXTURE.docVersionId and a
 *   PORTAL partyId of String(Number.MAX_SAFE_INTEGER): shape-valid, and never
 *   reached by AUTOINCREMENT, so deterministically absent. It must answer 400
 *   `validation_error` with the route's INVALID_RECIPIENT message, an `error`
 *   NOT deep-equal to RA-506a's (spec §4.2 non-collapse), no `transmittalId`
 *   and no `D1_ERROR`. It runs before RA-506d's post-count, so RA-506d also
 *   proves it wrote nothing. It is the first edge run of the manufacturers
 *   existence SQL's deny branch.
 *
 *   RA-506g — the owner creates a transmittal (2xx). Same owner, project and
 *   owned version, with a PORTAL partyId of FIXTURE.transmittalManufacturerId
 *   (seeded). It must answer 201 with `success: true` and a string
 *   `transmittalId`, and the owner's list must then show the count one higher
 *   than RA-506d's post-count, with the returned id in it. It is the only leg
 *   that shows the whole write path ADMITTING an owner on real D1: the route
 *   gate, the query-layer gate, version resolution returning an owned version,
 *   the manufacturers SQL finding a number-bound id, and every batch FK
 *   (0020:52, :63, :64, :74, :85). It runs after RA-506d's post-count.
 *
 * WHAT THESE LEGS DO NOT PROVE.
 *
 *   RA-506a–d are ROUTE-LEVEL. The REST route's comms project gate
 *   (src/app/api/v1/transmittals/route.ts, `verifyCommsProjectOwnership`,
 *   Sprint 2 of EBATT-781) runs BEFORE createTransmittal, so none of these legs isolates the new
 *   query-layer gate inside createTransmittal. They pin the unchanged REST
 *   contract — AC#2 identity, a clean 4xx for the other namespace, nothing
 *   written — on the tree that carries the new gate. The query-layer gate is
 *   pinned by unit Q1–Q6 (src/__tests__/comms/transmittal-queries.test.ts).
 *
 *   RA-506f proves the Sprint 3 shortfall denial and that the resolution SQL
 *   parses and runs on real D1; RA-506g proves the resolver ADMITS an owned
 *   version. RA-506f uses a nonexistent version rather than another user's,
 *   because the seed has no doc version owned by the non-owner; both take the
 *   same shortfall path and differ only in which SQL predicate excludes the
 *   row. The other-user predicate is pinned by unit V2/V7 (same test file).
 *
 *   RA-506e proves MODULE LOAD only, not tool behaviour. The AI lane is not
 *   driven end-to-end: electing the createTransmittal tool needs a model call
 *   (ANTHROPIC_API_KEY, model-dependent tool choice), which is not
 *   deterministic enough for a floor leg. The tool's denial mapping, ctx
 *   threading and notification suppression are pinned by unit T1–T8
 *   (src/__tests__/comms/transmittal-callsite-binding.test.ts).
 *
 *   RA-506g admits a PORTAL recipient only. The EMAIL admit path is pinned at
 *   unit level (P4, src/__tests__/comms/transmittal-queries.test.ts): an EMAIL
 *   recipient on a machine where both RESEND_API_KEY and
 *   TRANSMITTAL_TOKEN_SECRET are set would make a real Resend call, while a
 *   PORTAL recipient returns `skipped_portal` and writes no revision event.
 *
 * WRITES EXACTLY ONE TRANSMITTAL ON SUCCESS (RA-506g). Every other leg is a
 * denial or a read; a regression that admits RA-506a/b/c/f/h would write more
 * `transmittals*` rows to the preview's D1 — in CI the job's ephemeral local
 * D1. The seed's EBATT-506 cleanup deletes (scripts/seed-runtime-acceptance-e2e.ts
 * buildCleanupSql) clear them child-first on a re-seed. The EBATT-505 step after
 * this one reads doc-register counts only, so these writes cannot reach it.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print as `PASS  RA-506x` with exactly TWO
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
 * SAME-TENANT non-owner). FIXTURE.commsProjectId, FIXTURE.commsRefusedProjectId,
 * FIXTURE.docVersionId and FIXTURE.transmittalManufacturerId are imported from the seed module
 * (importing it never runs the seed). No
 * `Origin` header is sent: `authenticateRequest` rejects session auth only when
 * one is present and not allowed, and Node's fetch sends none.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + projects
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_NONOWNER_SESSION=<token> \
 *          npx tsx scripts/verify-ebatt-506-transmittal-authz-runtime.ts
 *        (alias: npm run verify:runtime:transmittal-authz)
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";

/** A project the fixture owner owns in the other namespace, so the comms gate refuses it (RA-506c). */
const REFUSED_PROJECT_ID = FIXTURE.commsRefusedProjectId;

/** The owner's comms project: the namespace the comms gate admits (src/lib/comms/project-gate.ts). */
const COMMS_PROJECT_ID = FIXTURE.commsProjectId;

/** UUID-shaped and never seeded (RA-506b). */
const NONEXISTENT_PROJECT_ID = "506e0000-0000-4000-8000-0000000000de";

/** UUID-shaped, never seeded, and distinct from NONEXISTENT_PROJECT_ID (RA-506f). */
const NONEXISTENT_VERSION_ID = "506e0000-0000-4000-8000-0000000000f0";

/** Passes the PORTAL shape rule; AUTOINCREMENT never reaches it (RA-506h). */
const ABSENT_MANUFACTURER_ID = String(Number.MAX_SAFE_INTEGER);

/** The seeded manufacturers row RA-506g's PORTAL recipient resolves to. */
const PORTAL_MANUFACTURER_ID = String(FIXTURE.transmittalManufacturerId);

/** Mirrors src/app/api/v1/transmittals/route.ts INVALID_RECIPIENT_MESSAGE (not imported: it would pull `next` into a tsx script). */
const INVALID_RECIPIENT_MESSAGE = "One or more recipients are not valid for this transmittal";

interface ProbeRecipient {
  partyId: string;
  deliveryMethod: "PORTAL" | "EMAIL";
}

/** The recipient RA-506a/b/c/f have always sent. */
const DEFAULT_RECIPIENT: ProbeRecipient = { partyId: "e2e-ra-506@example.invalid", deliveryMethod: "EMAIL" };

/** The only `metadata` key allowed to differ between two denials (see RA-506b). */
const VOLATILE_METADATA_KEY = "requestId";

const TRANSMITTALS_PATH = "/api/v1/transmittals";
const CHAT_PATH = "/api/v1/ai/chat";

/** Deliberately missing `messages`: the chat route answers without a model call. */
const CHAT_BODY = { ebatt506: "module-graph liveness probe, no model call" };

const LEG_A = "RA-506a transmittal POST denies a same-tenant non-owner with 403";
const LEG_B = "RA-506b unowned-project denial is indistinguishable from not-found";
const LEG_C = "RA-506c an id the comms gate refuses gets a clean 4xx, no D1_ERROR";
const LEG_D = "RA-506d the owner's transmittal count is unchanged";
const LEG_E = "RA-506e chat route loads the edited comms-tools module";
const LEG_F = "RA-506f an owner naming an unresolvable versionId gets the project denial";
const LEG_G = "RA-506g the owner creates a transmittal with an owned version and a PORTAL manufacturer (2xx)";
const LEG_H = "RA-506h an absent PORTAL manufacturer gets the recipient error, not the project denial";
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

/** A body that satisfies createTransmittalSchema (issuedBy included); projectId, versionId and recipient vary. */
function transmittalBody(
  projectId: string,
  versionId: string = FIXTURE.docVersionId,
  recipient: ProbeRecipient = DEFAULT_RECIPIENT,
): Record<string, unknown> {
  return {
    projectId,
    subject: "EBATT-506 §8.A probe",
    purposeCode: "IFR",
    issuedBy: "e2e-ra-506",
    items: [{ versionId, requiredAction: "REVIEW" }],
    recipients: [{ partyId: recipient.partyId, deliveryMethod: recipient.deliveryMethod }],
  };
}

async function postTransmittal(
  projectId: string,
  session: string,
  label: string,
  versionId?: string,
  recipient?: ProbeRecipient,
): Promise<ProbeResult> {
  // retries: 0 — a POST is not idempotent (probe-fetch SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${TRANSMITTALS_PATH}`,
    {
      method: "POST",
      headers: { cookie: cookieHeader(session), "content-type": "application/json" },
      body: JSON.stringify(transmittalBody(projectId, versionId, recipient)),
    },
    { label, retries: 0 },
  );
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

interface OwnerList {
  count: number | undefined;
  /** Listed transmittal ids (empty unless the GET answered 200 with an array). */
  ids: string[];
  detail: string;
}

/** The owner's transmittal count and ids; count is `undefined` if the GET did not answer 200 with a numeric count. */
async function ownerCount(label: string): Promise<OwnerList> {
  const res = await probeFetch(
    `${BASE_URL}${TRANSMITTALS_PATH}?projectId=${encodeURIComponent(COMMS_PROJECT_ID)}`,
    { headers: { cookie: cookieHeader(SESSION) } },
    { label, retries: 0 },
  );
  const result = asRecord(parseJson(res.text)?.result);
  const count = result?.count;
  const listed = res.status === 200 && Array.isArray(result?.transmittals) ? result.transmittals : [];
  return {
    count: res.status === 200 && typeof count === "number" ? count : undefined,
    ids: listed.map((t: unknown) => asRecord(t)?.id).filter((id): id is string => typeof id === "string"),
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

/** Every caller-observable field of two denials equal except the per-response requestId (RA-506b). */
function checkDenialIdentity(leg: string, unowned: ProbeResult, absent: ProbeResult): void {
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
  check(
    leg,
    sameStatus && errorPresent && errorsEqual && metaStableFieldsEqual,
    `unowned=${unowned.status} nonexistent=${absent.status}; ` +
      `error present: ${errorPresent}, error deep-equal: ${errorsEqual}, ` +
      `metadata key sets equal: ${metaKeysEqual}, ` +
      `metadata stable fields equal: ${metaStableFieldsEqual}; ` +
      `unowned body ${slice(unowned.text)} vs nonexistent body ${slice(absent.text)}`,
  );
}

async function checkChatLiveness(): Promise<void> {
  const chat = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CHAT_BODY),
    },
    { label: "§8.A EBATT-506 RA-506e chat route module-graph liveness POST", retries: 0 },
  );
  // The 503 `AI service not configured` is returned from INSIDE the POST
  // handler (no ANTHROPIC_API_KEY in CI), so reaching it proves the module
  // graph — createAllTools → createCommsTools — imported (EBATT-434 T3).
  const chatUnconfigured = chat.status === 503 && chat.text.includes("AI service not configured");
  check(
    LEG_E,
    chat.status > 0 && (chat.status < 500 || chatUnconfigured),
    `got ${chat.status} ${slice(chat.text)}. A 5xx other than the no-key 503 means ` +
      "the chat route's tool registry failed to import (comms-tools.ts is in it)",
  );
}

/** RA-506h — owner, own project, owned version, a shape-valid but absent PORTAL manufacturer. */
async function checkAbsentManufacturer(projectDenial: ProbeResult): Promise<void> {
  const res = await postTransmittal(
    COMMS_PROJECT_ID,
    SESSION,
    "§8.A EBATT-506 RA-506h absent manufacturer",
    FIXTURE.docVersionId,
    { partyId: ABSENT_MANUFACTURER_ID, deliveryMethod: "PORTAL" },
  );
  const error = asRecord(res.json?.error);
  check(
    LEG_H,
    res.status === 400 &&
      res.json?.success === false &&
      error?.type === "validation_error" &&
      error?.message === INVALID_RECIPIENT_MESSAGE &&
      !deepEqual(res.json?.error, projectDenial.json?.error) &&
      !res.text.includes("transmittalId") &&
      !res.text.includes("D1_ERROR"),
    `got ${res.status} (201 = the manufacturers check is missing and a row was written; ` +
      `403 = collapsed into the project denial, or the gate/version resolver denied a real owner; ` +
      `400 with another message = the route's INVALID_RECIPIENT text drifted) — ${slice(res.text)}`,
  );
}

/** RA-506g — the owner creates a transmittal naming the seeded PORTAL manufacturer (2xx). */
async function checkOwnerCreate(after: OwnerList): Promise<void> {
  const res = await postTransmittal(
    COMMS_PROJECT_ID,
    SESSION,
    "§8.A EBATT-506 RA-506g owner create",
    FIXTURE.docVersionId,
    { partyId: PORTAL_MANUFACTURER_ID, deliveryMethod: "PORTAL" },
  );
  const transmittalId = asRecord(res.json?.result)?.transmittalId;
  const created = res.status === 201 && res.json?.success === true && typeof transmittalId === "string";
  const afterCreate = await ownerCount("§8.A EBATT-506 RA-506g count after create");
  check(
    LEG_G,
    created &&
      !res.text.includes("D1_ERROR") &&
      after.count !== undefined &&
      afterCreate.count === after.count + 1 &&
      afterCreate.ids.includes(transmittalId as string),
    `got ${res.status} (403 = the gate or version resolver denied a real owner (Sprint 3 R2); ` +
      `400 = the manufacturers check did not find the seeded id (seed missing, or a ` +
      `string/integer affinity bind); 500 = a batch FK failed); count ${String(after.count)} -> ` +
      `${String(afterCreate.count)}, id listed: ${afterCreate.ids.includes(String(transmittalId))} — ` +
      `${slice(res.text)} / list ${afterCreate.detail}`,
  );
}

async function runLegs(): Promise<void> {
  const before = await ownerCount("§8.A EBATT-506 RA-506d count before");

  // RA-506a — non-owner, the owner's comms project.
  const unowned = await postTransmittal(COMMS_PROJECT_ID, NONOWNER, "§8.A EBATT-506 RA-506a non-owner");
  check(
    LEG_A,
    unowned.status === 403 && unowned.json?.success === false && !unowned.text.includes("transmittalId"),
    `got ${unowned.status} (201 = non-owner admitted and a row written; 400 = body no ` +
      `longer satisfies createTransmittalSchema; 500 = route threw) — ${slice(unowned.text)}`,
  );

  // RA-506b — AC#2: unowned vs absent, same non-owner session and body.
  const absent = await postTransmittal(
    NONEXISTENT_PROJECT_ID,
    NONOWNER,
    "§8.A EBATT-506 RA-506b nonexistent project",
  );
  checkDenialIdentity(LEG_B, unowned, absent);

  // RA-506c — owner, a project the comms gate refuses: clean 4xx, never the raw FK error.
  const other = await postTransmittal(REFUSED_PROJECT_ID, SESSION, "§8.A EBATT-506 RA-506c other namespace");
  check(
    LEG_C,
    other.status >= 400 &&
      other.status < 500 &&
      !other.text.includes("D1_ERROR") &&
      !other.text.includes("transmittalId"),
    `got ${other.status} (5xx or D1_ERROR = the refused id reached the ` +
      `INSERT; 201 = admitted and written) — ${slice(other.text)}`,
  );

  // RA-506f — owner, own comms project, a versionId that resolves to no owned project.
  const badVersion = await postTransmittal(
    COMMS_PROJECT_ID,
    SESSION,
    "§8.A EBATT-506 RA-506f unresolvable version",
    NONEXISTENT_VERSION_ID,
  );
  check(
    LEG_F,
    badVersion.status === 403 &&
      badVersion.json?.success === false &&
      asRecord(badVersion.json?.error) !== undefined &&
      !badVersion.text.includes("transmittalId") &&
      !badVersion.text.includes("D1_ERROR") &&
      deepEqual(badVersion.json?.error, unowned.json?.error),
    `got ${badVersion.status} (500 = the version reached the INSERT (FK 0020:64); ` +
      `201 = admitted and written; 403 with a different error = a distinguishable denial) — ` +
      `${slice(badVersion.text)} vs RA-506a ${slice(unowned.text)}`,
  );

  await checkAbsentManufacturer(unowned);

  // RA-506d — the owner's count, before RA-506a and after RA-506c/f/h.
  const after = await ownerCount("§8.A EBATT-506 RA-506d count after");
  check(
    LEG_D,
    before.count !== undefined && after.count === before.count,
    `before=${String(before.count)} after=${String(after.count)} ` +
      `(undefined = owner GET not 200 with a count) — before ${before.detail} / after ${after.detail}`,
  );

  await checkOwnerCreate(after);

  // RA-506e — the edited comms-tools.ts loads on the edge.
  await checkChatLiveness();
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-506 runtime acceptance against ${BASE_URL}`);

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
  console.log("\n[§8.A] PASSED — all EBATT-506 runtime acceptance legs green.");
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
