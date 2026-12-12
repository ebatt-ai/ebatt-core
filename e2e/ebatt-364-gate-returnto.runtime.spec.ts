/**
 * EBATT-364 §8.A runtime acceptance (Sprint 3, final) — the artifact that
 * converts "the literals look right" into "the conversion path was proven to
 * land on a working calculator on the live Workers edge".
 *
 *   RA-1 (anonymous): an anonymous user who has exhausted the registration gate
 *         is redirected to /auth/signup carrying
 *         returnTo=%2Ftools%2Fieee-485-battery-sizing (NOT the dead
 *         %2Ftools%3Ftab%3Dbattery), and that returnTo resolves to a page that
 *         actually RENDERS the calculator — not the static /tools landing page.
 *
 * Why a runtime spec and not a unit test: every existing unit test mocks
 * shouldGateCalculation to () => false (src/__tests__/hooks/
 * useIEEE485CalculatorState.test.tsx:43-44), so NO unit test exercises this
 * redirect at all. A green vitest run proves absence of collateral damage, not
 * that the fix works. This spec is what proves it.
 *
 * ANONYMOUS BY DESIGN — do not add a session-cookie skip. The obvious precedent
 * (e2e/ebatt-335-add-charger.runtime.spec.ts:109) declares
 * test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON). Copying that here would be a
 * correctness bug: RA-1 must run as a logged-OUT user, and a session-cookie
 * skip would make it self-skip in exactly the way spec §8.A names as this
 * program's founding failure mode. There is ONE skip guard below, and it gates
 * only on the Workers-runtime config (the ebatt-321 idiom, :38-52).
 *
 * IMMUNE TO THE P19 PREVIEW-ORIGIN 403: the gate returns at
 * useIEEE485CalculatorState.ts:611, BEFORE setIsCalculating (:614) and before
 * calculateIEEE485API (:620). RA-1 therefore fires no
 * POST /api/v1/calculate/ieee485 and cannot be broken by the preview
 * Host/Origin simulation that 403s in-browser session-authenticated POSTs.
 *
 * DISCOVERY vs TRIGGERING — these are not the same thing:
 *   - Playwright DOES auto-discover this file: playwright.preview.config.ts
 *     testMatch is ['**\/*.runtime.spec.ts']. No config edit needed.
 *   - CI does NOT auto-trigger on it. .github/workflows/e2e-runtime-acceptance.yml
 *     enumerates every runtime spec explicitly under on.pull_request.paths with
 *     no e2e/** wildcard, and this file is not in that list (spec §10 forbids
 *     editing that workflow in this sprint). A PR whose only change is this file
 *     will NOT trigger the workflow. Obtain the verdict via workflow_dispatch
 *     (`gh workflow run e2e-runtime-acceptance.yml --ref <branch>`) or the
 *     post-merge push:[main] trigger — neither is subject to the paths filter.
 *
 * READING THE RESULT — a green check on that workflow proves nothing: the job
 * is continue-on-error, the Playwright step is continue-on-error, and the test
 * command ends in `|| true`. Only the [RA-1] entry inside the runtime-results
 * artifact counts, and it must show EXECUTED, not skipped. A skip is not a pass.
 *
 * Run locally against a real Workers runtime with:
 *   npm run test:e2e:runtime        (uses playwright.preview.config.ts)
 */
import { test, expect } from "@playwright/test";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const CALC_PATH = "/tools/ieee-485-battery-sizing";
const EXPECTED_RETURN_TO = "%2Ftools%2Fieee-485-battery-sizing";
const DEAD_RETURN_TO_FRAGMENT = "tab%3Dbattery";
const GATE_STORAGE_KEY = "ebatt_calc_uses"; // src/lib/calc-gate.ts:8
const MAX_FREE_USES = 3; // src/lib/calc-gate.ts:9

// The SSR'd load-power value is 10 (useIEEE485CalculatorState.ts:133-146), so
// the hydration probe below MUST fill something else — see the comment at the
// fill site.
const PROBE_LOAD_POWER = "12";

const CALC_BUTTON = "Calculate Battery Capacity";

const ok = (status: number): boolean => status >= 200 && status < 400;

test("[RA-1] exhausted anonymous gate returns the user to a live calculator", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // Pre-exhaust the gate before any page script runs. calc-gate.ts:19 gates at
  // count >= MAX_FREE_USES, so seeding exactly MAX_FREE_USES makes the FIRST
  // click gate. The try/catch guards an opaque origin, where localStorage
  // access throws; if that happens the gate never fires and the click
  // calculates instead of redirecting, which waitForURL below reports.
  await page.addInitScript(
    ([key, value]: [string, string]) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Storage unavailable — reported downstream, not silently absorbed.
      }
    },
    [GATE_STORAGE_KEY, String(MAX_FREE_USES)] as [string, string],
  );

  // A route-2xx here is itself part of the §8.A guard (green CI ≠ live edge).
  const resp = await page.goto(CALC_PATH);
  expect(resp, `GET ${CALC_PATH} returned no response`).not.toBeNull();
  expect(
    ok(resp!.status()),
    `GET ${CALC_PATH} returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // Hydration probe. The click below is a no-op against un-hydrated DOM, which
  // would surface as an unattributable waitForURL timeout. Filling a value that
  // DIFFERS from the SSR'd 10 makes this a one-directional hydration proof: if
  // React has not hydrated, hydration re-renders the controlled input from its
  // still-unchanged state (10) and clobbers the fill, so the assertion fails
  // loudly here instead of at the click. Passing therefore implies the
  // onChange → setState → re-render cycle ran, i.e. the page is interactive.
  // (Filling "10" would assert the SSR value against itself and prove nothing.)
  const loadPower = page.locator('input[id^="load-power-"]').first();
  await loadPower.fill(PROBE_LOAD_POWER);
  await expect(
    loadPower,
    `load-power did not round-trip ${PROBE_LOAD_POWER} — page not hydrated, ` +
      "so the Calculate click would be a silent no-op",
  ).toHaveValue(PROBE_LOAD_POWER);

  await page.getByRole("button", { name: CALC_BUTTON }).click();

  // THE ASSERTION: the gate redirect carries the LIVE route, not `?tab=`.
  await page.waitForURL(/\/auth\/signup/, { timeout: 30_000 });

  const gatedUrl = page.url();
  expect(
    gatedUrl,
    `gate redirect ${gatedUrl} does not carry returnTo=${EXPECTED_RETURN_TO}`,
  ).toContain(`returnTo=${EXPECTED_RETURN_TO}`);
  expect(
    gatedUrl,
    `gate redirect ${gatedUrl} still carries the dead ` +
      `${DEAD_RETURN_TO_FRAGMENT} route (EBATT-364 Sprint 1 regressed)`,
  ).not.toContain(DEAD_RETURN_TO_FRAGMENT);

  // AND the destination is a real calculator, not the static landing page.
  const returnTo = decodeURIComponent(
    new URL(gatedUrl).searchParams.get("returnTo") ?? "",
  );
  expect(returnTo, `returnTo was absent from ${gatedUrl}`).not.toBe("");

  const dest = await page.goto(returnTo);
  expect(dest, `GET ${returnTo} returned no response`).not.toBeNull();
  expect(
    dest!.status(),
    `returnTo destination ${returnTo} returned ${dest!.status()}`,
  ).toBeLessThan(400);

  // The discriminator: /tools (the dead route's destination) has no such
  // button, so this is what proves the user landed on the calculator itself
  // rather than the tools index.
  await expect(
    page.getByRole("button", { name: CALC_BUTTON }),
    `returnTo destination ${returnTo} did not render the "${CALC_BUTTON}" ` +
      "button — the user was not returned to a working calculator",
  ).toBeVisible({ timeout: 30_000 });
});
