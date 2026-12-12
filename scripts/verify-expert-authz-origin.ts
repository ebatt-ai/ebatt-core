/**
 * EBATT-355 Sprint 1 — browser-free `Origin` discriminator for the row-9 403.
 *
 * Row 9 of the EBATT-347 re-baseline matrix records
 * `POST /api/v1/expert-queue/{id}/reply` returning 403 where 200 was expected
 * (`docs/test-plans/EBATT-347-runtime-acceptance-rebaseline.md:123`). A 403 on
 * that path has exactly two producers, and this probe names which one fired:
 *
 *   1. the CORS origin branch in `authenticateRequest`
 *      (`src/lib/api/auth-middleware.ts:93-106`) — surfaces as
 *      `authentication_error` (`expert-queue/route.ts:71-76`);
 *   2. the expert-role gate `requireExpertOrSuperAdmin`
 *      (`src/lib/api/authorization.ts:150-160`) — surfaces as
 *      `authorization_error` with `details.code = 'expert_role_required'`
 *      (`expert-queue/route.ts:78-85`).
 *
 * They are mutually exclusive on this route, so the verdict is unambiguous
 * whenever a 403 body parses at all. The envelope key path is `body.error.type`,
 * fixed by `src/lib/api/response.ts:83-97`, and pinned by
 * `src/__tests__/expert/authz-origin-verdict.test.ts` against the real
 * `apiError` output.
 *
 * Why `GET /api/v1/expert-queue` and not the reply POST: the CORS branch lives
 * in the shared `authenticateRequest`, so the GET exercises the identical code
 * path, and it is idempotent — the reply POST is single-use (it flips
 * `expert_requests.status` to `answered`), so four comparable legs are only
 * possible against the GET.
 *
 * This probe is DIAGNOSTIC. It fixes nothing and asserts nothing about product
 * behaviour; it reports which layer answered.
 *
 * Prereqs (in this order — the seed is load-bearing, see below):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-expert-reply-e2e.ts   # REQUIRED IMMEDIATELY BEFORE:
 *                                              # a prior reply POST flips the
 *                                              # fixture to `answered`, and
 *                                              # inProgressByMe selects
 *                                              # status='in-progress'
 *                                              # (expert-queue/route.ts:96-105),
 *                                              # so leg 1's visibility check
 *                                              # fails against a consumed seed.
 *   npm run preview:local -- --port 8788       # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-expert-authz-origin.ts
 *
 * Exit 0 = every leg matched its expectation; exit 1 = at least one did not.
 * The `[EBATT-355] VERDICT:` line prints either way — that line is the output
 * the operator reads.
 */
import { FIXTURE } from "./seed-expert-reply-e2e";
import { probeFetch } from "./lib/probe-fetch";

const DEFAULT_BASE_URL = "http://localhost:8788";
const QUEUE_PATH = "/api/v1/expert-queue";
/** Cookie name is `SESSION_CONFIG.COOKIE_NAME` (`src/lib/auth/types.ts:73`),
 *  hardcoded here exactly as the sibling probes do — `scripts/` has no `@/`
 *  alias resolution under tsx. */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

/**
 * Resolve the preview base URL, tolerating a `BASE_URL` that is not an
 * absolute http(s) URL.
 *
 * Vitest sets `process.env.BASE_URL = "/"` (Vite's `base` config leaks into
 * `process.env`), so a bare `process.env.BASE_URL ?? default` would hand `"/"`
 * to `new URL()` and throw at module load — breaking the parity test's import.
 * Only an absolute http(s) value is honoured; anything else falls back to the
 * local preview default, and `main()` says so out loud rather than silently
 * probing the wrong host.
 */
export function resolveBaseUrl(raw: string | undefined): string {
  return raw !== undefined && /^https?:\/\//.test(raw) ? raw : DEFAULT_BASE_URL;
}

/** One probe leg: a GET /api/v1/expert-queue with a chosen Origin header. */
interface OriginLeg {
  label: string;
  /** undefined = send no Origin header at all (browser-free / same-origin GET). */
  origin: string | undefined;
  expectStatus: number;
  /** Discriminator asserted on the JSON error body when expectStatus is 403. */
  expectErrorType?: "authentication_error" | "authorization_error";
}

interface LegResult {
  leg: OriginLeg;
  status: number;
  body: unknown;
  /** Set when the request itself failed (no preview listening, DNS, TLS, ...). */
  transportError?: string;
}

/**
 * The four legs, built against a resolved base URL so leg 3's origin tracks
 * `$BASE_URL` instead of assuming port 8788.
 */
export function buildLegs(baseUrl: string): readonly OriginLeg[] {
  return [
    // 1. Control: no Origin at all → the `if (origin)` branch is skipped
    //    entirely. This is the path every existing browser-free §8.A gate
    //    already proves returns 200.
    { label: "no-origin", origin: undefined, expectStatus: 200 },

    // 2. The artifact: what wrangler's production `routes` simulation makes the
    //    Worker observe for a browser-issued request (No-Smoke/iwo-dbos-stack#46).
    //    Matches neither allowed origin (both https) nor the `http://localhost:`
    //    escape hatch (auth-middleware.ts:96-98) → 403 from the CORS branch.
    {
      label: "origin-http-ebatt-ai",
      origin: "http://ebatt.ai",
      expectStatus: 403,
      expectErrorType: "authentication_error",
    },

    // 3. The escape hatch `preview:local` relies on (auth-middleware.ts:98).
    //    The origin a browser genuinely on this preview would send.
    { label: "origin-localhost", origin: new URL(baseUrl).origin, expectStatus: 200 },

    // 4. Production shape — equals `tenants.cors_origin` for the `ebatt` tenant
    //    (migrations/0004_multi-tenancy.sql:24, and the src/lib/api/tenant.ts:160
    //    hardcoded fallback, so this leg holds on an unmigrated local D1 too).
    { label: "origin-https-ebatt-ai", origin: "https://ebatt.ai", expectStatus: 200 },
  ];
}

export type Verdict = "CORS-ORIGIN ARTIFACT" | "ROLE GATE" | "INDETERMINATE";

const VERDICT_DETAIL: Record<Verdict, string> = {
  "CORS-ORIGIN ARTIFACT": "harness layer — fix the preview start",
  "ROLE GATE": "product layer — fix authz or the seed",
  INDETERMINATE:
    "no 403 observed, or unparseable body — do NOT proceed to Sprint 2",
};

/**
 * Classify the layer that produced a 403, from the response envelope alone.
 * `authentication_error` can only come from the CORS branch on this route
 * (auth-middleware.ts:99-105 → expert-queue/route.ts:71-76); an
 * `authorization_error` can only come from requireExpertOrSuperAdmin
 * (expert-queue/route.ts:78-85). Mutually exclusive, so there is no ambiguous
 * verdict — except when the body is missing or unparseable, which is reported
 * honestly as INDETERMINATE rather than guessed at.
 */
export function classifyVerdict(body: unknown): Verdict {
  const type = (body as { error?: { type?: string } } | null | undefined)?.error
    ?.type;
  if (type === "authentication_error") return "CORS-ORIGIN ARTIFACT";
  if (type === "authorization_error") return "ROLE GATE";
  return "INDETERMINATE";
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

interface QueueEntry {
  request?: { id?: string };
}
function inProgressOf(body: unknown): QueueEntry[] {
  return (
    (body as { result?: { inProgressByMe?: QueueEntry[] } })?.result
      ?.inProgressByMe ?? []
  );
}
function errorType(body: unknown): string | undefined {
  return (body as { error?: { type?: string } })?.error?.type;
}

async function runLeg(baseUrl: string, leg: OriginLeg): Promise<LegResult> {
  const headers: Record<string, string> = { cookie: COOKIE };
  if (leg.origin !== undefined) headers.Origin = leg.origin;

  try {
    // #557: bounded. Read-only GET, but retries stays at the SPEC §4.3 default
    // of 0 — this probe's whole job is to discriminate authz verdicts, and a
    // silent retry would blur a preview stall into one of those verdicts.
    const res = await probeFetch(
      `${baseUrl}${QUEUE_PATH}`,
      { headers },
      { label: "§8.A expert-authz Origin discriminator" },
    );
    let body: unknown = null;
    try {
      body = JSON.parse(res.text);
    } catch {
      /* non-JSON body is fine for assertions; classifyVerdict reports it */
    }
    return { leg, status: res.status, body };
  } catch (error) {
    // No preview listening on $BASE_URL is the common case here. Degrade to a
    // reported failure rather than an unhandled rejection, so the verdict line
    // still prints and the exit code is a clean 1.
    return {
      leg,
      status: 0,
      body: null,
      transportError: error instanceof Error ? error.message : String(error),
    };
  }
}

async function main(): Promise<void> {
  const raw = process.env.BASE_URL;
  const baseUrl = resolveBaseUrl(raw);
  if (raw !== undefined && raw !== baseUrl) {
    console.warn(
      `[EBATT-355] ignoring BASE_URL=${JSON.stringify(raw)} (not an absolute ` +
        `http(s) URL); using ${baseUrl}`,
    );
  }
  console.log(
    `[EBATT-355] expert-authz Origin discriminator against ${baseUrl}`,
  );

  const results: LegResult[] = [];
  for (const leg of buildLegs(baseUrl)) {
    // Sequential, not parallel: the legs share one D1 and the log order is the
    // artifact a human reads.
    results.push(await runLeg(baseUrl, leg));
  }

  for (const r of results) {
    const origin = r.leg.origin ?? "<none>";
    const detail = r.transportError
      ? `request failed: ${r.transportError}`
      : `got ${r.status} ${JSON.stringify(r.body)}`;
    check(
      `${r.leg.label} (Origin: ${origin}) → ${r.leg.expectStatus}`,
      r.status === r.leg.expectStatus,
      detail,
    );
    if (r.leg.expectErrorType !== undefined) {
      check(
        `${r.leg.label} → error.type is ${r.leg.expectErrorType}`,
        errorType(r.body) === r.leg.expectErrorType,
        `error.type=${JSON.stringify(errorType(r.body))} ${detail}`,
      );
    }
  }

  // Leg 1 only: proves the seeded expert role is honoured AND the fixture is
  // visible. Requires a FRESH seed — see the prereqs in the header.
  //
  // Only evaluated when the control leg actually returned 200. `inProgressOf`
  // defaults to [] on a null body, so running these against a failed request
  // would print a PASS for "is an array" that asserts nothing — a claim with no
  // effect behind it. The control leg's own failure is already counted above.
  const control = results[0];
  if (control.status === 200) {
    const inProgress = inProgressOf(control.body);
    check(
      "no-origin → result.inProgressByMe is an array",
      Array.isArray(inProgress),
      `got ${JSON.stringify(control.body)}`,
    );
    check(
      "no-origin → seeded in-progress request visible",
      inProgress.some((e) => e.request?.id === FIXTURE.requestId),
      `ids=${JSON.stringify(inProgress.map((e) => e.request?.id))} ` +
        `(re-run scripts/seed-expert-reply-e2e.ts — a prior reply POST consumes the fixture)`,
    );
  } else {
    console.log(
      "SKIP  no-origin seed-visibility checks — control leg did not return 200",
    );
  }

  // The load-bearing output. Classified from the leg that actually 403'd, so a
  // 403 arriving on an unexpected leg is still attributed to a layer.
  const forbidden = results.find((r) => r.status === 403);
  const verdict: Verdict = forbidden
    ? classifyVerdict(forbidden.body)
    : "INDETERMINATE";
  console.log(
    `\n[EBATT-355] VERDICT: ${verdict} (${VERDICT_DETAIL[verdict]})`,
  );
  console.log(
    `[EBATT-355] 403 leg: ${forbidden?.leg.label ?? "<none observed>"}`,
  );
  // Raw body so a human can adjudicate an INDETERMINATE without re-running.
  console.log(
    `[EBATT-355] 403 body: ${JSON.stringify(forbidden?.body ?? null)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[EBATT-355] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[EBATT-355] all Origin discriminator assertions passed.");
}

// Run the probe only when invoked directly (tsx), NOT when the parity test
// imports classifyVerdict — importing must never hit the network. Same idiom
// as scripts/seed-expert-reply-e2e.ts:376.
if (
  process.argv[1] &&
  /verify-expert-authz-origin(\.ts)?$/.test(process.argv[1])
) {
  void main();
}
