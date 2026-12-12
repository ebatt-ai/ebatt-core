/**
 * EBATT-310 §8.A runtime acceptance — reliable, browser-free gate (Sprint 5).
 *
 * The measure tool is client-rendered (RoomLayout3DClient is a dynamic()
 * client component), so a browser-free probe cannot observe the toolbar. This
 * script's job (spec §4.5 honesty note) is the never-5xx floor for the studio
 * surface that ships the measure-tool bundle, plus the "the measure tool moved
 * nothing on the optimize contract" invariant. The "toggle wired, two clicks
 * measure, screenshot carries it" assertions are the Sprint-6 Playwright leg
 * (B1–B6) plus the jsdom toolbar tests (T17–T20) — the EBATT-294/296 split,
 * verbatim.
 *
 * EBATT-BUGFIX-600: case 3a now encodes the post-EBATT-386 optimize contract —
 * an anonymous POST is served behind a per-scope D1 quota (200 + Set-Cookie
 * ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2), not 401. Case 4 is
 * added as the blast-radius guard case 3a used to provide: a route EBATT-386
 * did NOT loosen must still reject anonymous callers (modelled on R9 of
 * scripts/verify-ebatt-386-anon-optimize-runtime.ts).
 *
 * Prereqs (local run):
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-measure-tool-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (live-edge substitute, verify-design-studio-runtime.ts
 * precedent): cookie-free page GETs + the anonymous optimize case + the control
 * route only — the seeded-session cases need the FIXTURE session, which exists
 * only in local D1 and must NEVER be seeded into production. NOTE: in that mode
 * case 3a is now a metered anonymous call against the live edge — it writes one
 * `anon_calc_quota` row per run.
 *
 * Exit 0 = all executed assertions pass; exit 1 = any failure.
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const STUDIO_PATH = "/design-studio";
/** RoomLayout3DClient's no-scene placeholder — present in the raw HTML the
 *  Workers runtime serves (donor-verified against production 2026-07-10). */
const STUDIO_MARKER = "Enter room and battery dimensions";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
/** Control route — was NOT loosened by EBATT-386 and must stay gated. */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** §8.A probe payload — metres, mirroring buildOptimizeBody (copied verbatim
 *  from verify-design-studio-runtime.ts GOOD_BODY per spec §4.5). */
const GOOD_BODY = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 0.6,
  batteryDepth: 0.8,
  batteryHeight: 2.0,
  batteryCount: 8,
  systemVoltage: 48,
} as const;

interface ProbeResponse {
  status: number;
  body: unknown;
  setCookie: string | null;
  limit: string | null;
  remaining: string | null;
}

async function post(
  payload: unknown,
  cookie?: string,
  path: string = OPTIMIZE_PATH,
): Promise<ProbeResponse> {
  // #557: bounded, non-retrying — this POST consumes anon quota (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(payload),
    },
    { label: `§8.A measure tool POST ${path}` },
  );
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return {
    status: res.status,
    body,
    setCookie: res.headers.get("set-cookie"),
    limit: res.headers.get("x-anon-quota-limit"),
    remaining: res.headers.get("x-anon-quota-remaining"),
  };
}

/** Extract `ebatt_anon_sid=<uuid>` from a Set-Cookie header, or null.
 *  Copied from verify-ebatt-386-anon-optimize-runtime.ts per the probe
 *  convention (no shared module, no src/ imports). */
function anonIdFrom(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const match = new RegExp(`${ANON_COOKIE_NAME}=([^;,\\s]+)`).exec(setCookie);
  return match && UUID_RE.test(match[1]) ? match[1] : null;
}

function successOf(body: unknown): unknown {
  return (body as { success?: unknown })?.success;
}

async function getPage(
  path: string,
  cookie?: string,
): Promise<{ status: number; contentType: string; body: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: cookie ? { cookie } : {} },
    { label: `§8.A measure tool page ${path}` },
  );
  const body = res.text;
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    body,
  };
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function skip(name: string): void {
  console.log(
    `SKIPPED (live-substitute mode, iwo-dbos-stack#43): ${name} — requires the FIXTURE session, which exists only in local D1`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-310 measure-tool runtime acceptance against ${BASE_URL}`);
  // Live mode is cookie-free: the FIXTURE session exists only in local D1, and
  // the studio page serves identical SSR HTML either way (client-side auth).
  const pageCookie = LIVE_CONTRACT_ONLY ? undefined : COOKIE;

  // Case 1 (§4.5.1): the studio surface serves — 200 text/html with the
  // no-scene placeholder marker, never the drawings-500/#304 class.
  const studio = await getPage(STUDIO_PATH, pageCookie);
  check(
    "1: GET /design-studio → 200 text/html with placeholder marker",
    studio.status === 200 &&
      studio.contentType.includes("text/html") &&
      studio.body.includes(STUDIO_MARKER),
    `got ${studio.status}, content-type=${studio.contentType}, markerPresent=${studio.body.includes(STUDIO_MARKER)}`,
  );

  // Case 2 (§4.5.2): the hydration deep-link the Sprint-6 browser spec drives.
  const deepLink = await getPage(
    `${STUDIO_PATH}?projectId=${FIXTURE.projectId}`,
    pageCookie,
  );
  check(
    "2: GET /design-studio?projectId={FIXTURE} → 200 text/html",
    deepLink.status === 200 && deepLink.contentType.includes("text/html"),
    `got ${deepLink.status}, content-type=${deepLink.contentType}`,
  );

  // Case 3 (§4.5.3): the optimize contract still answers with its contract
  // status on every leg — the plan's "the measure tool moved nothing here"
  // invariant, executed, not claimed. 3a follows the post-EBATT-386 contract:
  // anonymous callers are SERVED behind a per-scope D1 quota (they 401'd before
  // EBATT-386 Sprint 2). Still the drawings-500 guard — never a 500/503.
  const unauth = await post(GOOD_BODY);
  check(
    "3a: optimize anon (no cookie) → 200 + Set-Cookie ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2 (never a 500; EBATT-386 anon-metered)",
    unauth.status === 200 &&
      successOf(unauth.body) === true &&
      anonIdFrom(unauth.setCookie) !== null &&
      unauth.limit === "3" &&
      unauth.remaining === "2",
    `got ${unauth.status} set-cookie=${String(unauth.setCookie)} limit=${String(unauth.limit)} remaining=${String(unauth.remaining)} ${JSON.stringify(unauth.body)?.slice(0, 400)}`,
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("3b: seeded session → 200 with non-empty candidates");
    skip("3c: invalid body → 400 validation_error");
  } else {
    const happy = await post(GOOD_BODY, COOKIE);
    const happyBody = happy.body as {
      success?: boolean;
      result?: { candidates?: unknown[] };
    };
    check(
      "3b: seeded session → 200 with non-empty candidates",
      happy.status === 200 &&
        happyBody?.success === true &&
        Array.isArray(happyBody?.result?.candidates) &&
        happyBody.result.candidates.length > 0,
      `got ${happy.status} ${JSON.stringify(happy.body)?.slice(0, 400)}`,
    );

    const bad = await post({ ...GOOD_BODY, batteryCount: 0 }, COOKIE);
    const badError = (bad.body as { error?: { type?: string } })?.error;
    check(
      "3c: invalid body → 400 validation_error",
      bad.status === 400 && badError?.type === "validation_error",
      `got ${bad.status} ${JSON.stringify(bad.body)?.slice(0, 400)}`,
    );
  }

  // Case 4 (EBATT-BUGFIX-600 §8.A): the blast-radius guard. EBATT-386 loosened
  // spatial/optimize and racks/optimize and NOTHING else — h2-zones/calculate
  // uses the strict authenticateRequest and must still reject an anonymous
  // caller. Modelled on R9 of verify-ebatt-386-anon-optimize-runtime.ts.
  // Cookie-free, so it runs in BOTH modes (including the live edge).
  const control = await post({}, undefined, CONTROL_PATH);
  check(
    "4: control route POST /api/v1/h2-zones/calculate still 401 for an anonymous caller (no other route loosened)",
    control.status === 401,
    `got ${control.status} ${JSON.stringify(control.body)?.slice(0, 400)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed runtime acceptance assertions passed.");
}

void main();
