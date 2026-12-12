/**
 * EBATT-309 §8.A runtime acceptance — reliable, browser-free gate.
 *
 * The Playwright spec (`e2e/design-studio/drag-edit.runtime.spec.ts`) drives a
 * real browser for the drag → ghost → commit → undo fidelity, but on a local
 * opennextjs-cloudflare *preview* (plain `npm run preview`) in-browser POSTs are
 * 403'd by the wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46):
 * the production `routes` binding in wrangler.jsonc makes `wrangler dev` present
 * Host/Origin as `http://ebatt.ai`, defeating auth-middleware.ts:91-104's
 * `http://localhost:` escape hatch (does NOT occur in production; the
 * routes-stripped `npm run preview:local` avoids it — see
 * scripts/verify-design-studio-runtime.ts header).
 * This script's Node fetch sends NO Origin header (explicitly allowed), so it
 * is the always-deterministic §8.A verdict: the disproof of the
 * live-Worker-500 class for the `placementOverrides` persistence chain
 * drag-to-edit writes back on every commit/undo/reset (PATCH → D1 migration
 * 0065 → hydrate → GET), plus the strict two-level Zod boundary, the null
 * write-back, the owner gate, and the untouched optimize path — never 500/503.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-placement-overrides-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (the deployer's live-edge substitute, the
 * verify-design-studio-runtime.ts precedent): runs ONLY the credential-free
 * cases — 5 (unauth PATCH → 401, never 500) plus an anonymous optimize POST,
 * case 6-live — and loudly SKIPs cases 1/2/3/4/6, which need the FIXTURE
 * session (local-D1-only, NEVER seeded into production).
 *
 * EBATT-BUGFIX-600 updates case 6-live to the post-EBATT-386 contract: the
 * spatial optimize route no longer 401s an anonymous caller. It serves them
 * behind a per-scope D1 quota, so a cookie-free POST answers 200 +
 * `Set-Cookie: ebatt_anon_sid` + `X-Anon-Quota-Limit: 3` /
 * `X-Anon-Quota-Remaining: 2`. Only the expected *status* moved — the anti-500
 * intent of the gate is unchanged, and case 5 (cookie-free PATCH → 401 on a
 * route EBATT-386 did NOT loosen) remains this file's blast-radius guard, so no
 * separate control probe is added.
 * WRITE WARNING — live mode NO LONGER performs no writes. Under
 * LIVE_CONTRACT_ONLY=1, case 6-live is now a metered anonymous call: it writes
 * one `anon_calc_quota` row to whatever D1 the probed BASE_URL is bound to,
 * PRODUCTION included, once per run. Bounded and session-keyed (a fresh anon
 * session per run), but it is a write. Case 5 still writes nothing.
 *
 * Exit 0 = all executed assertions pass; exit 1 = a failure (prints status + body).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PROJECT_PATH = `/api/v1/projects/${FIXTURE.projectId}`;
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Case-2 envelope — candidate-space metres keyed by rackId (spec §4.3). */
const OVERRIDES_ENVELOPE = { version: 1, entries: { "rack-1": { x: 1.2, y: 0.914 } } } as const;

/** Case-6 optimize body — metres, mirroring the client's buildOptimizeBody.
 *  Re-declared inline: GOOD_BODY in verify-design-studio-runtime.ts (L52-59)
 *  is module-private, not exported (same literal, CI-proven on this route). */
const OPTIMIZE_BODY = {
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
type OverridesEcho = {
  version?: unknown;
  entries?: Record<string, { x?: unknown; y?: unknown } | undefined>;
};

/** GET/PATCH/POST with optional cookie (owner-gate probes go cookie-free). */
async function request(
  method: "GET" | "PATCH" | "POST",
  path: string,
  payload?: unknown,
  cookie?: string,
): Promise<ProbeResponse> {
  // #557: bounded, non-retrying — the PATCH/POST legs mutate (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    },
    { label: `§8.A placement overrides ${method} ${path}` },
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

/** PATCH `{ placementOverrides: v }` — every boundary case is this shape. */
function patchOv(v: unknown, cookie?: string): Promise<ProbeResponse> {
  return request("PATCH", PROJECT_PATH, { placementOverrides: v }, cookie);
}

const is2xx = (s: number): boolean => s >= 200 && s < 300;

/** apiSuccess envelope: { success, result: { project }, metadata }. */
function placementOverridesOf(body: unknown): unknown {
  return (
    body as { result?: { project?: { placementOverrides?: unknown } } }
  )?.result?.project?.placementOverrides;
}
function errorTypeOf(body: unknown): unknown {
  return (body as { error?: { type?: unknown } })?.error?.type;
}
function isValidation400(r: ProbeResponse): boolean {
  return r.status === 400 && errorTypeOf(r.body) === "validation_error";
}
function detailOf(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

/** Field-by-field echo assertion for OVERRIDES_ENVELOPE (plan D1 — no generic
 *  deepEqual: deterministic, no JSON.stringify key-order hazard). */
function isExpectedOverridesEcho(v: unknown): boolean {
  if (v === null || typeof v !== "object") return false;
  const o = v as OverridesEcho;
  const entries = o.entries;
  if (entries === null || typeof entries !== "object") return false;
  const entry = entries["rack-1"];
  return (
    o.version === 1 && Object.keys(entries).length === 1 && entry?.x === 1.2 && entry?.y === 0.914
  );
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function skip(name: string): void {
  console.log(
    `SKIPPED (live-substitute mode): ${name} — needs the local-D1-only FIXTURE session`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-309 placement-overrides acceptance against ${BASE_URL}`);

  if (LIVE_CONTRACT_ONLY) {
    skip("1: GET project → 200");
    skip("2: PATCH placementOverrides → 2xx field-by-field echo");
    skip("3: GET → round-trip matches case 2");
    skip("4a-4d: strict Zod boundary + null write-back");
    skip("6: optimize with the seeded session → 2xx with candidates");
  } else {
    // Case 1: a 500/503 here is the drawings-500/#304 class — the gate's point.
    const initial = await request("GET", PROJECT_PATH, undefined, COOKIE);
    check("1: GET project → 200 (never 500/503)", initial.status === 200, detailOf(initial));

    // Case 2: the persist path the drag commit drives, echoed field-by-field.
    const patchSet = await patchOv(OVERRIDES_ENVELOPE, COOKIE);
    check(
      '2: PATCH {placementOverrides:{version:1,entries:{"rack-1":{x:1.2,y:0.914}}}} → 2xx, echoed field-by-field',
      is2xx(patchSet.status) && isExpectedOverridesEcho(placementOverridesOf(patchSet.body)),
      detailOf(patchSet),
    );

    // Case 3: the round-trip proves migration 0065 + hydrate live on a Worker.
    const get = await request("GET", PROJECT_PATH, undefined, COOKIE);
    check(
      "3: GET → 2xx, round-tripped placementOverrides matches case 2",
      is2xx(get.status) && isExpectedOverridesEcho(placementOverridesOf(get.body)),
      detailOf(get),
    );

    // Case 4: the strict two-level Zod boundary (spec §4.3) → 400, never 500.
    const wrongVersion = await patchOv({ version: 2, entries: {} }, COOKIE);
    check("4a: PATCH {version:2} → 400 validation_error", isValidation400(wrongVersion), detailOf(wrongVersion));
    const negativeX = await patchOv({ version: 1, entries: { "rack-1": { x: -1, y: 0 } } }, COOKIE);
    check("4b: PATCH negative x → 400 validation_error", isValidation400(negativeX), detailOf(negativeX));
    const extraKey = await patchOv({ version: 1, entries: { "rack-1": { x: 1, y: 1, z: 1 } } }, COOKIE);
    check("4c: PATCH extra entry key → 400 validation_error (entry .strict())", isValidation400(extraKey), detailOf(extraKey));
    // 4d doubles as cleanup/idempotency (candidate-cards case-E pattern):
    // restores the NULL baseline the downstream Playwright step starts from.
    const clear = await patchOv(null, COOKIE);
    check(
      "4d: PATCH {placementOverrides:null} → 2xx echoing null (restore NULL baseline)",
      is2xx(clear.status) && placementOverridesOf(clear.body) === null,
      detailOf(clear),
    );
  }

  // Case 5: owner gate. Cookie-free, so it runs in BOTH modes (including the
  // live edge; no write ever happens — the gate rejects before the row).
  const unauth = await patchOv(OVERRIDES_ENVELOPE);
  check(
    "5: unauthenticated PATCH → 401 authentication_error (not 500)",
    unauth.status === 401 && errorTypeOf(unauth.body) === "authentication_error",
    detailOf(unauth),
  );

  if (LIVE_CONTRACT_ONLY) {
    // The credential-free half of case 6: cookie-free POST → 200 on a freshly
    // minted METERED anon session (EBATT-386 Sprint 2 opened this route; it
    // 401'd before that). Still the drawings-500 guard: the contract status,
    // never a 500. This leg WRITES one anon_calc_quota row per run — see the
    // WRITE WARNING in the header.
    const unauthOpt = await request("POST", OPTIMIZE_PATH, OPTIMIZE_BODY);
    check(
      "6-live: anonymous optimize POST → 200 + Set-Cookie ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2 (never a 500; EBATT-386 anon-metered)",
      unauthOpt.status === 200 &&
        successOf(unauthOpt.body) === true &&
        anonIdFrom(unauthOpt.setCookie) !== null &&
        unauthOpt.limit === "3" &&
        unauthOpt.remaining === "2",
      `${detailOf(unauthOpt)}; set-cookie=${String(unauthOpt.setCookie)} limit=${String(unauthOpt.limit)} remaining=${String(unauthOpt.remaining)}`,
    );
  } else {
    // Case 6: the plan's "optimize path unaffected" clause.
    const opt = await request("POST", OPTIMIZE_PATH, OPTIMIZE_BODY, COOKIE);
    const candidates = (opt.body as { result?: { candidates?: unknown } })?.result?.candidates;
    check(
      "6: optimize with the seeded session → 2xx with non-empty candidates",
      is2xx(opt.status) && Array.isArray(candidates) && candidates.length > 0,
      detailOf(opt),
    );
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed placement-overrides assertions passed.");
}

void main();
