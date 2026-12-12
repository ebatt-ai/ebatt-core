/**
 * EBATT-294 §8.A runtime acceptance — reliable, browser-free gate.
 *
 * The Playwright spec (`e2e/design-studio/auto-update.runtime.spec.ts`) drives
 * a real browser, which is the ideal fidelity but was historically blocked on a
 * local opennextjs-cloudflare *preview* by two environment-only factors (same
 * pair documented for EBATT-269, see scripts/verify-expert-reply-runtime.ts and
 * docs/test-plans/EBATT-269-runtime-acceptance.md:182-198):
 *   1. No Playwright-bundled Chromium for some host OSes.
 *   2. The wrangler-route Host/Origin simulation (ROOT CAUSE, now fixed —
 *      No-Smoke/iwo-dbos-stack#46): the production `routes` binding in
 *      wrangler.jsonc (ebatt.ai/*, …) makes `wrangler dev` present the Worker
 *      with Host/Origin = `http://ebatt.ai` even though the browser is genuinely
 *      on localhost:PORT. That plain-http origin matches neither the https-only
 *      allowlist nor the `http://localhost:` escape hatch, so `auth-middleware`'s
 *      session-origin check (auth-middleware.ts:91-104) 403s every in-browser
 *      session-authenticated POST. FIX: `npm run preview:local` runs against a
 *      routes-stripped config, so the Worker sees the real localhost origin and
 *      those POSTs return 2xx. This browser-free script sends NO Origin header,
 *      so it is immune either way; production is unaffected (real tenant
 *      corsOrigin match). Plain `npm run preview` still exhibits the 403.
 *
 * This script is the deterministic disproof of the live-Worker-500 class for
 * the optimize route the auto-update path hammers: it POSTs the SAME JSON
 * payload the Design Studio's buildOptimizeBody produces (metres, per
 * `src/lib/spatial/schemas.ts` optimizationInputSchema) to a REAL Workers
 * runtime and asserts anonymous-metered access, happy path, and validation gate
 * all answer with their contract status — never a 500/503.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run preview:local      # routes-stripped; also unblocks in-browser POSTs (#46)
 *   #   (or `npm run preview` for this browser-free probe; or any Workers runtime on $BASE_URL)
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-design-studio-runtime.ts
 *
 * EBATT-308 §8.A adds case D (cookie-free GET /design-studio → 200 text/html
 * with the no-scene placeholder marker) and LIVE_CONTRACT_ONLY=1 (the
 * live-edge substitute, verify-dc-send-runtime.ts precedent): runs only the
 * cookie-free A + D + E — B/C need the FIXTURE session, which exists only in
 * local D1 and must NEVER be seeded into production.
 *
 * EBATT-BUGFIX-600 updates case A to the post-EBATT-386 contract: the optimize
 * route no longer 401s an anonymous caller. It serves them behind a per-scope
 * D1 quota, so a cookie-free POST answers 200 + `Set-Cookie: ebatt_anon_sid`
 * + `X-Anon-Quota-Limit: 3` / `X-Anon-Quota-Remaining: 2`. The gate's purpose is
 * unchanged — still "never a 500/503", now against the current contract. Case E
 * is added as the blast-radius guard the flipped case A used to provide: a
 * control route that was NOT loosened must still reject anonymous callers
 * (modelled on R9 of scripts/verify-ebatt-386-anon-optimize-runtime.ts).
 * NOTE: under LIVE_CONTRACT_ONLY=1 case A is now a metered anonymous call
 * against the live edge — it writes one `anon_calc_quota` row per run.
 *
 * Exit 0 = all executed assertions pass; exit 1 = a failure (prints the
 * offending status + body; the spatial_optimize_error log line is in the
 * preview output).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/spatial/optimize";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const STUDIO_PAGE_PATH = "/design-studio";
/** RoomLayout3DClient's no-scene placeholder — present in the raw HTML the
 *  Workers runtime serves (verified against production 2026-07-10). */
const STUDIO_MARKER = "Enter room and battery dimensions";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
/** Control route — was NOT loosened by EBATT-386 and must stay gated. */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The §8.A probe payload — metres, mirroring the client's buildOptimizeBody
 *  (doors/obstacles default to [] server-side; weights optional). */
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
  path: string = URL_PATH,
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
    { label: `§8.A design studio POST ${path}` },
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

/** Cookie-free page GET — the assertion surface is status + content-type +
 *  a marker substring in the body (EBATT-308 case D). */
async function getPage(
  path: string,
): Promise<{ status: number; contentType: string; body: string }> {
  const res = await probeFetch(`${BASE_URL}${path}`, {}, { label: `§8.A design studio page ${path}` });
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
  console.log(`[§8.A] EBATT-294 runtime acceptance against ${BASE_URL}`);

  // Case A: anonymous (no cookie) → 200 + a freshly minted metered anon session
  // (EBATT-386 Sprint 2 deliberately opened this route; it 401'd before that).
  // Still the drawings-500 guard: the contract status, NOT a 500/503.
  const unauth = await post(GOOD_BODY);
  check(
    "A: anon (no cookie) → 200 + Set-Cookie ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2 (never a 500; EBATT-386 anon-metered)",
    unauth.status === 200 &&
      successOf(unauth.body) === true &&
      anonIdFrom(unauth.setCookie) !== null &&
      unauth.limit === "3" &&
      unauth.remaining === "2",
    `got ${unauth.status} set-cookie=${String(unauth.setCookie)} limit=${String(unauth.limit)} remaining=${String(unauth.remaining)} ${JSON.stringify(unauth.body)?.slice(0, 400)}`,
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("B: seeded session → 200 with non-empty candidates");
    skip("C: invalid body → 400 validation_error");
  } else {
    // Case B: seeded session → 200 apiSuccess with non-empty candidates. A
    // 500/503 here is the drawings-500 class on the optimize path — the whole
    // point of this gate.
    const happy = await post(GOOD_BODY, COOKIE);
    const happyBody = happy.body as {
      success?: boolean;
      result?: { candidates?: unknown[] };
    };
    check(
      "B: seeded session → 200 (no live-Worker 500)",
      happy.status === 200 && happyBody?.success === true,
      `got ${happy.status} ${JSON.stringify(happy.body)?.slice(0, 400)}`,
    );
    check(
      "B: apiSuccess envelope has non-empty candidates",
      Array.isArray(happyBody?.result?.candidates) &&
        happyBody.result.candidates.length > 0,
      JSON.stringify(happy.body)?.slice(0, 400),
    );

    // Case C: seeded session, invalid body (batteryCount 0 violates the
    // positive-int schema) → 400 validation_error, never a 500.
    const bad = await post({ ...GOOD_BODY, batteryCount: 0 }, COOKIE);
    const badError = (bad.body as { error?: { type?: string } })?.error;
    check(
      "C: invalid body → 400 validation_error",
      bad.status === 400 && badError?.type === "validation_error",
      `got ${bad.status} ${JSON.stringify(bad.body)?.slice(0, 400)}`,
    );
  }

  // Case D (EBATT-308 §8.A): the studio page itself serves from the real
  // Workers runtime — 200 (never a 500) with an HTML content-type and the
  // no-scene placeholder marker, proving the P01 client code compiled in.
  // Cookie-free, so it runs in BOTH modes (including the live edge).
  const studio = await getPage(STUDIO_PAGE_PATH);
  check(
    "D: GET /design-studio → 200 text/html with the placeholder marker",
    studio.status === 200 &&
      studio.contentType.includes("text/html") &&
      studio.body.includes(STUDIO_MARKER),
    `got ${studio.status}, content-type=${studio.contentType}, markerPresent=${studio.body.includes(STUDIO_MARKER)}`,
  );

  // Case E (EBATT-BUGFIX-600 §8.A): the blast-radius guard. EBATT-386 loosened
  // spatial/optimize and racks/optimize and NOTHING else — h2-zones/calculate
  // uses the strict authenticateRequest and must still reject an anonymous
  // caller. Modelled on R9 of verify-ebatt-386-anon-optimize-runtime.ts.
  // Cookie-free, so it runs in BOTH modes (including the live edge).
  const control = await post({}, undefined, CONTROL_PATH);
  check(
    "E: control route POST /api/v1/h2-zones/calculate still 401 for an anonymous caller (no other route loosened)",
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
