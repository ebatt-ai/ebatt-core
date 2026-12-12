/**
 * EBATT-498 §8.A Runtime Acceptance — `/projects/[id]` after Sprint 2 collapsed
 * its seven project-scoped D1 reads from seven serial awaits into one
 * `Promise.all` round. Proven on a REAL Workers preview, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. The unit suite
 * (`src/__tests__/app/project-page-parallel-reads.test.ts`) mocks D1,
 * `next/headers` and the Workers runtime entirely. It can prove the seven calls
 * now overlap, and it can prove each kept its fallback — but it cannot see the
 * page assembled on workerd, and it cannot see a latency. That is the
 * drawings-500 class (`.claude/rules/quality-gates.md:32`): a route that passes
 * every mock and 500s at the edge. RA-2a is the leg that trips if the
 * parallelisation broke the render; RA-2c is the leg that trips if a read
 * hoisted above the ownership gate at `page.tsx:64-67` either DISCLOSES the
 * owner's project to a non-owner or throws and replaces the not-found surface.
 * It does NOT see a hoisted read that succeeds silently and still lets
 * `notFound()` render — `project-page-parallel-reads.test.ts` T6 is what proves
 * no project-scoped read runs at all for a non-owner.
 *
 * LEG NAMING IS LOAD-BEARING. Legs are printed `RA-2a` / `RA-2b` / `RA-2c` and
 * `check()` emits `PASS  ` / `FAIL  ` with exactly TWO spaces, because
 * `scripts/ra-floor-guard.sh:51` counts legs with `grep -cE 'PASS  RA-'`. Any
 * other label or spacing makes the leg invisible to the floor, which is the one
 * guard that catches a probe being deleted or unregistered (ebatt#876). Adding
 * legs only raises the floor, which `ra-floor-guard.sh:16` states is always
 * fine, so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. An absent `E2E_SESSION_COOKIE` / `E2E_PROJECT_ID` /
 * `E2E_NONOWNER_SESSION` means the CI wiring broke, not that there is nothing
 * to assert: the shared seed step exports all three to `$GITHUB_ENV`. A missing
 * one is reported as a FAILED leg and exits 1, so the leg is still counted
 * rather than silently vanishing from the floor (SPEC §8.A).
 *
 * FIXTURE. All three env vars come from `scripts/seed-runtime-acceptance-e2e.ts`
 * (`:504`, `:506`, `:516`) and hold RAW values — this probe builds the
 * `ebatt_session=<value>` header itself. `E2E_PROJECT_ID` is a `project_contexts`
 * row named 'E2E Runtime Acceptance' (`:302`) owned by the fixture user.
 *
 * Read-only: three GETs against an auth-gated page. Nothing is persisted.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity + project
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_PROJECT_ID=<uuid> E2E_NONOWNER_SESSION=<token> \
 *          npx tsx scripts/verify-ebatt-498-project-page-runtime.ts
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const PROJECT_ID = process.env.E2E_PROJECT_ID ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";

/** `project_contexts.project_name` seeded at seed-runtime-acceptance-e2e.ts:302. */
const EXPECTED_PROJECT_NAME = "E2E Runtime Acceptance";

/**
 * Next's built-in not-found body, which `notFound()` renders for a non-owner.
 *
 * RA-2c asserts this STRING rather than a 404 STATUS, and that is a deliberate,
 * measured choice. On this opennextjs-cloudflare preview `notFound()` serves the
 * not-found page with HTTP **200**, verified by the EBATT-498 Sprint 2 Builder
 * against the PRE-CHANGE tree — i.e. it is a pre-existing characteristic of the
 * runtime, not something the parallelisation introduced. Asserting `status !==
 * 200` would therefore have failed identically before and after the change and
 * told us nothing about this sprint.
 *
 * Asserting the absence of the owner's project name alone would be too weak — a
 * 500 error page also lacks it. Requiring BOTH (no owner content AND the
 * not-found surface) is what keeps the leg meaningful at the edge while staying
 * honest about the status code: it catches a hoisted read that discloses owner
 * content, and one that throws and replaces the not-found page with a 500. A
 * hoisted read that succeeds silently renders the identical not-found body and
 * is invisible to this leg; T6 in the unit suite covers that case.
 */
const NOT_FOUND_MARKER = "This page could not be found.";

/** Samples taken by RA-2b; the first is discarded as cold-start. */
const LATENCY_SAMPLES = 9;

/**
 * PROVISIONAL — SPEC §7 step 4 forbids inventing this constant before a
 * measurement exists, so here is exactly which measurement produced it.
 *
 * EBATT-498 Sprint 2, Builder dispatch, local `npm run preview:local` against
 * the seeded local D1 fixture, 9 samples per run with the first discarded
 * (n=8). POST-CHANGE runs measured p90 = 96.7 ms and 62.1 ms. 500 ms is that
 * worst observed p90 with ~5x headroom for a slower machine.
 *
 * TWO THINGS THIS NUMBER IS NOT. It is not a production number — local D1 is an
 * in-process SQLite file with no network round-trip. And it is not evidence of
 * an improvement: the same harness measured the PRE-CHANGE tree FASTER (median
 * 40.3/42.9 ms vs 57.8/52.8 ms after). See
 * `docs/plans/EBATT-498-implementation-plan.md` §19a for both runs and the
 * honest reading of them.
 *
 * It gates NOTHING in CI by design: the workflow step sets
 * `PERF_ASSERTIONS: "off"` (plan §16.3), so on a shared GitHub runner RA-2b
 * only prints. The assertion fires for a developer running the probe locally.
 */
const PROJECT_PAGE_TTFB_BUDGET_MS = 500;

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** First 300 chars of a body — enough to see a D1 error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

const PROJECT_URL = `${BASE_URL}/projects/${PROJECT_ID}`;

/**
 * One timed GET. `probeFetch` returns `{status, headers, text, bytes}` and no
 * duration (`scripts/lib/probe-fetch.ts:14-32`), so the call is timed here.
 *
 * IMPORTANT, and the reason this is not called "TTFB" anywhere in this file:
 * `probeFetch` buffers the FULL body before returning, so `ms` is TOTAL
 * RESPONSE TIME (time-to-first-byte PLUS body transfer). SPEC §1.2 and §7 call
 * it TTFB; that label would overstate what is measured. Report it as
 * "total response time (TTFB + body)".
 */
async function getProjectPage(
  cookie: string,
  label: string,
): Promise<{ status: number; text: string; ms: number }> {
  const t0 = performance.now();
  const res = await probeFetch(
    PROJECT_URL,
    { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${cookie}` } },
    { label, retries: 0 },
  );
  const ms = performance.now() - t0;
  return { status: res.status, text: res.text, ms };
}

/**
 * Nearest-rank percentile over an already-sorted ascending sample.
 *
 * READ THE PRINTED "p90" WITH THIS IN MIND. At the n=8 this probe actually uses
 * (LATENCY_SAMPLES=9, cold start discarded), the nearest rank for 0.9 is
 * ceil(0.9 * 8) = 8 — the last element. "p90" here is therefore the MAXIMUM warm
 * sample, not an interpolated 90th percentile, which is why the printed p90 and
 * max are always identical. Treat it as "worst warm sample"; raise
 * LATENCY_SAMPLES if a genuine p90 is ever needed.
 */
function percentile(sortedAsc: number[], fraction: number): number {
  const rank = Math.max(1, Math.ceil(fraction * sortedAsc.length));
  return sortedAsc[rank - 1];
}

function median(sortedAsc: number[]): number {
  const mid = Math.floor(sortedAsc.length / 2);
  return sortedAsc.length % 2 === 0
    ? (sortedAsc[mid - 1] + sortedAsc[mid]) / 2
    : sortedAsc[mid];
}

function ms(value: number): string {
  return `${value.toFixed(1)} ms`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-498 runtime acceptance against ${BASE_URL}`);

  const missing = [
    SESSION ? "" : "E2E_SESSION_COOKIE",
    PROJECT_ID ? "" : "E2E_PROJECT_ID",
    NONOWNER ? "" : "E2E_NONOWNER_SESSION",
  ].filter(Boolean);

  if (missing.length > 0) {
    // A missing fixture var is a broken harness, not an absent requirement.
    // Emit every leg as a failure so the floor still sees them, then exit 1.
    const detail =
      `${missing.join(", ")} unset — run scripts/seed-runtime-acceptance-e2e.ts ` +
      "and export what it prints. This probe never skips (SPEC §8.A).";
    check("RA-2a project page returns 200 with the project name, not 500", false, detail);
    check("RA-2b project page total response time (TTFB + body) measured", false, detail);
    check(
      "RA-2c project page denies a non-owner (not-found surface, no owner content)",
      false,
      detail,
    );
  } else {
    // RA-2a — CORRECTNESS. The leg that must never be allowed to go soft. A
    // parallelisation bug — a dropped await, a fallback that stopped firing, a
    // Promise.all rejection that now escapes — surfaces here as a 500 or as a
    // page missing its own project name. This is a NO-REGRESSION leg: green
    // before and after the change. It is NOT evidence that the reads were
    // parallelised; unit test T1 is that evidence.
    const owner = await getProjectPage(SESSION, "§8.A EBATT-498 RA-2a owner");
    check(
      "RA-2a project page returns 200 with the project name, not 500",
      owner.status === 200 && owner.text.includes(EXPECTED_PROJECT_NAME),
      `got ${owner.status}, body contains name: ${owner.text.includes(EXPECTED_PROJECT_NAME)} — ${slice(owner.text)}`,
    );

    // RA-2b — MEASUREMENT. Printed unconditionally so SPEC §7's before/after
    // comparison can be read straight out of the CI log.
    const samples: number[] = [];
    for (let i = 0; i < LATENCY_SAMPLES; i += 1) {
      const sample = await getProjectPage(SESSION, `§8.A EBATT-498 RA-2b #${i + 1}`);
      samples.push(sample.ms);
    }
    // Discard the first as cold-start (the Worker's first isolate spin-up and
    // D1 connection dominate it and are not what this change affects).
    const warm = samples.slice(1).sort((a, b) => a - b);
    const med = median(warm);
    const p90 = percentile(warm, 0.9);
    console.log(
      `[§8.A] RA-2b /projects/{id} total response time (TTFB + body), ` +
        `n=${warm.length} warm samples (1 cold-start discarded): ` +
        `median ${ms(med)}, p90 ${ms(p90)}, min ${ms(warm[0])}, max ${ms(warm[warm.length - 1])}`,
    );
    if (process.env.PERF_ASSERTIONS === "off") {
      // Plan §16.3: the CI step sets this. Gate CI on correctness (RA-2a/RA-2c),
      // report latency — rather than gate CI on shared-runner timing.
      check(
        "RA-2b project page total response time (TTFB + body) measured",
        true,
        "",
      );
    } else {
      check(
        "RA-2b project page total response time (TTFB + body) measured",
        med < PROJECT_PAGE_TTFB_BUDGET_MS,
        `median ${ms(med)} >= provisional budget ${PROJECT_PAGE_TTFB_BUDGET_MS} ms`,
      );
    }

    // RA-2c — the ownership gate still denies. getProjectContext(db, id, userId)
    // filters by user, so a non-owner gets null → notFound(). This leg catches a
    // hoisted read that DISCLOSES owner content or throws away the not-found
    // surface; a silent hoist is T6's job, not this leg's. See NOT_FOUND_MARKER
    // for why the assertion is on the body, not the status.
    const nonOwner = await getProjectPage(NONOWNER, "§8.A EBATT-498 RA-2c non-owner");
    const disclosed = nonOwner.text.includes(EXPECTED_PROJECT_NAME);
    const isNotFound = nonOwner.text.includes(NOT_FOUND_MARKER);
    check(
      "RA-2c project page denies a non-owner (not-found surface, no owner content)",
      isNotFound && !disclosed,
      `got status ${nonOwner.status}, not-found surface: ${isNotFound}, ` +
        `discloses owner's project name: ${disclosed} — ${slice(nonOwner.text)}`,
    );
    console.log(
      `[§8.A] RA-2c non-owner response status was ${nonOwner.status} ` +
        "(notFound() serves the not-found page with 200 on this runtime — " +
        "pre-existing, observed on the pre-change tree too; see NOT_FOUND_MARKER)",
    );
  }

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-498 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip: exit 0
  // here would report a gate that asserted nothing.
  console.error(
    `[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`,
  );
  process.exit(1);
});
