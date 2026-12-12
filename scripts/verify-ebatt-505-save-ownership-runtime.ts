/**
 * EBATT-505 §8.A Runtime Acceptance — the save-primitive ownership gate and
 * the owner-scoped project lookup on `POST /api/v1/projects/{id}/drawings`.
 * Proven on a REAL Workers preview, not a vitest mock.
 *
 * WHAT THESE LEGS PROVE.
 *
 *   RA-505a — the IDOR, closed. A same-tenant non-owner POSTing a valid
 *   `composeInput` against the fixture user's project gets 404
 *   `Project not found`. Before EBATT-505 Sprint 3 the lookup was tenant-scoped
 *   only, so the non-owner was admitted past it and got 400 `Missing pdf_FLOOR`
 *   (the bug), or reached `saveGeneratedDocument` with parts attached.
 *
 *   RA-505b — the owner still gets through. The same request as the owner
 *   returns 400 `Missing pdf_FLOOR`: the missing-part check fires AFTER the
 *   project lookup and BEFORE the first save, so the `user_id` predicate is
 *   shown to discriminate on ownership rather than reject everyone. Nothing is
 *   persisted.
 *
 *   RA-505c — AC#2 denial identity. RA-505a's response versus the same request
 *   against a project id that cannot exist, both as the non-owner. Status,
 *   `error` and every `metadata` key except `requestId` must be equal, and the
 *   metadata key sets must match — the comparison RA-499c makes, for the same
 *   reason (`apiError` stamps a fresh requestId into every response,
 *   src/lib/api/response.ts).
 *
 *   RA-505d — nothing was planted. The spec defines this as the owner's
 *   doc-register count before and after RA-505a. RA-505a carries no pdf parts,
 *   so no version of the route can write on that request and the count cannot
 *   change on any tree — that form asserts nothing. Correction C5
 *   (docs/plans/EBATT-505-Sprint3-implementation-plan.md §2): RA-505d issues
 *   its OWN non-owner POST WITH three small pdf parts, asserts it returns 404,
 *   and asserts the owner's count is unchanged. On the pre-505 tree that
 *   request plants 3 documents; with Sprint 2 only it returns 400.
 *
 * WHAT THESE LEGS DO NOT PROVE. No leg reaches `saveDeliverableToRegister`.
 * Driving it needs `POST /api/v1/ai/chat` to elect a tool call, which is
 * model-dependent and not deterministic enough for a floor leg; manufacturing a
 * direct-invocation route would be a leg that tests the fixture. The tool lane
 * is covered by unit T3.1–T3.3b (src/__tests__/doc-register/
 * save-deliverable-tool.test.ts) plus the fact that its gate is the SAME
 * primitive gate the drawings route's callers reach.
 *
 * WRITES ONLY ON FAILURE. RA-505a/b/c send no pdf parts and persist nothing.
 * RA-505d's with-parts request writes 3 documents to the preview's D1/R2 only
 * if the fix has regressed — in CI that is the job's ephemeral local D1, and
 * this probe is registered LAST among the probe steps so such a write cannot
 * reach a later probe.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print as `PASS  RA-505x` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh:51` counts legs with
 * `grep -cE 'PASS  RA-'`. Adding legs only raises the floor, so no
 * `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing fixture var or an unreachable preview emits every
 * leg as a FAILURE and exits 1, so the legs are still counted.
 *
 * FIXTURE. From `scripts/seed-runtime-acceptance-e2e.ts`, RAW values (this probe
 * builds the `ebatt_session=<value>` header itself): `E2E_SESSION_COOKIE` (the
 * owner), `E2E_NONOWNER_SESSION` (a SAME-TENANT non-owner), `E2E_PROJECT_ID`
 * (a `project_contexts` row owned by the fixture user). No `Origin` header is
 * sent: `authenticateRequest` rejects session auth only when one is present
 * and not allowed, and Node's fetch sends none (the same-origin server path).
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + project
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_PROJECT_ID=<uuid> E2E_NONOWNER_SESSION=<token> \
 *          npx tsx scripts/verify-ebatt-505-save-ownership-runtime.ts
 *        (alias: npm run verify:runtime:save-ownership)
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { data as optimalSystem } from "../src/lib/3d/fixtures/optimal";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const PROJECT_ID = process.env.E2E_PROJECT_ID ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";

/** A syntactically valid project id that cannot exist (RA-505c). */
const NONEXISTENT_PROJECT_ID = "00000000-0000-4000-8000-000000000505";

/** The only `metadata` key allowed to differ between two denials (see RA-505c). */
const VOLATILE_METADATA_KEY = "requestId";

/** The route's DOC_ORDER part names (drawings/route.ts). */
const PDF_DOC_TYPES = ["FLOOR", "ELEVATION_2D", "FLOOR3D"] as const;

/** A few bytes with a PDF header — enough for a part to be a File, never rendered. */
const PDF_PART_BYTES = "%PDF-1.4\n%EBATT-505 RA-505d\n";

/**
 * A `composeInput` that satisfies `requestSchema` (drawings/_shared.ts), so the
 * request reaches the project lookup. systemData is the shipped demo fixture;
 * ROOM / electrical / issueDate match scripts/verify-rack-drawings-runtime.ts.
 */
const COMPOSE_INPUT = {
  systemData: optimalSystem,
  room: {
    roomLengthM: 10,
    roomWidthM: 6,
    cabinets: [{ rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }],
    ports: [],
  },
  electrical: { systemVoltageV: 480 },
  issueDate: "2026-06-13",
};

const DRAWINGS_PATH = (projectId: string): string =>
  `/api/v1/projects/${encodeURIComponent(projectId)}/drawings`;
const REGISTER_PATH = (projectId: string): string =>
  `/api/v1/doc-register?projectId=${encodeURIComponent(projectId)}`;

const LEG_A = "RA-505a drawings POST denies a same-tenant non-owner with 404";
const LEG_B = "RA-505b drawings POST admits the owner past the project lookup";
const LEG_C = "RA-505c unowned-project denial is indistinguishable from not-found";
const LEG_D = "RA-505d a rejected non-owner write leaves the owner's register unchanged";
const LEGS = [LEG_A, LEG_B, LEG_C, LEG_D] as const;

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

function cookieHeader(session: string): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
}

async function postDrawings(
  projectId: string,
  session: string,
  withParts: boolean,
  label: string,
): Promise<ProbeResult> {
  const fd = new FormData();
  fd.set("composeInput", JSON.stringify(COMPOSE_INPUT));
  if (withParts) {
    for (const docType of PDF_DOC_TYPES) {
      fd.set(
        `pdf_${docType}`,
        new Blob([PDF_PART_BYTES], { type: "application/pdf" }),
        `${docType}.pdf`,
      );
    }
  }
  const res = await probeFetch(
    `${BASE_URL}${DRAWINGS_PATH(projectId)}`,
    { method: "POST", headers: { cookie: cookieHeader(session) }, body: fd },
    { label, retries: 0 },
  );
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

/** The owner's document count, or `undefined` if the register GET did not answer 200 with an array. */
async function registerCount(label: string): Promise<number | undefined> {
  const res = await probeFetch(
    `${BASE_URL}${REGISTER_PATH(PROJECT_ID)}`,
    { headers: { cookie: cookieHeader(SESSION) } },
    { label, retries: 0 },
  );
  const documents = asRecord(parseJson(res.text)?.result)?.documents;
  return res.status === 200 && Array.isArray(documents) ? documents.length : undefined;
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

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** RA-505c: every caller-observable field equal except the per-response requestId. */
function checkDenialIdentity(unowned: ProbeResult, absent: ProbeResult): void {
  const sameStatus = unowned.status === absent.status;
  const errorPresent = asRecord(unowned.json?.error) !== undefined;
  const errorsEqual = deepEqual(unowned.json?.error, absent.json?.error);
  const metaA = asRecord(unowned.json?.metadata);
  const metaC = asRecord(absent.json?.metadata);
  const metaKeysEqual =
    metaA !== undefined &&
    metaC !== undefined &&
    deepEqual(Object.keys(metaA).sort(), Object.keys(metaC).sort());
  const metaStableFieldsEqual =
    metaKeysEqual &&
    Object.keys(metaA)
      .filter((k) => k !== VOLATILE_METADATA_KEY)
      .every((k) => deepEqual(metaA[k], metaC[k]));
  check(
    LEG_C,
    sameStatus && errorPresent && errorsEqual && metaStableFieldsEqual,
    `unowned=${unowned.status} nonexistent=${absent.status}; ` +
      `error present: ${errorPresent}, error deep-equal: ${errorsEqual}, ` +
      `metadata key sets equal: ${metaKeysEqual}, ` +
      `metadata stable fields equal: ${metaStableFieldsEqual}; ` +
      `unowned body ${slice(unowned.text)} vs nonexistent body ${slice(absent.text)}`,
  );
}

async function runLegs(): Promise<void> {
  const before = await registerCount("§8.A EBATT-505 RA-505d count before");

  // RA-505a — non-owner, the owner's project, no parts.
  const unowned = await postDrawings(PROJECT_ID, NONOWNER, false, "§8.A EBATT-505 RA-505a non-owner");
  const errA = asRecord(unowned.json?.error);
  check(
    LEG_A,
    unowned.status === 404 &&
      errA?.type === "validation_error" &&
      errA?.message === "Project not found",
    `got ${unowned.status} (400 Missing pdf_FLOOR = non-owner admitted past lookup (the bug); ` +
      `500 = route threw) — ${slice(unowned.text)}`,
  );

  // RA-505b — owner, same request. 400 Missing pdf_FLOOR fires after the
  // lookup and before the first save, so nothing is persisted.
  const owner = await postDrawings(PROJECT_ID, SESSION, false, "§8.A EBATT-505 RA-505b owner");
  const errB = asRecord(owner.json?.error);
  check(
    LEG_B,
    owner.status === 400 &&
      typeof errB?.message === "string" &&
      errB.message.includes("Missing pdf_FLOOR"),
    `got ${owner.status} (404 = owner rejected by the lookup; 400 Invalid request body = ` +
      `fixture no longer satisfies requestSchema) — ${slice(owner.text)}`,
  );

  // RA-505c — AC#2: unowned vs absent, same non-owner session.
  const absent = await postDrawings(
    NONEXISTENT_PROJECT_ID,
    NONOWNER,
    false,
    "§8.A EBATT-505 RA-505c nonexistent project",
  );
  checkDenialIdentity(unowned, absent);

  // RA-505d (C5) — a non-owner write WITH parts: must be 404 and plant nothing.
  const write = await postDrawings(PROJECT_ID, NONOWNER, true, "§8.A EBATT-505 RA-505d non-owner write");
  const after = await registerCount("§8.A EBATT-505 RA-505d count after");
  check(
    LEG_D,
    before !== undefined && after === before && write.status === 404,
    `before=${String(before)} after=${String(after)} write status=${write.status} ` +
      `(undefined count = owner register GET not 200) — ${slice(write.text)}`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-505 runtime acceptance against ${BASE_URL}`);

  const missing = [
    SESSION ? "" : "E2E_SESSION_COOKIE",
    PROJECT_ID ? "" : "E2E_PROJECT_ID",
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
  console.log("\n[§8.A] PASSED — all EBATT-505 runtime acceptance legs green.");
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
