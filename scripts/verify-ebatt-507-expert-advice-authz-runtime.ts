/**
 * EBATT-507 §8.A Runtime Acceptance — `readExpertAdvice` now resolves the
 * supplied `docRegisterId` to `doc_register.project_id` and gates on
 * `verifyProjectContextOwnership` before returning any expert reply. Proven on
 * a REAL Workers preview, not a vitest mock.
 *
 * WHAT THESE LEGS PROVE.
 *
 *   RA-507a — `POST /api/v1/ai/chat` still loads its tool registry, which
 *   contains the edited `src/lib/ai/tools/expert-advice-tools.ts`
 *   (`chat/route.ts:29` imports `createAllTools` at module scope). A
 *   module-graph break would 500 every chat request before the handler runs —
 *   the drawings-500 (#304) class every vitest mock passes. Honest bound:
 *   `ownership.ts` was ALREADY in this graph before EBATT-507, through
 *   `doc-register-tools.ts` and `project-context-tools.ts` (plan correction C1),
 *   so this leg proves the edited module still loads, not that a new module
 *   entered the graph.
 *
 *   RA-507b / RA-507c — the predicate the tool now delegates to,
 *   `verifyProjectContextOwnership`, still ADMITS the owner and DENIES a
 *   same-tenant non-owner on the real Worker. They reach it through
 *   `GET /api/v1/packages/download` (single-doc branch), which imports it at
 *   `route.ts:15` and calls it BEFORE the R2 file lookup. It is not the only
 *   keyless route that calls the helper, but it is read-only and the seeded
 *   fixture already reaches it (RA-499d uses the same path). RA-507b passes on
 *   200 or 404 only: a 400
 *   means `singleDocSchema` rejected the fixture ids and the helper never ran,
 *   so admitting it would make the leg vacuous.
 *
 * WHAT THESE LEGS DO NOT PROVE, stated so nobody reports it as covered. None of
 * them executes `readExpertAdvice`. Reaching it requires (i) an
 * `ANTHROPIC_API_KEY` bound to the preview — `e2e-runtime-acceptance.yml` binds
 * none by design, so the chat route answers 503 before tool assembly — and
 * (ii) a seeded EXPERT_ADVICE fixture, which
 * `scripts/seed-runtime-acceptance-e2e.ts` does not create. Even with both,
 * tool invocation is a model decision and therefore non-deterministic. The
 * tool's own allow/deny behaviour is held by the six unit cases in
 * `src/__tests__/expert/ai-deference-integration.test.ts`.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print as `RA-507a`…`RA-507c` and `check()`
 * emits `PASS  ` / `FAIL  ` with exactly TWO spaces, because
 * `scripts/ra-floor-guard.sh` counts legs with `grep -cE 'PASS  RA-'`. Adding
 * legs only raises the floor, so no `.github/ra-floor.json` edit accompanies
 * this probe.
 *
 * NEVER SELF-SKIPS. An absent fixture var means the CI wiring broke, not that
 * there is nothing to assert. Every leg is emitted as a FAILURE and the process
 * exits 1, so the legs are still counted (#785).
 *
 * FIXTURE. `E2E_SESSION_COOKIE`, `E2E_PROJECT_ID`, `E2E_DOC_ID` and
 * `E2E_NONOWNER_SESSION` come from `scripts/seed-runtime-acceptance-e2e.ts` and
 * hold RAW values — this probe builds the `ebatt_session=<value>` header itself.
 * `E2E_NONOWNER_SESSION` is a SAME-TENANT non-owner, which is what makes RA-507c
 * an authorization test rather than a tenant test.
 *
 * Read-only: one POST that never reaches a model call and two GETs. Nothing is
 * persisted.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + project + doc
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_PROJECT_ID=<uuid> E2E_NONOWNER_SESSION=<token> E2E_DOC_ID=<uuid> \
 *          npx tsx scripts/verify-ebatt-507-expert-advice-authz-runtime.ts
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

const CHAT_PATH = "/api/v1/ai/chat";

/** Deliberately missing `messages`: the chat route answers without a model call. */
const CHAT_BODY = { ebatt507: "module-graph liveness probe, no model call" };

/** The status `packages/download` returns when ownership denies (`route.ts:82-85`). */
const OWNERSHIP_DENIED_STATUS = 403;

const DOWNLOAD_PATH = (docId: string, projectId: string): string =>
  `/api/v1/packages/download?docId=${encodeURIComponent(docId)}&projectId=${encodeURIComponent(projectId)}`;

const LEG_A = "RA-507a chat route loads the edited expert-advice-tools module";
const LEG_B = "RA-507b packages/download single-doc path authorises the owner via verifyProjectContextOwnership";
const LEG_C = "RA-507c packages/download denies a same-tenant non-owner";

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
  /** Parsed body, or `undefined` when the response was not JSON (e.g. a file stream). */
  json: Record<string, unknown> | undefined;
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    // Not JSON — a file body or a Worker crash page. The caller's assertion
    // fails with the body slice in its detail.
    return undefined;
  }
}

async function get(path: string, cookie: string, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${cookie}` } },
    { label, retries: 0 },
  );
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

/** RA-507a — same shape as RA-506e (verify-ebatt-506-transmittal-authz-runtime.ts). */
async function checkChatLiveness(): Promise<void> {
  const chat = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CHAT_BODY),
    },
    { label: "§8.A EBATT-507 RA-507a chat route module-graph liveness POST", retries: 0 },
  );
  // The 503 `AI service not configured` is returned from INSIDE the POST
  // handler (no ANTHROPIC_API_KEY in CI), so reaching it proves the module
  // graph — createAllTools → createExpertAdviceTools — imported.
  const chatUnconfigured = chat.status === 503 && chat.text.includes("AI service not configured");
  check(
    LEG_A,
    chat.status > 0 && (chat.status < 500 || chatUnconfigured),
    `got ${chat.status} ${slice(chat.text)}. A 5xx other than the no-key 503 means ` +
      "the chat route's tool registry failed to import (expert-advice-tools.ts is in it)",
  );
}

/** RA-507b — the owner is admitted: 200 (file streamed) or 404 (no R2 object). */
async function checkOwnerAdmitted(): Promise<void> {
  const owner = await get(
    DOWNLOAD_PATH(DOC_ID, PROJECT_ID),
    SESSION,
    "§8.A EBATT-507 RA-507b owner download",
  );
  check(
    LEG_B,
    owner.status === 200 || owner.status === 404,
    `got ${owner.status} (400 = singleDocSchema rejected the fixture ids so the helper ` +
      `never ran, 403 = owner denied, 500 = module threw) — ${slice(owner.text)}`,
  );
  console.log(
    `[§8.A] RA-507b responded ${owner.status} ` +
      "(200 = file streamed, 404 = ownership passed but the R2 object is absent)",
  );
}

/** RA-507c — a same-tenant non-owner is refused by the ownership check, not by a crash. */
async function checkNonOwnerDenied(): Promise<void> {
  const nonOwner = await get(
    DOWNLOAD_PATH(DOC_ID, PROJECT_ID),
    NONOWNER,
    "§8.A EBATT-507 RA-507c non-owner download",
  );
  check(
    LEG_C,
    nonOwner.status === OWNERSHIP_DENIED_STATUS && nonOwner.json?.success === false,
    `got ${nonOwner.status}, success=${String(nonOwner.json?.success)} ` +
      `(expected ${OWNERSHIP_DENIED_STATUS} with a JSON error envelope, no file body) — ${slice(nonOwner.text)}`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-507 runtime acceptance against ${BASE_URL}`);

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
  } else {
    await checkChatLiveness();
    await checkOwnerAdmitted();
    await checkNonOwnerDenied();
  }

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-507 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip: exit 0
  // here would report a gate that asserted nothing.
  console.error(`[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
