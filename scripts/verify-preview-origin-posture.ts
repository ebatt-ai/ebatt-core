/**
 * EBATT-366 §8.A runtime acceptance — preview Origin posture, browser-free gate.
 *
 * The CI runtime-acceptance job used to boot its Workers preview with the
 * production `wrangler.jsonc`, whose `routes` block makes `wrangler dev`
 * simulate the incoming Host/Origin as `ebatt.ai`. `getAllowedOrigins`
 * (src/lib/api/auth-middleware.ts:67-72) is https-only, so plain
 * `http://ebatt.ai` matched neither entry and every browser-issued
 * session-authenticated POST was rejected with 403 at :99-105 — before any
 * product code ran (No-Smoke/iwo-dbos-stack#46). Fifteen e2e spec files
 * self-skip on exactly that 403.
 *
 * This probe is the deterministic proof that the preview now presents as
 * localhost. It is browser-free on purpose: a Node fetch controls its own
 * `Origin` header, so all three sides of the CORS branch
 * (auth-middleware.ts:94) can be exercised from one process without a
 * browser, a session cookie, or a seeded fixture.
 *
 *   Leg A `browser-origin`  Origin: http://localhost:8788 → 400, never 403.
 *                           The localhost escape hatch at :98 fires, the cookie
 *                           check at :109 finds nothing, and
 *                           `authenticateRequestAllowAnon` falls through to the
 *                           anonymous path (auth-middleware.ts:213-225) instead
 *                           of stopping at 401. A 403 here carrying CORS_MSG is
 *                           unambiguous proof the preview is still
 *                           routes-intact.
 *   Leg B `foreign-origin`  Origin: https://evil.example  → 403 + CORS_MSG.
 *                           Stripping `routes` must NOT weaken the CORS gate.
 *                           Asserted on the body as well as the status: a 403
 *                           from an unrelated gate would false-green this.
 *                           Unchanged by EBATT-369: auth-middleware.ts:213
 *                           returns a non-401 verdict as-is, so a foreign
 *                           Origin never reaches the anonymous path.
 *   Leg C `no-origin`       no Origin header at all       → 400, never 403.
 *                           Control: `if (origin)` is skipped entirely, which
 *                           is the invariant the twelve existing browser-free
 *                           §8.A gates rely on. It must be unchanged.
 *
 * Honest limit of leg A (SPEC §8.A.2): it is necessary but not sufficient. If
 * wrangler's route simulation rewrites only `Host` and not `Origin`, leg A
 * returns 400 both before and after the fix. It is retained because it can only
 * ever FAIL in the direction that matters. The flip itself is proven by
 * §8.A.3, read from the browser-issued traffic in the run's artifacts.
 *
 * Every leg POSTs `{}` with no cookie and no Authorization header. EBATT-363
 * (`P13`) changed the route from `authenticateRequest` to
 * `authenticateRequestAllowAnon` (route.ts:6 import, :39 call), so an
 * un-cookied POST no longer stops at the cookie check: it falls through to the
 * anonymous path with a freshly minted id, spends one durable free use
 * (route.ts:72-83 — BEFORE the body is parsed at :88, so an empty body still
 * exercises the whole gate), and exits 400 at the Zod check (route.ts:97-110,
 * `validation_error` ⇒ 400 via response.ts:73-74). That exit is wrapped in
 * `withAnonHeaders` (route.ts:60-67), which is why `X-Anon-Quota-Limit` — not
 * the bare status — is legs A/C's discriminator: its presence proves the CORS
 * gate was passed AND the anonymous path engaged AND the durable quota fired.
 * A bare 400 would prove none of the three. The probe↔route coupling this rests
 * on is pinned by src/__tests__/scripts/preview-origin-posture-contract.test.ts,
 * so a `P13` revert fails a pull request instead of silently voiding the two
 * §8.A gates sequenced behind this step.
 *
 * Every line number cited above is valid at EBATT-369 and must be re-derived by
 * CONTENT, never by line number, if it moves — the SPEC §9 convention.
 *
 * Prereqs:
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-preview-origin-posture.ts
 *
 * Exit 0 = all three legs pass; exit 1 = at least one failed (prints status + body).
 */
export {}; // module scope — keeps BASE_URL/main out of the global tsx script namespace

import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_PATH = "/api/v1/calculate/ieee485";
const CORS_MSG = "Session authentication is only available from";

/** Per-request cap. Without it a hung fetch holds the CI step open to the
 *  job's 45-minute cap instead of failing in fifteen seconds. */
const REQUEST_TIMEOUT_MS = 15_000;

/** One probe leg: a POST /api/v1/calculate/ieee485 with a chosen Origin header. */
interface OriginLeg {
  name: string;
  /** undefined = send no Origin header at all (the browser-free control). */
  origin: string | undefined;
  /** Statuses that constitute a PASS for this leg. */
  expect: readonly number[];
  /** When true, a 403 carrying the CORS message is the specific failure to report. */
  forbid403: boolean;
  /** Response header that must be present for this leg to PASS. EBATT-369:
   *  discriminates "reached the anon path and was rejected by Zod" from
   *  "some other 400". Undefined = no header requirement (leg B). */
  requireHeader?: string;
}

interface LegResponse {
  /** 0 = the request never completed (network error or timeout). */
  status: number;
  /** Raw response text, or the error message when status is 0. */
  body: string;
  /** Response headers, so a leg can assert a discriminating header is present.
   *  `new Headers()` on the status-0 path, so the timeout branch is unchanged. */
  headers: Headers;
}

const LEGS: readonly OriginLeg[] = [
  { name: "browser-origin", origin: "http://localhost:8788", expect: [400], forbid403: true,
    requireHeader: "X-Anon-Quota-Limit" },
  { name: "foreign-origin", origin: "https://evil.example", expect: [403], forbid403: false },
  { name: "no-origin", origin: undefined, expect: [400], forbid403: true,
    requireHeader: "X-Anon-Quota-Limit" },
];

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function labelOf(leg: OriginLeg): string {
  const origin = leg.origin === undefined ? "(no Origin header)" : leg.origin;
  return `${leg.name} [${origin}] → expect ${leg.expect.join("/")}`;
}

/** Never throws: a network error or the 15s timeout is reported as status 0, so
 *  one dead leg yields a `FAIL` line rather than an unhandled rejection that
 *  would hide the verdicts of the other two. */
async function probe(leg: OriginLeg): Promise<LegResponse> {
  try {
    // #557: this leg was ALREADY bounded, by its own
    // `signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)`. probeFetch spreads the
    // caller's init but overrides `signal`, so passing that signal through would
    // be silently discarded and the bound would LOOSEN from 15 s to the helper's
    // 20 s default. `timeoutMs` carries the existing 15 s across instead.
    //
    // The gain is not the deadline, it is the diagnosis: a timeout now throws
    // the labelled "preview stall signature (#557)" message the catch below
    // reports, rather than a bare AbortError. retries stays 0 (SPEC §4.3) —
    // this POST is rejected at the Origin check, and a retry would blur the
    // stall into leg C's verdict.
    const res = await probeFetch(
      `${BASE_URL}${CALC_PATH}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // Build conditionally: sending `Origin: undefined` or an empty string
          // would still send a header and defeat leg C's entire purpose.
          ...(leg.origin !== undefined ? { Origin: leg.origin } : {}),
        },
        body: "{}",
      },
      { label: `§8.A preview Origin posture ${leg.name}`, timeoutMs: REQUEST_TIMEOUT_MS },
    );
    return { status: res.status, body: res.text, headers: res.headers };
  } catch (err: unknown) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { status: 0, body: message, headers: new Headers() };
  }
}

/** Verdict for one completed leg. A status match alone is not discriminating, so
 *  each leg carries a second assertion and there are now TWO discriminators:
 *  leg B (the only leg expecting a 403) must also carry the CORS message, and
 *  any leg declaring `requireHeader` must carry that header — which on legs A/C
 *  only the anonymous path can set (EBATT-369). Both are derived from the leg
 *  declaration rather than widening the SPEC §4.3 contract. */
function verdict(leg: OriginLeg, res: LegResponse): { ok: boolean; detail: string } {
  const snippet = res.body.slice(0, 400);
  if (res.status === 0) {
    return { ok: false, detail: `request failed — ${snippet}` };
  }
  const carriesCorsMsg = res.body.includes(CORS_MSG);
  if (leg.forbid403 && res.status === 403 && carriesCorsMsg) {
    return {
      ok: false,
      detail:
        "the ebatt.ai route binding is still active — the preview was not " +
        `started with \`-c wrangler.dev.jsonc\` (got 403 ${snippet})`,
    };
  }
  if (!leg.expect.includes(res.status)) {
    return { ok: false, detail: `got ${res.status} ${snippet}` };
  }
  // EBATT-369: a 400 alone is not discriminating — the route reaches Zod for
  // many reasons. The anon quota headers are attached to every post-auth
  // response (route.ts:60-67), including this validation-error exit, so their
  // presence is the proof that CORS passed AND the anonymous path engaged.
  if (leg.requireHeader && !res.headers.has(leg.requireHeader)) {
    return {
      ok: false,
      detail:
        `got ${res.status} but no ${leg.requireHeader} header — the request did not ` +
        `reach the anonymous path (${snippet})`,
    };
  }
  if (leg.expect.includes(403) && !carriesCorsMsg) {
    return {
      ok: false,
      detail: `got 403 but the body does not carry the CORS message — ${snippet}`,
    };
  }
  return { ok: true, detail: "" };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-366 preview Origin posture against ${BASE_URL}`);

  // Sequential and exhaustive: every leg reports, so one CI run gives the full
  // picture instead of only the first failure.
  for (const leg of LEGS) {
    const res = await probe(leg);
    const { ok, detail } = verdict(leg, res);
    check(labelOf(leg), ok, detail);
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all three Origin-posture legs passed — no ebatt.ai route-binding 403 " +
      "on this preview, and the CORS gate still rejects foreign origins. " +
      "NOT the whole proof: the 403→401 flip is proven by §8.A.3 (SPEC §8.A.2, leg A's honest limit).",
  );
}

void main();
