/**
 * EBATT-495 §8.A Runtime Acceptance — the chat-transcript export route, proven
 * on a REAL Workers preview rather than a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `POST /api/v1/ai/threads/{id}/export-pdf` ran
 * `SELECT email, name FROM users …`. No migration in `migrations/` defines a
 * `users.name` column — the effective shape is the 19-column rebuild in
 * `migrations/0038a_users-role-expert-rebuild.sql` — so D1 refused to parse the
 * statement, the throw unwound to the route's outer catch, and every caller got
 * HTTP 500. The defect survived for months because all three detectors were
 * blind: the unit tests mock D1 and returned a `name`, the client test asserts
 * the 500 as correct client degradation, and `seed-expert-reply-e2e.ts` ran an
 * `ALTER TABLE users ADD COLUMN` for `name` against the preview D1 before any
 * probe, so the runtime gate itself ran against a shape production does not
 * have (SPEC §2.4). Sprint 1 fixed both routes; Sprint 2 removed that seed
 * compensation and added this probe. A green run here is only meaningful
 * BECAUSE the compensation is gone.
 *
 * LEG NAMING IS LOAD-BEARING. Legs are printed `RA-<n>` and `check()` emits
 * `PASS  ` / `FAIL  ` with exactly TWO spaces, because
 * `scripts/ra-floor-guard.sh:50-52` counts legs with `grep -cE 'PASS  RA-'`.
 * Any other label or spacing makes the leg invisible to the floor, which is the
 * one guard that catches a probe being deleted or unregistered (ebatt#876).
 * RA-1 ≡ SPEC §8.A A1, RA-2 ≡ A2, RA-3 ≡ A3 — the ids differ from the spec's
 * text solely to fall under that floor.
 *
 * NEVER SELF-SKIPS. An absent `E2E_SESSION_COOKIE` means the CI wiring broke,
 * not that there is nothing to assert; it is reported as a FAILED RA-2/RA-3 and
 * exits 1, so the leg is still counted rather than silently vanishing from the
 * floor. SPEC §8.A states this explicitly, following
 * `scripts/verify-ebatt-479-feedback-api-runtime.ts`.
 *
 * FIXTURE. `FIXTURE.threadId` comes from `seed-ebatt-482-ai-feedback-e2e.ts`,
 * which seeds the project, the thread and its three message turns. Importing
 * `FIXTURE` shells out to nothing: that module guards `main()` behind a
 * `process.argv[1]` filename test. It deliberately seeds neither `users` nor
 * `user_sessions` — the owner identity `339e…001` (`first_name: 'E2E'`,
 * `last_name: 'Runtime'`) and the session behind `E2E_SESSION_COOKIE` belong to
 * `scripts/seed-runtime-acceptance-e2e.ts`, which MUST have run first.
 *
 * Read-only against D1: the route persists nothing, it returns the render input
 * (the PDF itself is rendered client-side, per the Workers PDF constraint).
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + session
 *        npx tsx scripts/seed-ebatt-482-ai-feedback-e2e.ts
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          npx tsx scripts/verify-ebatt-495-export-pdf-runtime.ts
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-ebatt-482-ai-feedback-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const EXPORT_URL = `${BASE_URL}/api/v1/ai/threads/${FIXTURE.threadId}/export-pdf`;

/**
 * The fixture owner's `first_name` + `last_name` from
 * `scripts/seed-runtime-acceptance-e2e.ts`, joined by `resolveUserDisplayName`.
 * RA-2 alone would also pass if the route answered 'User' for everyone; this is
 * what proves a name was actually derived from columns that exist.
 */
const EXPECTED_USER_NAME = "E2E Runtime";

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** First 300 chars of a body — enough to see a D1 error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

interface ExportBody {
  result?: { input?: { userName?: string } };
}

async function postExport(
  cookie: string | null,
  label: string,
): Promise<{ status: number; text: string }> {
  // The route consumes only `{ params }` — no request body, no zod parse
  // (route.ts:60-140). A bodyless POST reaches the users lookup.
  const res = await probeFetch(
    EXPORT_URL,
    {
      method: "POST",
      ...(cookie
        ? { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${cookie}` } }
        : {}),
    },
    { label },
  );
  return { status: res.status, text: res.text };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-495 runtime acceptance against ${BASE_URL}`);

  // RA-1 (≡ A1) — fixture-independent. Proves the Worker booted and the route
  // is reachable and auth-gated, so a later non-200 cannot be blamed on the
  // preview simply being down.
  const unauth = await postExport(null, "§8.A EBATT-495 RA-1 unauthenticated");
  check(
    "RA-1 export-pdf without a session cookie returns 401 (route reachable, auth-gated)",
    unauth.status === 401,
    `got ${unauth.status}: ${slice(unauth.text)}`,
  );

  if (!SESSION) {
    // A missing cookie is a broken harness, not an absent requirement. Emit the
    // remaining legs as failures so the floor still sees them and exit 1.
    const detail =
      "E2E_SESSION_COOKIE is unset — run scripts/seed-runtime-acceptance-e2e.ts " +
      "and export the token it prints. This probe never skips (SPEC §8.A).";
    check("RA-2 export-pdf with a valid session returns 200, not 500", false, detail);
    check(
      `RA-3 the 200 body's result.input.userName is '${EXPECTED_USER_NAME}'`,
      false,
      detail,
    );
  } else {
    // RA-2 (≡ A2) — THE GATE. Red before Sprint 1 (`SELECT email, name FROM
    // users` → `no such column: name` → outer catch → 500); green after. Only
    // honest now that Sprint 2 removed the seed's compensating ALTER.
    const authed = await postExport(SESSION, "§8.A EBATT-495 RA-2 authenticated");
    check(
      "RA-2 export-pdf with a valid session returns 200, not 500",
      authed.status === 200,
      `got ${authed.status}: ${slice(authed.text)}`,
    );

    // RA-3 (≡ A3) — derivation, not merely survival. The success envelope is
    // `{ success, result, metadata }` (src/lib/api/response.ts:32-56) and the
    // route returns `apiSuccess({ input })`, so the path is result.input.
    let userName: string | undefined;
    try {
      userName = (JSON.parse(authed.text) as ExportBody).result?.input?.userName;
    } catch {
      /* a non-JSON body fails the leg below with the raw text as the detail */
    }
    check(
      `RA-3 the 200 body's result.input.userName is '${EXPECTED_USER_NAME}'`,
      userName === EXPECTED_USER_NAME,
      `got ${JSON.stringify(userName)} from ${slice(authed.text)}`,
    );
  }

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-495 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip: exit 0
  // here would report a gate that asserted nothing.
  console.error(
    `[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`,
  );
  process.exit(1);
});
