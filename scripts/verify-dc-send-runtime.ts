/**
 * EBATT-306 §8.A runtime acceptance — browser-free gate for the "Send to
 * Design Studio" flow on a real Workers runtime. Assertions: A studio page
 * contract (cookie-free 200 HTML — the DC arrival surfaces are
 * client-rendered, §8.3's job); B recommendation source (a probe-owned
 * current-vintage clone 703101 of 12956 + the six enclosure dims C's
 * conservative slot derives from, so a future re-seed loudly invalidates C
 * instead of silently drifting and the row is priced under OD-15 and OD-37);
 * C send-derived optimize — the EXACT body the shipped client sends:
 * dc-mode.test.ts case 1 pins buildOptimizeBody(deriveDcSpatialInputs(...))
 * deep-equal to SEND_OPTIMIZE_BODY_12956 below, the bridge that makes this
 * probe evidence about the SEND FLOW, not merely the optimize route; D the
 * §2.6 engine no-fit contract; E the anon-metered-never-500 optimize contract;
 * F the control route that must stay gated. Node fetch sends NO
 * Origin header — immune to the wrangler-route Host/Origin simulation that
 * 403s in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46; the
 * wrangler.jsonc `routes` binding makes `wrangler dev` present Host/Origin as
 * `http://ebatt.ai`, defeating the `http://localhost:` escape hatch —
 * `npm run preview:local` avoids it for browser-driven runs). Origin-free
 * requests are allowed either way (auth-middleware.ts:91-104).
 *
 * Prereqs (spec §8.A): d1 migrations apply --local; seed-design-studio-e2e
 * (FIXTURE session); npm run preview; the committed upstream regression gate
 * first (BASE_URL=http://localhost:8787 npx tsx scripts/verify-dc-recommend-runtime.ts);
 * then BASE_URL=http://localhost:8787 npx tsx scripts/verify-dc-send-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (the §8.A known-infra live-edge substitute, see
 * iwo-dbos-stack#43) runs ONLY the cookie-free assertions A, E and F: B/C/D
 * need the FIXTURE session, which exists only in local D1 and must NEVER be
 * seeded into production. Exit 0 = all executed assertions pass; exit 1 = a
 * failure (prints the offending status + body slice).
 *
 * EBATT-BUGFIX-600: E now encodes the post-EBATT-386 contract — a cookie-free
 * optimize POST is SERVED behind a per-scope D1 quota (200 + Set-Cookie
 * ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2), it no longer 401s. That
 * is a real behaviour change of this probe under LIVE_CONTRACT_ONLY=1: E is now
 * a metered anonymous call against the live edge and WRITES one
 * `anon_calc_quota` row per run (one row, session-keyed, self-limiting — the
 * same thing the EBATT-386 production smokes already did). F is added as the
 * blast-radius guard E used to provide: a route EBATT-386 did NOT loosen must
 * still reject anonymous callers (modelled on R9 of
 * scripts/verify-ebatt-386-anon-optimize-runtime.ts).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { withFreshClones } from "./lib/dc-fresh-fixture";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const STUDIO_PAGE_PATH = "/design-studio";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
/** Control route — was NOT loosened by EBATT-386 and must stay gated. */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Golden fixture 1 at its derived effective DoD — copied verbatim from the
 *  executed verify-dc-recommend-runtime.ts L37–48 (re-run, not rewritten). */
const CALCULATION_BODY = {
  nominalBatteryVoltage: 108, futureGrowthContingencyPercent: 10,
  designMarginPercent: 10, batteryTemperatureDegreesC: -5,
  depthOfDischargePercent: 75, rechargeRatePercent: 10,
  loads: [
    { isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
    { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
  ],
} as const;

/** The executed EBATT-304 Sydney-delivery literal (the Eaton origin) —
 *  verify-dc-recommend-runtime.ts L54, re-used verbatim (plan D2). */
const DELIVERY = { latitudeDeg: -33.92101, longitudeDeg: 151.184037 } as const;

const RECOMMEND_BODY = {
  calculation: CALCULATION_BODY, landedCostCurrency: "USD", delivery: DELIVERY,
} as const;

/** §8.A-B exact literals — probe-owned clone 703101 (current vintage, 1 AUD) of
 *  row 12956 (Eaton 108 V / 198 A / 750 Ah) plus the six enclosure dims it
 *  copies from 0064 (charger 2100×1800×600, battery enclosure 2100×1200×600). */
const EXACT_B: Record<string, number | string | boolean> = {
  "recommendation.cheapest.system.id": 703101,
  "recommendation.cheapest.system.chargerEnclosureHeightMm": 2100,
  "recommendation.cheapest.system.chargerEnclosureWidthMm": 1800,
  "recommendation.cheapest.system.chargerEnclosureDepthMm": 600,
  "recommendation.cheapest.system.batteryEnclosureHeightMm": 2100,
  "recommendation.cheapest.system.batteryEnclosureWidthMm": 1200,
  "recommendation.cheapest.system.batteryEnclosureDepthMm": 600,
};

/** §8.A-C: the send-derived optimize body — pinned by dc-mode.test.ts case 1
 *  with unitWeightKg genuinely ABSENT (§2.8): element-wise-max conservative
 *  slot, count = enclosure count, balanced-preset weights. Duplicated per the
 *  probe convention (no src/ imports). */
const SEND_OPTIMIZE_BODY_12956 = {
  room: { length: 10, width: 8, height: 3 },
  batteryWidth: 1.8, batteryDepth: 0.6, batteryHeight: 2.1, batteryCount: 2,
  systemVoltage: 108,
  weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
} as const;

/** §8.A-D: row 10775's battery enclosure (18,400 × 800 mm — §2.6 extreme
 *  dims are real data) slotted into the studio's default 5×4×3 room: the
 *  layout-optimizer.ts L57 no-throw contract the client's infeasibility
 *  message depends on — empty candidates, null bestCandidate, never a 500. */
const INFEASIBLE_OPTIMIZE_BODY = {
  room: { length: 5, width: 4, height: 3 },
  batteryWidth: 18.4, batteryDepth: 0.8, batteryHeight: 2.1, batteryCount: 2,
  systemVoltage: 108,
  weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
} as const;

interface ProbeResponse {
  status: number;
  body: unknown;
  setCookie: string | null;
  limit: string | null;
  remaining: string | null;
}

async function get(path: string): Promise<{ status: number; contentType: string }> {
  // #557: bounded — probeFetch buffers the body inside the timeout window, so the
  // explicit drain is no longer needed; the assertion surface is status + content-type.
  const res = await probeFetch(`${BASE_URL}${path}`, {}, { label: `§8.A dc-send GET ${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "" };
}

async function post(path: string, payload: unknown, cookie?: string): Promise<ProbeResponse> {
  // #557: bounded, non-retrying — this POST consumes anon quota (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(payload),
    },
    { label: `§8.A dc-send POST ${path}` },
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

function is2xx(r: ProbeResponse): boolean { return r.status >= 200 && r.status < 300; }

function successOf(body: unknown): boolean {
  return (body as { success?: unknown })?.success === true;
}

function resultOf(body: unknown): Record<string, unknown> {
  const result = (body as { result?: unknown })?.result;
  return result && typeof result === "object" ? (result as Record<string, unknown>) : {};
}

function errorOf(body: unknown): { type?: unknown } { return (body as { error?: { type?: unknown } })?.error ?? {}; }

/** Walk a dotted path ("recommendation.cheapest.system.id") into the result. */
function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined), obj);
}

function mismatchesOf(
  result: Record<string, unknown>,
  exact: Record<string, number | string | boolean>,
): string[] {
  const out: string[] = [];
  for (const [path, want] of Object.entries(exact)) {
    const got = at(result, path);
    if (got !== want) out.push(`${path}: got ${String(got)}, want ${String(want)}`);
  }
  return out;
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

function slice(r: ProbeResponse): string { return `got ${r.status} set-cookie=${String(r.setCookie)} limit=${String(r.limit)} remaining=${String(r.remaining)} ${JSON.stringify(r.body)?.slice(0, 400)}`; }

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-306 dc-send runtime acceptance against ${BASE_URL}`);

  // A: studio page contract, cookie-free — runs in BOTH modes. The page the
  // send action navigates to must load (200, HTML), never a 500 (no
  // middleware gates the page, spec §1.4).
  const pageRes = await get(STUDIO_PAGE_PATH);
  check(
    "A: GET /design-studio → 200 (never a 500) with an HTML content-type",
    pageRes.status === 200 && pageRes.contentType.includes("text/html"),
    `got ${pageRes.status}, content-type=${pageRes.contentType}`,
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("B: recommendation source (authenticated 2xx + id 703101 + six enclosure dims)");
    skip("C: send-derived optimize (authenticated 2xx + bestCandidate with 2 positions)");
    skip("D: infeasibility contract (authenticated 2xx + empty candidates + null bestCandidate)");
  } else {
    await withFreshClones([{ id: 703101, templateId: 12956, totalPrice: 1 }], async () => {
      // B: the recommendation source — the executed EBATT-304 Sydney-delivery
      // regression body, enclosure dims asserted at the source (spec §8.A-B).
      const rec = await post(RECOMMEND_PATH, RECOMMEND_BODY, COOKIE);
      const bMismatches = mismatchesOf(resultOf(rec.body), EXACT_B);
      check(
        "B: recommend (Sydney delivery) → 2xx + cheapest id 703101 + charger 2100/1800/600 + battery enclosure 2100/1200/600",
        is2xx(rec) && bMismatches.length === 0,
        `${slice(rec)}; mismatches=${JSON.stringify(bMismatches)}`,
      );

      // C: the send-derived optimize POST — the client's real request (pinned
      // by dc-mode.test.ts case 1) against the real engine: both slots place.
      const opt = await post(OPTIMIZE_PATH, SEND_OPTIMIZE_BODY_12956, COOKIE);
      const best = at(resultOf(opt.body), "bestCandidate") as { positions?: unknown } | null | undefined;
      const positionCount = Array.isArray(best?.positions) ? best.positions.length : -1;
      check(
        "C: send-derived optimize (703101 slots, 10×8×3 room) → 2xx + success + bestCandidate with 2 positions",
        is2xx(opt) && successOf(opt.body) && positionCount === 2,
        `${slice(opt)}; positions=${positionCount}`,
      );
    });

    // D: the §2.6 infeasibility contract — row 10775's 18.4 m enclosure in
    // the default room: empty candidates + null bestCandidate, never a 500.
    const inf = await post(OPTIMIZE_PATH, INFEASIBLE_OPTIMIZE_BODY, COOKIE);
    const candidates = at(resultOf(inf.body), "candidates");
    check(
      "D: infeasible optimize (18.4 × 0.8 m slot, 5×4×3 room) → 2xx + success + candidates [] + bestCandidate null",
      is2xx(inf) && successOf(inf.body) &&
        Array.isArray(candidates) && candidates.length === 0 &&
        at(resultOf(inf.body), "bestCandidate") === null,
      slice(inf),
    );
  }

  // E: the anonymous optimize contract, cookie-free — runs in BOTH modes: the
  // C body without the cookie is SERVED behind the per-scope D1 quota
  // (EBATT-386 Sprint 2 deliberately opened this route; it 401'd before), so
  // 200 + a freshly minted metered session — never a 500, the drawings-500/#304
  // class. On the live edge this proves the optimize route's import graph loads
  // on the real Worker, and it writes ONE anon_calc_quota row per run.
  const unauth = await post(OPTIMIZE_PATH, SEND_OPTIMIZE_BODY_12956);
  check(
    "E: optimize without cookie → 200 + Set-Cookie ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2 (never a 500; EBATT-386 anon-metered)",
    unauth.status === 200 &&
      successOf(unauth.body) &&
      anonIdFrom(unauth.setCookie) !== null &&
      unauth.limit === "3" &&
      unauth.remaining === "2",
    slice(unauth),
  );

  // F: the blast-radius guard E used to provide. EBATT-386 loosened
  // spatial/optimize and racks/optimize and NOTHING else — h2-zones/calculate
  // uses the strict authenticateRequest and must still reject an anonymous
  // caller. Modelled on R9 of verify-ebatt-386-anon-optimize-runtime.ts, plus
  // the error-type assertion E carried. Cookie-free, so it runs in BOTH modes.
  const control = await post(CONTROL_PATH, {});
  check(
    "F: control route POST /api/v1/h2-zones/calculate still 401 authentication_error for an anonymous caller (no other route loosened)",
    control.status === 401 && errorOf(control.body).type === "authentication_error",
    slice(control),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed dc-send runtime acceptance assertions passed.");
}

void main();
