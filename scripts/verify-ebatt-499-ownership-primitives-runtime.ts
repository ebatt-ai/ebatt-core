/**
 * EBATT-499 §8.A Runtime Acceptance — the ownership primitives module after
 * Sprint 2 added `verifyProjectWorkflowOwnership` beside the existing
 * `verifyProjectContextOwnership`. Proven on a REAL Workers preview, not a
 * vitest mock.
 *
 * WHAT THESE LEGS PROVE — AND WHAT THEY DO NOT. Stated plainly, because the
 * honest answer is narrower than the spec title suggests.
 *
 *   EXACTLY ONE leg reaches the edited module. `packages/download/route.ts`
 *   imports `verifyProjectContextOwnership` (`:15`) and calls it at `:79`, so
 *   RA-499d is the leg that proves editing
 *   `src/lib/doc-register/ownership.ts` — a module NINE live API routes import
 *   — did not regress its live `project_contexts` primitive.
 *
 *   RA-499a/b/c do NOT reach it, and must not be read as if they did.
 *   `GET /api/v1/doc-register` carries a PRIVATE `verifyProjectOwnership` copy
 *   (`doc-register/route.ts:22-32` — one of the eleven SPEC §2.3 enumerates),
 *   does not import this module, and cannot reach it transitively either
 *   (`src/lib/doc-register/index.ts` does not re-export `ownership.ts`). Those
 *   three are ROUTE-level legs: RA-499a/b assert SPEC §3 journeys 1-2 are
 *   unchanged, and RA-499c — the one this programme most needs — pins the AC#2
 *   denial-identity property at the edge so no later item can erode it without
 *   a red leg.
 *
 *   They do NOT exercise `verifyProjectWorkflowOwnership`, the function this
 *   sprint adds. It has zero callers when EBATT-499 merges (deliberately — SPEC
 *   §4.3), and `scripts/seed-runtime-acceptance-e2e.ts` seeds no
 *   `project_workflows` row, so there is no route and no fixture through which a
 *   probe could reach it. Asserting it at runtime belongs to the programme item
 *   that gives it a caller. Manufacturing a throwaway route or fixture here
 *   would be a leg that tests the fixture. Its SQL is instead evidenced
 *   statically against migrations/0014, 0001 and 0004 — see the unit suite
 *   `src/__tests__/doc-register/ownership-primitives.test.ts`.
 *
 * RA-499c IS THE LEG THIS PROGRAMME MOST NEEDS. AC#2 says a caller must not be
 * able to tell "this project exists but is not yours" from "this project does
 * not exist". Both requests are therefore issued as the SAME non-owner session —
 * that is the faithful reproduction of an attacker enumerating project ids.
 * The comparison EXCLUDES `requestId`: `apiError` stamps a fresh one into every
 * response (src/lib/api/response.ts:70,91-94), so whole-body equality is
 * impossible by construction and asserting it would yield a leg that can only
 * fail. Every OTHER field of `metadata` must match and the key sets must be
 * equal, so a future field added there cannot smuggle in a discriminator.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print as `RA-499a`…`RA-499d` and `check()`
 * emits `PASS  ` / `FAIL  ` with exactly TWO spaces, because
 * `scripts/ra-floor-guard.sh:51` counts legs with `grep -cE 'PASS  RA-'`. Any
 * other label or spacing makes the leg invisible to the floor, the one guard
 * that catches a probe being deleted or unregistered (ebatt#876). Adding legs
 * only raises the floor, which is always fine (`ra-floor-guard.sh:16`), so no
 * `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. An absent fixture var means the CI wiring broke, not that
 * there is nothing to assert. Every leg is emitted as a FAILURE and the process
 * exits 1, so the legs are still counted rather than silently vanishing from the
 * floor (#785; the same shape as verify-ebatt-498-project-page-runtime.ts:175-193).
 *
 * FIXTURE. All four vars come from `scripts/seed-runtime-acceptance-e2e.ts` and
 * hold RAW values — this probe builds the `ebatt_session=<value>` header itself.
 * `E2E_PROJECT_ID` is a `project_contexts` row owned by the fixture user;
 * `E2E_NONOWNER_SESSION` (`:516`) is a SAME-TENANT non-owner, which is what
 * makes RA-499b/c a real authorization test rather than a tenant test;
 * `E2E_DOC_ID` (`:515`) is the seeded doc RA-499d needs.
 *
 * Read-only: four GETs against auth-gated API routes. Nothing is persisted.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + project + doc
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_PROJECT_ID=<uuid> E2E_NONOWNER_SESSION=<token> E2E_DOC_ID=<uuid> \
 *          npx tsx scripts/verify-ebatt-499-ownership-primitives-runtime.ts
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const PROJECT_ID = process.env.E2E_PROJECT_ID ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";
const DOC_ID = process.env.E2E_DOC_ID ?? "";

/**
 * A syntactically valid project id that cannot exist. RA-499c compares the
 * denial for THIS id against the denial for a real project the caller does not
 * own; if the two differ in any way a caller can observe, the enumeration
 * oracle AC#2 closes is still open.
 *
 * `listRegisterQuerySchema` is `z.string().min(1)` (src/lib/doc-register/schemas.ts:64),
 * not a UUID check, so any non-empty id reaches the ownership check. A UUID
 * literal is used anyway: deterministic, and realistic against the real id format.
 */
const NONEXISTENT_PROJECT_ID = "00000000-0000-4000-8000-000000000499";

/** The only `metadata` key allowed to differ between two denials (see RA-499c). */
const VOLATILE_METADATA_KEY = "requestId";

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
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

async function get(path: string, cookie: string, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${cookie}` } },
    { label, retries: 0 },
  );
  let json: Record<string, unknown> | undefined;
  try {
    const parsed: unknown = JSON.parse(res.text);
    if (parsed !== null && typeof parsed === "object") {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    // Not JSON — a Worker crash page or an HTML error. `json` stays undefined and
    // the leg's assertion fails with the body slice in its detail.
  }
  return { status: res.status, text: res.text, json };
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

const REGISTER_PATH = (projectId: string): string =>
  `/api/v1/doc-register?projectId=${encodeURIComponent(projectId)}`;

/**
 * RA-499d's URL. The `docId` param is NOT optional decoration.
 *
 * SPEC §8.A specifies `?projectId=…` alone. That request reaches NONE of the
 * route's three mode branches — each is gated on `docId && projectId`
 * (src/app/api/v1/packages/download/route.ts:73), `category && projectId` (:108)
 * or `docIds && projectId` — so it falls through to a validation error WITHOUT
 * ever calling `verifyProjectContextOwnership` (:79). As specified the leg would
 * have been green while asserting nothing about the edited module. Adding
 * `docId` (already seeded, and already required by the workflow's seed-guard)
 * puts the request on the single-doc branch, where ownership is checked at :79
 * BEFORE the file lookup at :88 — which is why 404 is an acceptable outcome
 * here and 403 is not. Recorded as a deliberate correction in
 * docs/plans/EBATT-499-Sprint2-implementation-plan.md §4.4.
 */
const DOWNLOAD_PATH = (docId: string, projectId: string): string =>
  `/api/v1/packages/download?docId=${encodeURIComponent(docId)}&projectId=${encodeURIComponent(projectId)}`;

const LEG_A = "RA-499a doc-register returns 200 with a documents array for the owner";
const LEG_B = "RA-499b doc-register denies a same-tenant non-owner";
const LEG_C = "RA-499c denial for an unowned project is indistinguishable from not-found";
const LEG_D = "RA-499d packages/download single-doc path still authorises the owner";

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-499 runtime acceptance against ${BASE_URL}`);

  const missing = [
    SESSION ? "" : "E2E_SESSION_COOKIE",
    PROJECT_ID ? "" : "E2E_PROJECT_ID",
    NONOWNER ? "" : "E2E_NONOWNER_SESSION",
    DOC_ID ? "" : "E2E_DOC_ID",
  ].filter(Boolean);

  if (missing.length > 0) {
    // A missing fixture var is a broken harness, not an absent requirement.
    // Emit every leg as a failure so the floor still sees them, then exit 1.
    const detail =
      `${missing.join(", ")} unset — run scripts/seed-runtime-acceptance-e2e.ts ` +
      "and export what it prints. This probe never skips (SPEC §8.A).";
    check(LEG_A, false, detail);
    check(LEG_B, false, detail);
    check(LEG_C, false, detail);
    check(LEG_D, false, detail);
  } else {
    // RA-499a — the no-regression leg for the ALLOW path. If the module edit
    // broke an importer, this is where it surfaces: a 500 from the route, or a
    // 403 for the project's own owner.
    const owner = await get(
      REGISTER_PATH(PROJECT_ID),
      SESSION,
      "§8.A EBATT-499 RA-499a owner",
    );
    const ownerResult = asRecord(owner.json?.result);
    check(
      LEG_A,
      owner.status === 200 &&
        owner.json?.success === true &&
        Array.isArray(ownerResult?.documents),
      `got ${owner.status}, success=${String(owner.json?.success)}, ` +
        `documents is array: ${Array.isArray(ownerResult?.documents)} — ${slice(owner.text)}`,
    );

    // RA-499b — the no-regression leg for the DENY path. A same-tenant
    // non-owner must not get 200 and must not receive the owner's documents.
    const nonOwner = await get(
      REGISTER_PATH(PROJECT_ID),
      NONOWNER,
      "§8.A EBATT-499 RA-499b non-owner",
    );
    const nonOwnerResult = asRecord(nonOwner.json?.result);
    check(
      LEG_B,
      nonOwner.status !== 200 && nonOwnerResult?.documents === undefined,
      `got ${nonOwner.status}, result.documents present: ` +
        `${nonOwnerResult?.documents !== undefined} — ${slice(nonOwner.text)}`,
    );

    // RA-499c — THE AC#2 LEG. Same session, same route, one id that exists and
    // is not theirs, one id that does not exist. Every caller-observable field
    // must match except the per-response requestId.
    const notFound = await get(
      REGISTER_PATH(NONEXISTENT_PROJECT_ID),
      NONOWNER,
      "§8.A EBATT-499 RA-499c nonexistent project",
    );
    const sameStatus = nonOwner.status === notFound.status;
    const errorsEqual = deepEqual(nonOwner.json?.error, notFound.json?.error);
    const errorPresent = asRecord(nonOwner.json?.error) !== undefined;

    const metaB = asRecord(nonOwner.json?.metadata);
    const metaC = asRecord(notFound.json?.metadata);
    const metaKeysEqual =
      metaB !== undefined &&
      metaC !== undefined &&
      deepEqual(Object.keys(metaB).sort(), Object.keys(metaC).sort());
    // Every metadata field except requestId must be identical. Checking the key
    // SETS as well means a field added to `metadata` in future cannot carry a
    // discriminator past this leg unnoticed.
    const metaStableFieldsEqual =
      metaKeysEqual &&
      Object.keys(metaB)
        .filter((k) => k !== VOLATILE_METADATA_KEY)
        .every((k) => deepEqual(metaB[k], metaC[k]));

    check(
      LEG_C,
      sameStatus && errorPresent && errorsEqual && metaStableFieldsEqual,
      `unowned=${nonOwner.status} nonexistent=${notFound.status}; ` +
        `error present: ${errorPresent}, error deep-equal: ${errorsEqual}, ` +
        `metadata key sets equal: ${metaKeysEqual}, ` +
        `metadata stable fields equal: ${metaStableFieldsEqual}; ` +
        `unowned body ${slice(nonOwner.text)} vs nonexistent body ${slice(notFound.text)}`,
    );

    // RA-499d — the ONLY leg that reaches the edited module: packages/download
    // imports verifyProjectContextOwnership (route.ts:15) and calls it at :79.
    // 200 and 404 are both acceptable: ownership is
    // checked before the R2 file lookup, so a missing object yields 404 while
    // still proving the check returned true. 403 means the owner was denied
    // (a real regression); 500 means the module threw.
    const download = await get(
      DOWNLOAD_PATH(DOC_ID, PROJECT_ID),
      SESSION,
      "§8.A EBATT-499 RA-499d owner download",
    );
    check(
      LEG_D,
      download.status !== 403 && download.status !== 500,
      `got ${download.status} (403 = owner denied, 500 = module threw) — ${slice(download.text)}`,
    );
    console.log(
      `[§8.A] RA-499d responded ${download.status} ` +
        "(200 = file streamed, 404 = ownership passed but the R2 object is absent — " +
        "both prove the ownership check ran and allowed the owner)",
    );
  }

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-499 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip: exit 0
  // here would report a gate that asserted nothing.
  console.error(
    `[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`,
  );
  process.exit(1);
});
