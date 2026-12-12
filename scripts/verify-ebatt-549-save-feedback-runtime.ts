/**
 * EBATT-549 §8.A Runtime Acceptance — honest save feedback, on a REAL Workers preview with
 * local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. The unit suites (`shortlist-attach.test.tsx`, `studio-save-chip.test.tsx`,
 * `safety-ventilation-panel.test.tsx`) mock the project provider or its `fetch`, so they prove the
 * chips follow `onSettled`, not that the edge answers in the envelope the provider maps to it.
 * A route that 500s, or accepts a body the provider thinks it rejected, would pass every mock and
 * put a false "Saved ✓" back on screen. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1240-…` runs this in CI). The server half of the
 * contract the provider maps to `onSettled(true/false)`:
 *   RA-549a  the owner creates project A (201 with an id).
 *   RA-549b  PATCH { shortlistBatteryIds } → 200, `success: true`, the id echoed (→ onSettled(true)).
 *   RA-549c  PATCH with an unknown key → 400 `success: false` (→ onSettled(false)); a follow-up
 *            GET shows A unchanged. `ProjectContextPatchSchema` is `.strict()`.
 *   RA-549d  PATCH an unknown project id → 404/403 `success: false`, never 5xx.
 *
 * SAVEFB_BROWSER=1 (Tester-run; the CI job has no Chromium). Runs the default legs first, then
 * seeds A and drives the pages signed in with Playwright — RA-549B1–B6, see
 * `scripts/lib/ebatt-549-save-feedback-browser-legs.ts`. PW_CHANNEL=chrome uses the system Chrome
 * where Playwright's Chromium is absent.
 *
 * NOT PROVEN HERE: production behaviour on ebatt.ai with the owner's session (operator step), and
 * the J4/J5 re-entry counts (programme re-run).
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-549<x>` / `FAIL  RA-549<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises the
 * floor, so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness, not an absent
 * requirement: every leg is printed as FAIL and the probe exits 1. A leg whose prerequisite
 * failed prints FAIL naming that prerequisite.
 *
 * ISOLATION. The probe creates its OWN project and never reads or writes the shared
 * `E2E_PROJECT_ID`. Nothing is deleted after: CI starts from a fresh D1.
 *
 * FIXTURE. The session comes from `scripts/seed-runtime-acceptance-e2e.ts` (leg 0300) as a RAW
 * token; this probe builds `ebatt_session=<value>` itself. No request sends an `Origin` header.
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`. A full browser run makes about 15
 * writes, inside the 30/min/user PATCH limit; forced 500s are fulfilled by Playwright and never
 * reach the Worker.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-549-save-feedback-runtime
 *        SAVEFB_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-549-save-feedback-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { BROWSER_LEGS, browserLegs, type ProbeCall } from "./lib/ebatt-549-save-feedback-browser-legs";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.SAVEFB_BROWSER === "1";

/** Any string id: `shortlistBatteryIds` is `z.array(z.string())` with no catalogue FK. */
const SHORTLIST_ID = "549001";
/** A key `ProjectContextPatchSchema` (strict) does not know. */
const UNKNOWN_KEY = "ra549NotAField";
const HTTP_CREATED = 201;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_SERVER_ERROR = 500;
const NOT_FOUND_OR_FORBIDDEN = [403, 404];

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const DEFAULT_LEGS: Array<[string, string]> = [
  ["RA-549a", "owner creates project A (201 with an id)"],
  ["RA-549b", "PATCH shortlistBatteryIds → 200, success true, id echoed (the onSettled(true) envelope)"],
  ["RA-549c", "PATCH with an unknown key → 400 success false (onSettled(false)); GET shows A unchanged"],
  ["RA-549d", "PATCH an unknown project id → 404/403 success false, never 5xx"],
];
const LEGS = BROWSER ? [...DEFAULT_LEGS, ...BROWSER_LEGS] : DEFAULT_LEGS;

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

const call: ProbeCall = async (leg, method, path, body) => {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`,
  };
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-549 ${leg}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status/shape it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
};

/** Runs one leg; a thrown timeout becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const projPath = (id: string): string => `/api/v1/projects/${id}`;
const prerequisite = (id: string): [boolean, string] => [false, `prerequisite ${id} failed`];

/** RA-549a–d. Returns project A (empty id when RA-549a failed) for the browser legs. */
async function defaultLegs(): Promise<{ id: string; name: string }> {
  const name = `RA-549 A ${new Date().toISOString()}`;
  let a = "";
  await leg("RA-549a", async () => {
    const res = await call("RA-549a", "POST", "/api/v1/projects", { name });
    const p = res.json?.result?.project;
    a = res.status === HTTP_CREATED && typeof p?.id === "string" ? p.id : "";
    return [a !== "", `create got ${res.status} — ${res.text}`];
  });

  let stored = false;
  await leg("RA-549b", async () => {
    if (!a) return prerequisite("RA-549a");
    const res = await call("RA-549b", "PATCH", projPath(a), { shortlistBatteryIds: [SHORTLIST_ID] });
    const ids: unknown = res.json?.result?.project?.shortlistBatteryIds;
    stored = res.status === HTTP_OK && res.json?.success === true
      && Array.isArray(ids) && ids.includes(SHORTLIST_ID);
    return [stored, `got ${res.status}, success ${JSON.stringify(res.json?.success)}, shortlist ${JSON.stringify(ids)} — ${res.text}`];
  });

  await leg("RA-549c", async () => {
    if (!stored) return prerequisite("RA-549b");
    const res = await call("RA-549c", "PATCH", projPath(a), { [UNKNOWN_KEY]: 1 });
    if (res.status !== HTTP_BAD_REQUEST || res.json?.success !== false) {
      return [false, `unknown-key PATCH got ${res.status}, success ${JSON.stringify(res.json?.success)} — ${res.text}`];
    }
    const reread = await call("RA-549c", "GET", projPath(a));
    const p = reread.status === HTTP_OK ? (reread.json?.result?.project as Json | undefined) : undefined;
    const ids: unknown = p?.shortlistBatteryIds;
    const unchanged = Array.isArray(ids) && ids.length === 1 && ids[0] === SHORTLIST_ID && !(UNKNOWN_KEY in (p ?? {}));
    return [unchanged, `GET got ${reread.status}, shortlist ${JSON.stringify(ids)}, keys ${JSON.stringify(Object.keys(p ?? {}))}`];
  });

  await leg("RA-549d", async () => {
    const res = await call("RA-549d", "PATCH", projPath(crypto.randomUUID()), { shortlistBatteryIds: [] });
    const ok = NOT_FOUND_OR_FORBIDDEN.includes(res.status) && res.json?.success === false
      && res.status < HTTP_SERVER_ERROR;
    return [ok, `got ${res.status}, success ${JSON.stringify(res.json?.success)} — ${res.text}`];
  });

  return { id: a, name };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-549 honest save feedback against ${BASE_URL}${BROWSER ? " (SAVEFB_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    const a = await defaultLegs();
    if (BROWSER) {
      await browserLegs({
        baseUrl: BASE_URL, cookieName: SESSION_CONFIG.COOKIE_NAME, session: SESSION,
        projectId: a.id, projectName: a.name, call, leg, check,
      });
    }
  }
  const total = passed + failures.length;
  console.log(`RA-549: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-549 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
