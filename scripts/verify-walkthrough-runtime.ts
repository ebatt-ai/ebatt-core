/**
 * EBATT-311 §8.A runtime acceptance — reliable, browser-free gate (Sprint 5).
 *
 * The walk-through toggle/HUD/WASD mode is client-rendered and only mounts in
 * a generated scene, so a browser-free probe cannot observe it. This script's
 * job is the never-5xx floor for the studio surface that ships the
 * walk-through bundle, plus the "the walk-through moved nothing on the optimize
 * contract" invariant. The "toggle wired, WASD moves, Esc exits and restores
 * the view" assertions are the Sprint-6 Playwright leg (W1–W6) plus the shipped
 * jsdom suites (toolbar T21–T25, hook T1–T5) — the EBATT-294/296 split,
 * verbatim.
 *
 * EBATT-BUGFIX-600: case 2a now encodes the post-EBATT-386 optimize contract —
 * an anonymous POST is served behind a per-scope D1 quota (200 + Set-Cookie
 * ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2), not 401. Case 3 is
 * added as the blast-radius guard case 2a used to provide: a route EBATT-386
 * did NOT loosen must still reject anonymous callers (modelled on R9 of
 * scripts/verify-ebatt-386-anon-optimize-runtime.ts).
 *
 * Prereqs (local run):
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-walkthrough-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (live-edge substitute, verify-design-studio-runtime.ts
 * precedent): cookie-free page GET + the anonymous optimize case + the control
 * route only — the seeded-session cases need the FIXTURE session, which exists
 * only in local D1 and must NEVER be seeded into production. NOTE: in that mode
 * case 2a is now a metered anonymous call against the live edge — it writes one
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
/** RoomLayout3DClient's unconditional page header — SSR-rendered in the same
 *  top-level return as the placeholder below. */
const STUDIO_HEADER_MARKER = "3D Battery Room";
/** RoomLayout3DClient's no-scene placeholder — present in the raw HTML the
 *  Workers runtime serves (donor-verified against production 2026-07-10 by
 *  the EBATT-310 measure-tool probe, CI-passing). */
const STUDIO_PLACEHOLDER_MARKER = "Enter room and battery dimensions";
/** Next App Router error pages carry <html id="__next_error__">; its absence
 *  proves the walk-through client module graph compiled and shipped (§8.A-A). */
const NEXT_ERROR_MARKER = "__next_error__";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
/** Control route — was NOT loosened by EBATT-386 and must stay gated. */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** §8.A probe payload — metres, mirroring buildOptimizeBody (copied verbatim
 *  from verify-design-studio-runtime.ts GOOD_BODY per spec §8.A-B). */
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
    { label: `§8.A walkthrough POST ${path}` },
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
    { label: `§8.A walkthrough page ${path}` },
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
  console.log(`[§8.A] EBATT-311 walk-through runtime acceptance against ${BASE_URL}`);
  // Live mode is cookie-free: the FIXTURE session exists only in local D1, and
  // the studio page serves identical SSR HTML either way (client-side auth).
  const pageCookie = LIVE_CONTRACT_ONLY ? undefined : COOKIE;

  // Case 1 (§8.A-A): the studio surface serves with the walk-through client
  // code in the bundle — 200 text/html carrying BOTH studio-shell markers and
  // never the Next error page (the drawings-500/#304 class).
  const studio = await getPage(STUDIO_PATH, pageCookie);
  const headerPresent = studio.body.includes(STUDIO_HEADER_MARKER);
  const placeholderPresent = studio.body.includes(STUDIO_PLACEHOLDER_MARKER);
  const errorPagePresent = studio.body.includes(NEXT_ERROR_MARKER);
  check(
    "1: GET /design-studio → 200 text/html, both shell markers, no __next_error__",
    studio.status === 200 &&
      studio.contentType.includes("text/html") &&
      headerPresent &&
      placeholderPresent &&
      !errorPagePresent,
    `got ${studio.status}, content-type=${studio.contentType}, headerPresent=${headerPresent}, placeholderPresent=${placeholderPresent}, errorPagePresent=${errorPagePresent}`,
  );

  // Case 2 (§8.A-B): the optimize contract — a client-only feature must not
  // move it. Tri-gate cloned from verify-design-studio-runtime. 2a follows the
  // post-EBATT-386 contract: anonymous callers are SERVED behind a per-scope D1
  // quota (they 401'd before EBATT-386 Sprint 2). Still the drawings-500 guard
  // — the contract status, never a 500/503.
  const unauth = await post(GOOD_BODY);
  check(
    "2a: optimize anon (no cookie) → 200 + Set-Cookie ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2 (never a 500; EBATT-386 anon-metered)",
    unauth.status === 200 &&
      successOf(unauth.body) === true &&
      anonIdFrom(unauth.setCookie) !== null &&
      unauth.limit === "3" &&
      unauth.remaining === "2",
    `got ${unauth.status} set-cookie=${String(unauth.setCookie)} limit=${String(unauth.limit)} remaining=${String(unauth.remaining)} ${JSON.stringify(unauth.body)?.slice(0, 400)}`,
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("2b: seeded session → 200 with non-empty candidates");
    skip("2c: invalid body → 400 validation_error");
  } else {
    const happy = await post(GOOD_BODY, COOKIE);
    const happyBody = happy.body as {
      success?: boolean;
      result?: { candidates?: unknown[] };
    };
    check(
      "2b: seeded session → 200 with non-empty candidates",
      happy.status === 200 &&
        happyBody?.success === true &&
        Array.isArray(happyBody?.result?.candidates) &&
        happyBody.result.candidates.length > 0,
      `got ${happy.status} ${JSON.stringify(happy.body)?.slice(0, 400)}`,
    );

    const bad = await post({ ...GOOD_BODY, batteryCount: 0 }, COOKIE);
    const badError = (bad.body as { error?: { type?: string } })?.error;
    check(
      "2c: invalid body → 400 validation_error",
      bad.status === 400 && badError?.type === "validation_error",
      `got ${bad.status} ${JSON.stringify(bad.body)?.slice(0, 400)}`,
    );
  }

  // Case 3 (EBATT-BUGFIX-600 §8.A): the blast-radius guard. EBATT-386 loosened
  // spatial/optimize and racks/optimize and NOTHING else — h2-zones/calculate
  // uses the strict authenticateRequest and must still reject an anonymous
  // caller. Modelled on R9 of verify-ebatt-386-anon-optimize-runtime.ts.
  // Cookie-free, so it runs in BOTH modes (including the live edge).
  const control = await post({}, undefined, CONTROL_PATH);
  check(
    "3: control route POST /api/v1/h2-zones/calculate still 401 for an anonymous caller (no other route loosened)",
    control.status === 401,
    `got ${control.status} ${JSON.stringify(control.body)?.slice(0, 400)}`,
  );

  // Case C (§8.A-C): exit-code discipline — 0 all-pass / 1 with the offending
  // case names (statuses+bodies already printed by each FAIL line above).
  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed runtime acceptance assertions passed.");
}

void main();
