/**
 * EBATT-354 Sprint 2 — the A2 "affordance absent after compute" cluster probe.
 *
 * Replays all eight cluster rows (EBATT-347 registry failureNo 11, 15, 16, 17, 18,
 * 19, 21, 26) against a real Workers preview and emits one `DiagnosticReport` per
 * row, so Sprint 3 can write a PER-ROW cause table instead of assuming the eight
 * rows share one upstream regression (spec §1.1, §2.5).
 *
 * REPORTS, DOES NOT GATE. An affordance that never appears is the EXPECTED
 * observation, not a test failure — that is the whole symptom under investigation.
 * The only assertion below is that the probe captured something: a navigation that
 * throws means the capture itself failed. This mirrors the reports-not-gates
 * contract in `scripts/rebaseline-runtime-matrix.ts:11-13`.
 *
 * INVISIBLE TO THE CLASSIFIER. `scripts/rebaseline-runtime-registry.ts` lists 26
 * rows and the matrix joins results to them on the `(specFile, testTag)` PAIR.
 * This file's basename appears in no registry row and `[A2-R…]` is no registry
 * tag, so both predicates fail and the 26-row summary is unchanged.
 *
 * SOLE CONSUMER OF THE SPRINT-1 FIXTURE. `test` is imported from
 * `./fixtures/runtime-diagnostics.fixture`, NOT from `@playwright/test` — that
 * import IS the opt-in mechanism that attaches the console/pageerror/response/
 * requestfailed recorder. `expect` is re-exported from the same module.
 *
 * DELIBERATE NARROWINGS — Sprint 3 must not over-read the evidence:
 *   D2  Each row is mirrored only UP TO the awaited affordance. The owning tests
 *       continue past it (click the chip, assert a PATCH body); those steps are
 *       unreachable by definition when the affordance never appears. Payloads for
 *       post-affordance routes are trimmed — the exhaustive list of what was
 *       trimmed is in `./fixtures/ebatt-354-probe-payloads`.
 *   D4  Absence is observed after 30s, NOT the owning tests' 60-120s waits.
 *   R4  `verdictFor`'s regex includes `auth/check`, so a stubbed-auth row can be
 *       labelled `compute-non-2xx` even when no compute call reached the server.
 *       Read each report's raw `events` array, not the reduced verdict.
 *
 * DO NOT run this in an iwo-dbos dispatch. Standing up the preview requires an
 * opennext build that exceeds the per-agent dispatch window and false-halted the
 * EBATT-269 Sprint-4 tester with `DBOSMaxStepRetriesExceeded` (#333,
 * `.github/workflows/e2e-runtime-acceptance.yml:3-14`, spec §7). The only
 * permitted in-dispatch invocation is `--list` with `E2E_PREVIEW_BASE_URL` set,
 * which omits `webServer` and starts no server.
 */
import type { Locator } from "@playwright/test";

import { test, expect } from "./fixtures/runtime-diagnostics.fixture";
import {
  PROBE_ACTION_TIMEOUT_MS,
  PROBE_ROWS,
  mark,
  messageOf,
} from "./fixtures/ebatt-354-probe-rows";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-329/335/ieee485-323 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. Rows 17, 21 and 26 mirror authenticated owning tests.";

/** What the bounded affordance wait observed. */
interface AffordanceObservation {
  visible: boolean;
  /** The caught rejection's message, or `null` when the wait succeeded. */
  waitError: string | null;
}

/**
 * Did the affordance become visible inside the bounded wait?
 *
 * Absence is the observation this probe exists to record, so the rejection is
 * caught and reported rather than rethrown — the bound is not a failure mode.
 *
 * The message is RETURNED, never discarded: `waitFor` rejects for at least three
 * materially different reasons — a genuine 30s timeout, a strict-mode violation
 * (see the `.first()` note at the call site), and an element that detached
 * mid-wait. Collapsing all three to `visible=false` would let a probe-side fault
 * masquerade as the very absence this spec exists to characterize.
 */
async function appeared(locator: Locator): Promise<AffordanceObservation> {
  try {
    await locator.waitFor({
      state: "visible",
      timeout: PROBE_ACTION_TIMEOUT_MS,
    });
    return { visible: true, waitError: null };
  } catch (error) {
    return { visible: false, waitError: messageOf(error) };
  }
}

// DECLARATION-TIME SKIP, NOT IN-BODY. An in-body `test.skip(cond, reason)` runs
// AFTER the Sprint-1 `{ auto: true }` recorder fixture has set up, and that
// fixture flushes its report in teardown unconditionally — so a skipped probe
// would write a report with `events: []`, which spec §8.A A1 defines as a FAILED
// acceptance ("indistinguishable from not attaching"). This is reachable, not
// theoretical: the DEFAULT playwright.config.ts also collects this file
// (`testDir: './e2e'`, `testMatch: ['**/*.spec.ts', …]`) with neither env var
// set, so all eight rows would land eight empty reports in
// e2e-results/runtime-diagnostics/.
//
// A file-scope `test.skip(condition, description)` instead pushes a STATIC
// annotation onto the file suite (playwright/lib/common/testType.js `_modifier`),
// and the worker returns at `if (this._isStopped || isSkipped) { … return; }`
// BEFORE the "Before Hooks" stage that resolves fixtures
// (playwright/lib/worker/workerMain.js) — so nothing attaches and nothing is
// written. Statically skipped tests remain fully declared, so `--list` still
// reports all eight byte-exact titles.
test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);

for (const row of PROBE_ROWS) {
  // Same reasoning, per row: rows 17/21/26 need a seeded cookie, and the runtime
  // job skips them when its seed step exports no E2E_SESSION_COOKIE. The
  // condition is per-row, so it needs a suite of its own to hang the static
  // annotation on — an ANONYMOUS `test.describe(callback)`, which contributes no
  // title component: `Suite.titlePath()` pushes `this.title` only
  // `if (this.title || this._type !== "describe")`
  // (playwright/lib/common/test.js). Verified against `--list`, not assumed.
  test.describe(() => {
    test.skip(row.withSession && !SESSION_COOKIE, AUTH_SKIP_REASON);

    test(row.title, async ({ page, context, baseURL }) => {
      // playwright.preview.config.ts declares no top-level `timeout` and no
      // `actionTimeout`. Budget: goto (30s) + the drive + the affordance wait
      // (30s). The drive is a SEQUENTIAL await chain, so the first action that
      // times out rejects the whole chain — the realistic degenerate case ("the
      // page never rendered") therefore costs one 30s action, i.e. 90s total. The
      // 210s ceiling (30 + 5 x 30 + 30, rows 15/16/17/26) is only reachable if
      // every action SUCCEEDS just under its bound, which is not a failure mode.
      // 180s covers the degenerate case with 90s of slack, so the D3 affordance
      // marker is emitted even then; a run that still exceeds it should be read as
      // "the drive exhausted the budget", not "the probe crashed" — teardown
      // flushes the events captured so far either way.
      test.setTimeout(180_000);

      // 1. Session cookie, mirroring the owning test (ebatt-335:115-117).
      if (row.withSession) {
        if (!baseURL) {
          throw new Error("baseURL is required (set by playwright.preview.config.ts)");
        }
        await context.addCookies([
          {
            name: SESSION_CONFIG.COOKIE_NAME,
            value: SESSION_COOKIE!,
            url: baseURL,
          },
        ]);
      }

      // 2. Route stubs — must be registered before navigation (plan D1).
      await row.stub?.(page);

      // 3. Navigate.
      let gotoStatus: number | null = null;
      let gotoError: string | null = null;
      try {
        const resp = await page.goto(row.path, {
          timeout: PROBE_ACTION_TIMEOUT_MS,
        });
        gotoStatus = resp ? resp.status() : null;
      } catch (error) {
        gotoError = messageOf(error);
      }
      // `shouldRecordResponse` skips 2xx non-/api/ URLs, so a 200 HTML document is
      // invisible to the recorder. This marker is the only record of it, and spec
      // §5 test-case 4 ("what document /tools?tab=battery returned") needs it.
      await mark(
        page,
        `row=${row.failureNo} goto status=${gotoStatus ?? "null"} ` +
          `error=${gotoError ?? "none"} url=${row.path}`,
      );

      // 4. Drive the journey up to the affordance. Rows 11 and 18 are EXPECTED to
      //    throw here (the `Get recommendations` button stays disabled) — that
      //    error text is the evidence, so it is recorded, not raised.
      if (row.drive) {
        try {
          await row.drive(page);
        } catch (error) {
          await mark(page, `row=${row.failureNo} drive error=${messageOf(error)}`);
        }
      }

      // 5. Bounded affordance wait + DOM presence.
      //
      // `.first()` FOR THE WAIT ONLY. `Locator.waitFor` is strict — it calls
      // `waitForSelector({ selector, strict: true, … })`
      // (playwright-core/lib/client/locator.js) — so a locator matching more than
      // one element REJECTS with a strict-mode violation instead of resolving.
      // Row 11's affordance renders TWICE by design (its owning test asserts
      // `toHaveCount(2)`, ebatt-305-dc-configurator.runtime.spec.ts:209, one of the
      // few non-strict matchers), so an unfiltered wait would record the pill
      // APPEARING as `visible=false` — an absence — in the one row where "did it
      // appear" is the §8.A A2 discriminator. `.first()` is applied here rather
      // than inside `row.locate` on purpose: `count()` below must stay UNFILTERED
      // so the multiplicity signal (`domCount=2`) survives into the artifact.
      const locator = row.locate(page);
      const { visible, waitError } = await appeared(locator.first());
      const domCount = await locator.count().catch(() => -1);
      await mark(
        page,
        `row=${row.failureNo} affordance visible=${visible} domCount=${domCount} ` +
          `waitError=${waitError ?? "none"}`,
      );

      // The sole gate: the capture itself must have worked. A page that never
      // loaded yields no evidence, which is a probe failure rather than a finding.
      expect(
        gotoError,
        `navigation to ${row.path} threw — the probe captured no page`,
      ).toBeNull();
    });
  });
}
