/**
 * EBATT-472 Sprint 3 — §8.A browser-free runtime acceptance for the admin
 * tab-registry extraction.
 *
 * WHAT THIS DISPROVES. Sprints 1-2 moved seven tab imports and ~52 lines of
 * Users JSX across three module boundaries (`src/app/admin-13/admin-tabs.tsx`,
 * `src/components/admin/UsersTab.tsx`). The realistic edge failure of a module
 * move is an import that vitest's aliased resolver tolerates and workerd cannot
 * resolve: green unit tests, HTTP 500 on the live Worker. That is exactly the
 * drawings-500 shape (#304), and no vitest suite can see it because vitest
 * mocks the Workers runtime.
 *
 *   RA-1  GET /admin-13 (admin session) → 200 and the served HTML carries the page title.
 *         A module the Worker cannot resolve 500s here; a mocked test cannot.
 *   RA-2  the SAME response body contains the client component's "loading"
 *         marker — proves AdminDashboardClient (which imports the moved
 *         registry) actually server-rendered, not merely that a shell 200'd.
 *   RA-3  cookie-free GET /api/v1/admin/users → 401 with
 *         error.type === "authentication_error" — proves the admin API the
 *         dashboard fronts still GATES rather than 500s or opens up.
 *
 * The tab bar itself is client-rendered and absent from the SSR HTML; asserting
 * on it is Sprint 4's non-blocking Playwright leg, deliberately NOT this gate.
 *
 * Browser-free. RA-1/RA-2 send the role-`admin` session leg 0140 seeds
 * (scripts/seed-admin-role-update-e2e.ts; EBATT-566 gated /admin-13
 * server-side at role `admin`, the lowest role it admits). RA-3 stays
 * cookie-free. RA-1 and RA-2 read ONE buffered response — the page is fetched
 * once.
 *
 * Leg names are `RA-<n>` and are printed by `check()` as `PASS  RA-<n>` with
 * TWO spaces, because `scripts/ra-floor-guard.sh` counts exactly that literal
 * against `.github/ra-floor.json`. A leg named anything else contributes zero
 * to the floor and is silently unprotected.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`, a REQUIRED context carrying no failure suppressors) in
 * this same commit. Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Local run:
 *   npm run preview
 *   BASE_URL=http://localhost:<port> npm run verify:runtime:admin-tabs
 */

import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-admin-role-update-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

// CI binds the preview on 8788 (e2e-runtime-acceptance.yml). A local
// `wrangler dev` may use 8787 — hence BASE_URL, never a hardcoded port.
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DASHBOARD_PATH = "/admin-13";
const ADMIN_USERS_PATH = "/api/v1/admin/users?page=1&pageSize=20";

/**
 * EBATT-566: /admin-13 is gated server-side at role "admin" (the threshold of
 * GET /api/v1/admin/users). Send the role-`admin` session leg 0140 seeds
 * (scripts/seed-admin-role-update-e2e.ts) — the LOWEST role the page admits,
 * so this leg also proves an admin is not locked out.
 */
const ADMIN_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.adminSessionId}`;

/** src/app/admin-13/page.tsx — `metadata.title`, untransformed (root layout sets no title.template). */
const EXPECTED_TITLE = "Admin Dashboard | eBatt.ai";
/** src/app/admin-13/AdminDashboardClient.tsx — the `authState === "loading"` initial branch. */
const LOADING_MARKER = "Loading...";

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(body: string): string {
  return body.slice(0, 300).replace(/\s+/g, " ");
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-472 admin tab-registry runtime gate against ${BASE_URL}`,
  );

  // ── RA-1 + RA-2 — ONE fetch, two assertions against the one buffered body ──
  // redirect: "manual" — a login redirect surfaces as a non-200 RA-1 failure
  // naming the status, instead of being followed to /auth/login.
  const page = await probeFetch(
    `${BASE_URL}${DASHBOARD_PATH}`,
    { redirect: "manual", headers: { cookie: ADMIN_COOKIE } },
    { label: "EBATT-472 GET /admin-13" },
  );

  check(
    "RA-1: GET /admin-13 returns 200 with the admin dashboard title",
    page.status === 200 && page.text.includes(EXPECTED_TITLE),
    `got ${page.status}, title present=${page.text.includes(EXPECTED_TITLE)} — ${slice(page.text)}`,
  );

  check(
    "RA-2: the same /admin-13 HTML server-renders AdminDashboardClient",
    page.text.includes(LOADING_MARKER),
    `marker ${JSON.stringify(LOADING_MARKER)} absent from ${page.bytes} bytes — ${slice(page.text)}`,
  );

  // ── RA-3 — the admin API the dashboard fronts still gates, cookie-free ──
  const api = await probeFetch(
    `${BASE_URL}${ADMIN_USERS_PATH}`,
    {},
    { label: "EBATT-472 GET /api/v1/admin/users (no cookie)" },
  );

  // A 500 HTML error page — the exact failure this leg exists to catch — is not
  // valid JSON, so the parse must fail the LEG, never throw out of main().
  let apiErrorType: unknown = null;
  let parseError: string | null = null;
  try {
    const body = JSON.parse(api.text) as { error?: { type?: unknown } };
    apiErrorType = body?.error?.type ?? null;
  } catch (err) {
    parseError = String(err);
  }

  check(
    "RA-3: cookie-free GET /api/v1/admin/users returns 401 authentication_error",
    api.status === 401 && apiErrorType === "authentication_error",
    parseError !== null
      ? `got ${api.status}, body is not JSON (${parseError}) — ${slice(api.text)}`
      : `got ${api.status}, error.type=${JSON.stringify(apiErrorType)} — ${slice(api.text)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }

  console.log(
    "\n[§8.A] all EBATT-472 admin tab-registry runtime assertions passed.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`,
  );
  process.exit(1);
});
