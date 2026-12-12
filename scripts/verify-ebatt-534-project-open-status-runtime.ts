/**
 * EBATT-534 §8.A Runtime Acceptance — `/projects/[id]` sends a real HTTP status
 * for its gated answers, proven on a REAL Workers preview, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. Until EBATT-534 Sprint 2 the root layout wrapped every
 * page in a `<Suspense>` boundary (FeedbackWidget, EBATT-202). The root shell
 * therefore streamed with HTTP 200 before any page code ran, and a page-level
 * `notFound()` or `redirect()` could only be delivered as a 200 carrying the
 * not-found UI or a `<meta http-equiv="refresh">` (#1138). vitest cannot see
 * this: it never streams a response. Only a GET against the built Worker shows
 * the status line the browser receives.
 *
 * LEGS: RA-534a unknown id -> 404; RA-534b another user's project -> 404 with no
 * owner content; RA-534d signed out -> 3xx to /auth/login?returnTo=; RA-534c and
 * RA-534e are controls (owner 200 with the project name; the Library 200).
 *
 * LEG NAMING IS LOAD-BEARING. `check()` prints `PASS  ` / `FAIL  ` with exactly
 * TWO spaces, because `scripts/ra-floor-guard.sh` counts legs with
 * `grep -cE 'PASS  RA-'`. Missing fixture env FAILs every leg; it never skips.
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const PROJECT_ID = process.env.E2E_PROJECT_ID ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";

/** seed-runtime-acceptance-e2e.ts:387 — the name verify-ebatt-498 asserts too. */
const EXPECTED_PROJECT_NAME = "E2E Runtime Acceptance";
/** UUID-shaped, never written by any seed. */
const UNKNOWN_PROJECT_ID = "534e0000-0000-4000-8000-0000000000ff";

const LEGS = {
  a: "RA-534a an unknown project id answers HTTP 404",
  b: "RA-534b another user's project answers HTTP 404 and discloses nothing",
  c: "RA-534c the owner's project answers 200 with its name (control)",
  d: "RA-534d a signed-out open answers a 3xx to /auth/login with returnTo",
  e: "RA-534e the Library (/projects) still answers 200 for the owner",
} as const;

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

interface Got {
  status: number;
  location: string | null;
  text: string;
}

/** `redirect: "manual"` so a 3xx stays visible instead of being followed. */
async function get(path: string, cookie: string | null, label: string): Promise<Got> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      redirect: "manual",
      headers: cookie ? { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${cookie}` } : undefined,
    },
    { label: `§8.A EBATT-534 ${label}`, retries: 0 },
  );
  return { status: res.status, location: res.headers.get("location"), text: res.text };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-534 project-open status codes against ${BASE_URL}`);

  const missing = [
    SESSION ? "" : "E2E_SESSION_COOKIE",
    PROJECT_ID ? "" : "E2E_PROJECT_ID",
    NONOWNER ? "" : "E2E_NONOWNER_SESSION",
  ].filter(Boolean);

  if (missing.length > 0) {
    const detail =
      `${missing.join(", ")} unset — run scripts/seed-runtime-acceptance-e2e.ts ` +
      "and export what it prints. This probe never skips.";
    for (const name of Object.values(LEGS)) check(name, false, detail);
  } else {
    const projectPath = `/projects/${encodeURIComponent(PROJECT_ID)}`;

    const unknown = await get(`/projects/${UNKNOWN_PROJECT_ID}`, SESSION, "RA-534a");
    check(LEGS.a, unknown.status === 404, `got ${unknown.status} — ${slice(unknown.text)}`);

    const foreign = await get(projectPath, NONOWNER, "RA-534b");
    const disclosed = foreign.text.includes(EXPECTED_PROJECT_NAME);
    check(
      LEGS.b,
      foreign.status === 404 && !disclosed,
      `got ${foreign.status}, discloses owner's project name: ${disclosed}`,
    );

    const owner = await get(projectPath, SESSION, "RA-534c");
    check(
      LEGS.c,
      owner.status === 200 && owner.text.includes(EXPECTED_PROJECT_NAME),
      `got ${owner.status} — ${slice(owner.text)}`,
    );

    const anon = await get(projectPath, null, "RA-534d");
    const target = anon.location ? new URL(anon.location, BASE_URL) : null;
    check(
      LEGS.d,
      anon.status >= 300 &&
        anon.status < 400 &&
        target?.pathname === "/auth/login" &&
        target.searchParams.get("returnTo") === `/projects/${PROJECT_ID}`,
      `got ${anon.status} location=${anon.location ?? "(none)"} — ${slice(anon.text)}`,
    );

    const library = await get("/projects", SESSION, "RA-534e");
    check(LEGS.e, library.status === 200, `got ${library.status} — ${slice(library.text)}`);
  }

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-534 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip.
  console.error(`[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
