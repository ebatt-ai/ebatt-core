/**
 * EBATT-355 Sprint 4 §8.A runtime acceptance — browser-free gate probe for the
 * expert reply DETAIL page (`/expert-queue/{id}`), modelled on
 * `verify-expert-queue-runtime.ts` (GitHub #333: browser-free probes are the
 * reliable §8.A vehicle; a full Playwright run inside an agent dispatch is not).
 *
 * WHAT IT PROVES. `src/app/expert-queue/[id]/page.tsx` gated on
 * `role !== "expert"` while the other three gates on this surface implement the
 * EBATT-287 allowlist (expert OR super_admin, admin denied). A `super_admin`
 * could therefore see the nav entry, load `/expert-queue` and claim a request,
 * then be silently bounced to `/` on opening it. Unit mocks cannot prove the
 * live edge behaves — this drives a REAL Workers runtime.
 *
 * WHAT IT DOES NOT PROVE. This is a GATE probe only. It asserts who is admitted
 * to the page and where the denied are sent; it does not exercise reply
 * submission, PDF render or R2 (covered by `verify-expert-reply-runtime.ts`).
 *
 * Requests are same-origin with NO Origin header — the realistic server path,
 * which also sidesteps the wrangler-route Host/Origin 403 artifact
 * (No-Smoke/iwo-dbos-stack#46). This page resolves the cookie via getSession()
 * directly and never calls authenticateRequest, so the CORS branch is not on
 * its path either way.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-expert-queue-e2e.ts     # provides BOTH fixtures below
 *   npm run preview:local -- --port 8788         # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-expert-reply-page-gate.ts
 *
 * Exit 0 = all three legs match; exit 1 = the failing legs are named.
 */
import { FIXTURE } from "./seed-expert-queue-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

/** The detail page does not validate `id` server-side before the gate runs
 *  (`page.tsx:31` passes it straight to the client component), so the seeded
 *  pending request is a valid target for a pure gate probe. */
const PATH = `/expert-queue/${FIXTURE.pendingRequestId}`;
const LOGIN_TARGET = "/auth/login?returnTo=%2Fexpert-queue";

interface ProbeResult {
  status: number;
  /** Where the response says to go next, in whichever form it used, or null. */
  redirectTo: string | null;
}

/**
 * MEASURED, not assumed (EBATT-355 Sprint 4, on an opennextjs-cloudflare
 * preview): a server-component `redirect()` on this runtime does NOT emit a 3xx
 * + Location. It emits **HTTP 200** carrying
 *
 *   <meta id="__next-page-redirect" http-equiv="refresh" content="1;url=/...">
 *
 * The sibling `/expert-queue` page — whose gate is already shipped and correct —
 * behaves identically, which is what confirms this is the runtime's redirect
 * representation rather than a fault in the page under test. An earlier draft of
 * this probe asserted 3xx + Location and reported two false FAILs against a gate
 * that was working.
 *
 * Both forms are accepted so the probe stays honest if the representation
 * changes (Next upgrade, a real edge deploy, a future adapter).
 */
const REDIRECT_META = /<meta[^>]*id="__next-page-redirect"[^>]*content="[^"]*?url=([^"]*)"/i;

/** `redirect: "manual"` so that IF a genuine 3xx ever appears it stays visible
 *  rather than being silently followed. */
async function probe(cookie?: string): Promise<ProbeResult> {
  // #557: bounded. `redirect: "manual"` passes through probeFetch untouched —
  // it spreads the caller's init and overrides only `signal`. Read-only GET,
  // but retries stays at the SPEC §4.3 default of 0 so a stall stays visible.
  const res = await probeFetch(
    `${BASE_URL}${PATH}`,
    {
      redirect: "manual",
      headers: cookie ? { cookie: `ebatt_session=${cookie}` } : undefined,
    },
    { label: "§8.A expert-reply page gate" },
  );

  if (res.status >= 300 && res.status < 400) {
    return { status: res.status, redirectTo: res.headers.get("location") };
  }
  const meta = REDIRECT_META.exec(res.text);
  return {
    status: res.status,
    redirectTo: meta ? meta[1].replace(/&amp;/g, "&") : null,
  };
}

/** Compares by resolved pathname+search so a relative or absolute target both
 *  match, and a literal status (307 vs 303) is never depended on. */
function isRedirectTo(r: ProbeResult, target: string): boolean {
  if (!r.redirectTo) return false;
  const url = new URL(r.redirectTo, BASE_URL);
  return url.pathname + url.search === target;
}

/** Admitted = the page was served with no redirect of either form. */
function isAdmitted(r: ProbeResult): boolean {
  return r.status === 200 && r.redirectTo === null;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

const describe = (r: ProbeResult): string =>
  `status=${r.status} redirectTo=${JSON.stringify(r.redirectTo)}`;

async function main(): Promise<void> {
  console.log(
    `[§8.A] expert reply detail-page gate (RA-4) against ${BASE_URL}${PATH}`,
  );

  // Leg 1 — no session at all: the auth chain runs on the edge (NOT a 500) and
  // sends the caller to login.
  const anon = await probe();
  check(
    `no-session → redirected to ${LOGIN_TARGET}`,
    isRedirectTo(anon, LOGIN_TARGET),
    describe(anon),
  );

  // Leg 2 — plain `user`: the allowlist still holds. This is the leg that would
  // catch a "fix" that turned the allowlist into a hierarchy minimum.
  const plain = await probe(FIXTURE.userSessionId);
  check("plain-user → redirected to /", isRedirectTo(plain, "/"), describe(plain));
  check("plain-user → not 500", plain.status !== 500, describe(plain));

  // Leg 3 — `super_admin`: THE load-bearing assertion. Before EBATT-355 Sprint 4
  // this was a redirect to "/" (the gate read `role !== "expert"`).
  const owner = await probe(FIXTURE.ownerSessionId);
  check(
    "super_admin → admitted (200, no redirect)",
    isAdmitted(owner),
    describe(owner),
  );

  if (failures.length > 0) {
    const bounced = isRedirectTo(owner, "/") ? " super_admin STILL BOUNCED to /;" : "";
    console.error(
      `\n[§8.A] VERDICT: REPLY-PAGE GATE FAILED —${bounced} legs: ${failures.join(", ")}`,
    );
    process.exit(1);
  }
  console.log(
    "\n[§8.A] VERDICT: REPLY-PAGE GATE PARITY OK — on a real Workers runtime, " +
      "super_admin was admitted (200, no redirect), a plain user was redirected " +
      "to /, and an anonymous caller was redirected to login. Scope: the page's " +
      "role gate only — reply submission, PDF render and R2 are NOT exercised " +
      "here (see verify-expert-reply-runtime.ts).",
  );
}

void main();
