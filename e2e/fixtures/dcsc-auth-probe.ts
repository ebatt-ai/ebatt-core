/**
 * EBATT-368 Sprint 5 — auth-probe instrumentation for the DCSC gate rows.
 *
 * Registry rows 11 (`ebatt-305-dc-configurator.runtime.spec.ts [S6-3]`) and 18
 * (`ebatt-330-dcsc-persistence.runtime.spec.ts [§8.A #2]`) fail with the gate
 * closed on the `s.auth !== "authenticated"` disjunct — Sprint 3's
 * `readDcscGateState` already named that verdict, and Sprint 4's fast-fail
 * assertion already names it in 10 s instead of 120 s. What NO artifact to date
 * answers is the next question down: **what did DCSC's `useAuthCheck` actually
 * receive, and how many times?**
 *
 * The evidence is currently self-contradictory (Sprint 5 plan §2.4). On run
 * 30427540956 the page's ARIA snapshot shows the header rendering
 * `"Account menu for e2e@example.com"` — a string supplied by nothing but the
 * `**\/api/auth/check` stub, so the stub matched and was consumed — while the
 * DCSC right panel on the SAME page simultaneously shows the anonymous sign-in
 * CTA. Two components, one stubbed 200, byte-identical fetches
 * (`useAdminAuth.ts:36`, `useAuthCheck.ts:50-53`), opposite conclusions. Read
 * against `useAuthCheck.ts` only two paths reach `"unauthenticated"` — a good
 * body classified as anonymous (`:60-61`), or three rejected probes failing
 * closed (`:115`) — and the recorded event stream (two 200s, zero
 * `requestfailed`) contradicts both.
 *
 * The most probable resolution is that the diagnostics recorder is lossy for
 * repeated identical URLs (`runtime-diagnostics.ts:109-112`), which would hide
 * the retry path's extra requests. That is a hypothesis about the INSTRUMENT,
 * not the product — which is exactly why this module counts requests inside the
 * route handler itself rather than trusting the recorder.
 *
 * House rule this module observes (`dcsc-gate-state.ts` header, `auth-redirect.ts:19`):
 * the only `@playwright/test` import here is `import type`, which erases at
 * compile time. A VALUE import would break vitest collection for anything that
 * transitively imports this file.
 */
import type { Page } from "@playwright/test"; // type-only ⇒ erased; safe under vitest (node)

/**
 * The BYTE-IDENTICAL body both specs have always fulfilled `/api/auth/check`
 * with, extracted so the counting handler cannot drift from it.
 *
 * Changing this payload would measure the change instead of the defect
 * (Sprint 5 plan §4 Phase 1) — the counter is only interpretable while the
 * response stays exactly what the failing runs served. The same literal shape is
 * pinned against `useAuthCheck` without a browser in
 * `src/__tests__/hooks/dcsc-gate-regression.test.ts`.
 */
export const AUTH_OK_BODY = JSON.stringify({
  authenticated: true,
  user: { id: "e2e-user", email: "e2e@example.com", role: "user" },
});

/** What the instrumentation observed. Read at FAILURE time, never at setup. */
export interface AuthProbeLog {
  /** Times the route handler fulfilled `**\/api/auth/check`. */
  served: number;
  /** `requestfailed` events whose URL contains `/api/auth/check`. */
  failed: number;
  /** ms from install to the first fulfil; `null` if it never fired. */
  firstServedAt: number | null;
  /**
   * Whether a Service Worker CONTROLLED the page at failure time — the
   * discriminator the counter alone cannot supply (see the `served == 1` row
   * below, and Sprint 6 plan §2.3/§2.4).
   *
   * Three distinguishable states, deliberately:
   * - `undefined` — never attempted (no `page` was handed to
   *   `withAuthProbeDiagnostics`, e.g. under vitest). The summary line then
   *   stays byte-identical to Sprint 5's, so old artifacts remain comparable.
   * - `null` — attempted and could not be read (evaluate threw, or the page was
   *   already closing). Reported as `swControlled=unknown`.
   * - `boolean` — measured. Under Sprint 6's `serviceWorkers: "block"` this must
   *   be `false`; a `true` means the block did NOT take effect.
   */
  swControlled?: boolean | null;
}

/**
 * Registers the auth stub as a counting handler and taps `requestfailed` for
 * the same URL. Call BEFORE the first `page.goto` — the probe fires on mount.
 *
 * The returned counter is authoritative because it is incremented inside the
 * handler that fulfils the request, so it cannot be deduplicated away the way
 * the diagnostics recorder can.
 *
 * READ IT AS `served = 1 (header) + DCSC's probes`. The route registered below
 * is page-wide, and the page's header contributes a FIXED +1 that is a property
 * of the code, not of the run:
 *
 * - `src/app/layout.tsx:110` renders `<Header />` on every route, and it is the
 *   app's ONLY layout (`find src/app -name layout.tsx` returns one file);
 *   `CosmicHeader.tsx:65` / `LegacyHeader.tsx:13` — the two branches of
 *   `Header.tsx` — each call `useAdminAuth`, so the flag does not change the
 *   count.
 * - `src/hooks/useAdminAuth.ts:47` fetches `/api/auth/check` once per pathname
 *   inside `useEffect(…, [pathname])` and has no retry branch: exactly one probe
 *   per pathname per mount.
 * - Each instrumented test navigates exactly once (`ebatt-305:181`;
 *   `ebatt-330:111`, in the shared `driveToRecommendation`), so the header
 *   mounts once.
 * - The only other `/api/auth/check` caller mounted here, `FeedbackPanel.tsx:74-75`,
 *   is gated `if (!isOpen) return;` and neither test opens the panel ⇒ +0.
 *
 * DCSC adds 0..3 on top of that baseline: `useDcConfiguratorState.ts:76` calls
 * `useAuthCheck`, which issues one probe plus at most two `RETRY_DELAYS_MS`
 * retries, taken only when a probe returns no answer.
 *
 * So the readings select Sprint 6's branch (plan §4 Phase 1) and partition the
 * outcome space as:
 *
 * | reading | conclusion |
 * |---|---|
 * | `served == 0` | Not even the header's fixed probe was fulfilled ⇒ the route never matched, or the page never loaded. The INSTRUMENT is broken; read nothing else until it is fixed. |
 * | `served == 1` | AMBIGUOUS before Sprint 6 — see the note below. From Sprint 6 on: the header's probe alone ⇒ DCSC issued ZERO probes. Mount/effect defect. |
 * | `served == 2 && failed == 0` | Header + exactly one DCSC probe, which received this good body and still settled unauthenticated. Product defect, path (a). |
 * | `served >= 3` | DCSC probed ≥2 ⇒ the retry path ran, so its probes returned no-answer despite this fulfil. Transport/harness defect, path (b). |
 * | `failed > 0` | Names the rejection directly. |
 *
 * Corrected against the table Sprint 5 first shipped, which omitted the header's
 * +1 and so transposed `served == 1` and `served == 2` (its `served == 2` row
 * also read "the header consumed BOTH", impossible for a hook that fetches
 * once). The recorder's two 200s on run 30427540956 (plan §2.4) are consistent
 * with `served == 2` under this key — header plus one DCSC probe, i.e. path (a)
 * — but that recorder is the lossy instrument this counter exists to replace,
 * so it is a cross-check, not a verdict.
 *
 * SPRINT 6 CORRECTION — the `served == 1` row had a blind spot, and the answer
 * lived inside it. A DCSC probe that IS issued but is answered by the
 * application's own Service Worker increments nothing here: `served` counts only
 * this handler's fulfils, and `requestfailed` does not fire for a request the SW
 * served successfully. `public/sw.js:56-57` intercepts every same-origin GET
 * under `/api/` and `:101-103` re-issues it with the SW's own `fetch`, which
 * `page.route` does not intercept. So on any run BEFORE Sprint 6,
 * `served == 1, failed == 0` is equally consistent with:
 *   (i)  DCSC issued zero probes (a mount/effect defect), and
 *   (ii) DCSC issued a probe that the Service Worker answered from its own
 *        scope, so it never reached this handler and hit the REAL route —
 *        which returns 200 `{authenticated:false}` for an anonymous caller
 *        (`src/app/api/auth/check/route.ts:58-66`) and pins the gate closed.
 * The counter alone cannot separate them; do not read `served == 1` as (i) on a
 * pre-Sprint-6 artifact.
 *
 * From Sprint 6 onward `playwright.preview.config.ts` sets
 * `serviceWorkers: "block"`, which eliminates branch (ii), so `served == 1` does
 * mean a mount/effect defect again. `swControlled` (below) is what EVIDENCES
 * that the block took effect on any given run rather than assuming it — if it
 * reads `true`, the block did not apply and this row is ambiguous once more.
 *
 * Observer-effect caveat, stated up front: installing a JS closure per request
 * is not free and MAY perturb the timing under test. If rows 11/18 flip green
 * because of it, that is a timing-sensitive harness defect to report — not a fix
 * to claim (plan FB2).
 */
export async function installAuthCheckCounter(page: Page): Promise<AuthProbeLog> {
  const log: AuthProbeLog = { served: 0, failed: 0, firstServedAt: null };
  const installedAt = Date.now();

  await page.route("**/api/auth/check", (route) => {
    log.served += 1;
    if (log.firstServedAt === null) log.firstServedAt = Date.now() - installedAt;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: AUTH_OK_BODY,
    });
  });

  // A route that this handler fulfils cannot also emit `requestfailed`, so a
  // non-zero count here means a probe never reached the handler at all — which
  // the served counter alone cannot distinguish from "never issued".
  page.on("requestfailed", (request) => {
    if (request.url().includes("/api/auth/check")) log.failed += 1;
  });

  return log;
}

/**
 * The one line Sprint 6 reads off the failure.
 *
 * `swControlled` is appended ONLY when the observation was attempted, so a log
 * without it renders byte-identically to Sprint 5's line and artifacts from the
 * two sprints stay directly comparable. `null` (attempted, unreadable) is
 * reported as `unknown` rather than being silently indistinguishable from
 * `false` — "we could not tell" and "no SW controlled the page" are different
 * findings and the second one is the claim Sprint 6 has to earn.
 */
export function authProbeSummary(log: AuthProbeLog): string {
  const base =
    `authCheckServed=${log.served} authCheckFailed=${log.failed} ` +
    `firstServedAt=${log.firstServedAt ?? "never"}`;
  if (log.swControlled === undefined) return base;
  return `${base} swControlled=${log.swControlled ?? "unknown"}`;
}

/** Upper bound on the failure-time SW read (ms). */
const SW_READ_TIMEOUT_MS = 2_000;

/**
 * Whether a Service Worker controlled the page, read at FAILURE time.
 *
 * `navigator.serviceWorker.controller` is non-null exactly when the page is
 * under SW control — which is the state that makes `page.route` bypassable
 * (`public/sw.js:41` `clients.claim()`).
 *
 * Bounded AND swallowed, both deliberately: a diagnostic must never replace the
 * assertion failure it is describing. The evaluate is raced against a timer so a
 * hung or navigating page cannot stall the report, its rejection is absorbed so
 * losing that race cannot surface as an unhandled rejection, and every failure
 * path yields `null` (reported as `unknown`) rather than throwing.
 */
async function readSwControlled(page: Page): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = page
      .evaluate(
        () =>
          "serviceWorker" in navigator &&
          navigator.serviceWorker.controller !== null,
      )
      .catch(() => null);
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), SW_READ_TIMEOUT_MS);
    });
    return await Promise.race([read, timeout]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Runs `assertions` and, if they fail, rethrows with the probe counts prefixed
 * so they reach the report's error message. That message reaches BOTH artifacts
 * in the downloaded `runtime-results` tree: the `# Error details` block of
 * `error-context.md` (`playwright/lib/errorContext.js:44-64` builds that block
 * from `error.message`, beside the page snapshot it already attaches) and
 * `results.json` → `suites[].specs[].tests[].results[].errors[]`.
 *
 * Why a wrapper rather than folding the numbers into `expect(locator, message)`:
 * that message argument is built EAGERLY, at the call site, so it would snapshot
 * the counter BEFORE the assertion's 10 s wait — before `useAuthCheck`'s
 * 250 ms/750 ms retries could land — and would report `served=1` regardless of
 * what actually happened. Reading at failure time is the entire measurement.
 *
 * The wrapped assertions, their messages and their timeouts are unchanged; only
 * the counts are prefixed.
 *
 * When `page` is supplied, the failure path also reads whether a Service Worker
 * had CLAIMED the page at the moment the assertion gave up, and folds it into
 * the same line (Sprint 6 plan §2.3). This exists so Sprint 6's fix cannot be
 * self-certifying: under `serviceWorkers: "block"` this must read
 * `swControlled=false`, and a `true` would mean the block never took effect and
 * the counter's reading is still ambiguous. The parameter is OPTIONAL so the
 * pure-node unit tests over this module keep calling it with two arguments and
 * the summary line stays byte-identical there.
 *
 * The prefix goes on BOTH `message` and `stack`, and the ORIGINAL error object
 * is rethrown rather than a wrapper, for two reasons. Playwright's reporters
 * print `error.stack` when it exists and fall back to `error.message` only when
 * it does not (`formatError`), so prefixing `message` alone would be invisible
 * in the report. And rethrowing the original preserves the matcher error's own
 * fields (`matcherResult`, location, snippet) that a hand-rolled `new Error`
 * would drop — which would degrade the very artifact this exists to enrich.
 */
export async function withAuthProbeDiagnostics<T>(
  log: AuthProbeLog,
  assertions: () => Promise<T>,
  page?: Page,
): Promise<T> {
  try {
    return await assertions();
  } catch (error) {
    // FAILURE time only — never at setup. Reading this at install would report
    // the pre-activation state and would always say `false`, which is exactly
    // the reassuring-but-meaningless constant this observation exists to avoid.
    if (page) log.swControlled = await readSwControlled(page);
    const prefix = authProbeSummary(log);
    if (!(error instanceof Error)) throw new Error(`${prefix}\n${String(error)}`);
    error.message = `${prefix}\n${error.message}`;
    if (typeof error.stack === "string") error.stack = `${prefix}\n${error.stack}`;
    throw error;
  }
}
