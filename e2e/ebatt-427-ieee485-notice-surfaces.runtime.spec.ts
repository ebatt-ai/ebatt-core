/**
 * EBATT-427 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers runtime rather than a vitest mock, that the IEEE 485 accuracy notice
 * still reaches the reader on the surfaces Sprints 1-2 extended it to.
 *
 * WHAT THIS SPRINT ACTUALLY SHIPS. Sprint 3 adds NO product code. The three new
 * surfaces (the two AI result cards and the exported single-line diagram) were
 * shipped by Sprints 1-2 and are already deployed. This file therefore CONFIRMS
 * already-live behaviour; it does not verify a change made by this sprint. Do
 * not read a green run here as evidence that Sprint 3 changed anything.
 *
 * WHY IT HAS TO EXIST ANYWAY. `.claude/rules/quality-gates.md` (the drawings-500
 * discipline, #304) is explicit that mock-green is not done: the SLD download
 * renders `SingleLineDiagramPDF` through `@react-pdf/renderer` in the BROWSER,
 * and `@react-pdf` throws at render time on an invalid child. A malformed
 * `View`/`Text` block in the Sprint 2 notice passes every jsdom render test and
 * then turns the download button into "Error Generating Diagram" on the real
 * runtime. Only a browser against a real edge closes that gap.
 *
 *   §8.A A1 — GET /tools/ieee-485-battery-sizing is 2xx (not 5xx), and the page
 *             notice `ieee485-accuracy-notice` resolves to EXACTLY ONE visible
 *             node carrying `IEEE485_ACCURACY_NOTICE.heading`. The count is the
 *             point: it catches a build break AND an accidental duplicate
 *             banner. The bare testid is page-only by construction — the cards
 *             use the distinct `-calc-card` / `-phase-card` suffixes — which is
 *             what keeps `toHaveCount(1)` honest.
 *   §8.A A2 — the single-line diagram still GENERATES in a real browser: the
 *             download fires with a `battery-sld-*.pdf`-shaped filename and
 *             non-zero bytes, and the `@react-pdf` error branch never rendered.
 *             Auth-gated, self-skipping (see below).
 *   §8.A A3 — the AI calculation card in a real browser. SKIPPED BY DEFAULT and
 *             opt-in only (see below). Written for real, not stubbed.
 *
 * ─── WHAT THIS FILE DOES **NOT** PROVE — do not report it as covered ─────────
 *
 * A2 does NOT assert the notice text INSIDE the PDF bytes. It asserts the
 * document rendered and downloaded. The repo carries no PDF text-extraction
 * library on this path (`@react-pdf/renderer` GENERATES, it does not parse) and
 * the spec's §7 forbids adding one. `e2e/fixtures/pdf-text.ts` does exist, but
 * it belongs to EBATT-428's kWh chain and is not in this one — repurposing it
 * here would manufacture a claim this sprint has not earned. The in-PDF text
 * surface is held instead by the Sprint 2 render test
 * `src/__tests__/tools/ieee485-sld-accuracy-notice.test.tsx` and by the source
 * guard `src/__tests__/scripts/ieee485-accuracy-notice-guard.test.ts`. Those are
 * source/mock guards, not rendered-artifact guards — the gap is real and is
 * recorded in the Sprint 3 handoff.
 *
 * A3 is SKIPPED unless `E2E_AI_CHAT_LIVE` is set. No deterministic, LLM-free
 * route in this repo renders `ToolResultCard`: there are no Storybook stories
 * under `src`, `/dev/ui` does not reference the card, and the only chat route is
 * the live-LLM `src/app/api/v1/ai/chat/route.ts`. Driving the card therefore
 * requires a nondeterministic, billable model turn, which does not belong in a
 * default CI path. Card coverage is held meanwhile by the six Sprint 1 render
 * tests in
 * `src/components/ai/cards/__tests__/ieee485-accuracy-notice-cards.test.tsx`.
 * A skipped test reported as skipped is the deliverable here; reporting it as
 * passed, deleting it, or substituting a vitest test for it are all forbidden by
 * the spec.
 *
 * ─── QUOTA BUDGET (load-bearing) ────────────────────────────────────────────
 *
 * `/api/v1/calculate/ieee485` meters 3 free anon uses per anon id, minted per
 * cookie jar and stored server-side in D1 against the HttpOnly `ebatt_anon_sid`
 * cookie (`src/lib/quota/anon-calc-quota.ts`). A 4th call returns 429 and fails
 * for a reason unrelated to this feature. A2 spends exactly ONE compute in its
 * own context and does not loop. Keep `retries: 0` (set in
 * `playwright.preview.config.ts`) — a retry re-spends the same jar's budget.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). A `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing. A run where every case SKIPPED is
 * not an acceptance.
 *
 * Filename must end exactly `.runtime.spec.ts` or `testMatch` in
 * `playwright.preview.config.ts` never collects it — silently.
 *
 * Comment discipline: other files are referenced by SYMBOL and CONTENT, never by
 * line number. Prior reviews in this project landed findings on comments whose
 * cited line anchors the same commit invalidated.
 */
import { statSync } from "node:fs";

import { test, expect, type Page } from "@playwright/test";
// EBATT-371 Sprint 2: the shared owner of the "was the compute accepted?"
// verdict, so the specs driving this calculator cannot drift apart.
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-410/413/323/335 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
// The single shared copy every surface renders. Imported rather than duplicated:
// a hard-coded string here would pass while the app and the constant drifted
// apart, which is the exact failure the notice guard exists to prevent.
import { IEEE485_ACCURACY_NOTICE } from "../src/lib/calculations/shared/constants-public";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

/** Explicit opt-in for the billable, nondeterministic live-chat leg (A3). */
const AI_LIVE_ACTIVE = !!process.env.E2E_AI_CHAT_LIVE;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const AI_PATH = "/ai-assistant";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. The SLD download is not merely disabled when anonymous: " +
  "CosmicIEEE485SizingCalculator gates the whole mount on " +
  "`ieee485Result && authentication.isAuthenticated`, so the control is NOT " +
  "RENDERED AT ALL and §8.A A2 cannot run without it.";

const AI_SKIP_REASON =
  "opt-in only — set E2E_AI_CHAT_LIVE=1. No deterministic, LLM-free route in " +
  "this repo renders ToolResultCard (no stories, /dev/ui does not reference it, " +
  "and the only chat route is the live-LLM /api/v1/ai/chat), so driving this " +
  "card costs a nondeterministic billable model turn. Card coverage is held by " +
  "the Sprint 1 render tests in " +
  "src/components/ai/cards/__tests__/ieee485-accuracy-notice-cards.test.tsx. " +
  "Report this SKIPPED — never as passed, and never substitute the vitest test " +
  "for it.";

/** The page-only notice. The cards deliberately carry suffixed testids. */
const PAGE_NOTICE_TESTID = "ieee485-accuracy-notice";
/** The AI calculation result card's notice — `calculation-cards.tsx`. */
const CALC_CARD_NOTICE_TESTID = "ieee485-accuracy-notice-calc-card";
/** The auth-gated SLD wrapper — `CosmicIEEE485SizingCalculator`. */
const SLD_MOUNT_TESTID = "ieee485-sld-download-mount";

/** Button copy from `SingleLineDiagramDownload`'s three render branches. */
const SLD_READY_LABEL = "Download Single-Line Diagram";
const SLD_ERROR_LABEL = "Error Generating Diagram";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;
const SETTLE_TIMEOUT_MS = 30_000;
/** A live model turn plus a tool call is slower still, and A3 is opt-in. */
const AI_TURN_TIMEOUT_MS = 120_000;

// Playwright defaults `acceptDownloads` to true; pinned explicitly so A2 does
// not silently depend on that default. Set HERE, not in the shared
// playwright.preview.config.ts — editing that shared config is out of scope.
test.use({ acceptDownloads: true });

/** Navigate and assert the response is not a 5xx — a route-2xx IS A1's first
 *  leg (green CI !== live edge). */
async function gotoAndAssertOk(page: Page, path: string): Promise<void> {
  const resp = await page.goto(path);
  expect(resp, `GET ${path} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${path} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
}

/** Drive a minimal single-load VRLA duty cycle. Prefix locators keep this
 *  fragile UI leg resilient to markup churn — the ebatt-410/413 idiom. */
async function fillDutyCycle(page: Page): Promise<void> {
  await page
    .locator('input[id^="load-power-"]')
    .first()
    .fill("10", { timeout: VISIBLE_TIMEOUT_MS });
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
}

test("[§8.A A1] the calculator page serves 2xx and shows the accuracy notice exactly once", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page, PAGE_PATH);

  const notice = page.getByTestId(PAGE_NOTICE_TESTID);

  await expect(
    notice,
    `the accuracy notice did not render on the live edge. If the rest of the ` +
      `calculator IS present, the banner was lost to a client-boundary or ` +
      `hydration error jsdom cannot reproduce. If NOTHING renders, the edge is ` +
      `serving a Worker without EBATT-424/427 — route to the deployer.`,
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  // The load-bearing assertion. Exactly one: two banners on one page is its own
  // regression (EBATT-427 added notices to nearby card surfaces, and those use
  // SUFFIXED testids precisely so this count stays meaningful).
  await expect(
    notice,
    `expected exactly one "${PAGE_NOTICE_TESTID}" node. More than one means a ` +
      `duplicate banner shipped; zero means it was dropped.`,
  ).toHaveCount(1);

  // Rendered from the shared constant, not from drifted hard-coded copy.
  await expect(notice).toContainText(IEEE485_ACCURACY_NOTICE.heading);
});

test("[§8.A A2] the single-line diagram still generates and downloads in a real browser (PDF TEXT is not asserted)", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(180_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  await gotoAndAssertOk(page, PAGE_PATH);
  await fillDutyCycle(page);

  // The only compute this context spends — see the quota note in the header.
  await clickCalculateAndAssertAccepted(page);

  const mount = page.getByTestId(SLD_MOUNT_TESTID);
  await expect(
    mount,
    `the SLD download never mounted. It is gated on ` +
      `\`ieee485Result && authentication.isAuthenticated\`, so either the ` +
      `compute produced no result or E2E_SESSION_COOKIE was set but not ` +
      `accepted by the edge.`,
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  // THE assertion this file exists for. `@react-pdf` renders the document in
  // the browser and throws at render time on an invalid child, and
  // `SingleLineDiagramDownload` catches that into an "Error Generating Diagram"
  // branch. A malformed Sprint 2 notice block reaches THIS state while passing
  // every jsdom render test.
  await expect(
    mount.getByText(SLD_ERROR_LABEL, { exact: true }),
    `@react-pdf failed to render SingleLineDiagramPDF on the real runtime. ` +
      `That is the drawings-500 (#304) failure class: the accuracy-notice ` +
      `View/Text block is mock-green but invalid at render time.`,
  ).toHaveCount(0);

  // "Generating Diagram..." flips to this once the blob is ready.
  const downloadButton = mount.getByRole("button", { name: SLD_READY_LABEL });
  await expect(downloadButton).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(downloadButton).toBeEnabled({ timeout: VISIBLE_TIMEOUT_MS });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
    downloadButton.click(),
  ]);

  // Filename shape only — `battery-sld-<systemVoltage>V-<epoch ms>.pdf`, built
  // in `SingleLineDiagramDownload`. The blob's TEXT is deliberately NOT
  // inspected; see the header for why that is a refusal, not an oversight.
  expect(
    download.suggestedFilename(),
    "the download fired but not with the single-line diagram's filename",
  ).toMatch(/^battery-sld-[\d.]+V-\d+\.pdf$/);

  // Non-zero bytes: a zero-length artifact would satisfy the event and the
  // filename while delivering an unopenable file to the customer.
  const artifactPath = await download.path();
  expect(artifactPath, "Playwright kept no artifact for the download").not.toBe(
    null,
  );
  expect(
    statSync(artifactPath!).size,
    "the SLD download produced a zero-byte file",
  ).toBeGreaterThan(0);
});

test("[§8.A A3] the AI calculation card carries the accuracy notice in a real browser", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  // Skipped by default and by design — read AI_SKIP_REASON before "fixing" this.
  test.skip(!AI_LIVE_ACTIVE, AI_SKIP_REASON);
  test.setTimeout(240_000);

  // The assistant is reachable anonymously, but a seeded session is honoured
  // when supplied so the turn is not metered against an anon budget.
  if (SESSION_COOKIE && baseURL) {
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE, url: baseURL },
    ]);
  }

  await gotoAndAssertOk(page, AI_PATH);

  // `CosmicBatteryAssistant` labels the composer "Message Battery Assistant"
  // and the submit control "Send message"; both are raw elements carrying
  // aria-labels precisely so they stay addressable.
  const composer = page.getByLabel("Message Battery Assistant");
  await expect(composer).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  await composer.fill(
    "Size a 48 V VRLA battery for a single 10 kW load running for 180 minutes " +
      "at 25 C. Use the IEEE 485 calculator tool.",
  );
  await page.getByRole("button", { name: "Send message" }).click();

  // A live model turn decides whether to call `calculateIEEE485` at all, which
  // is exactly why this test is opt-in rather than a CI gate.
  const card = page.getByTestId(CALC_CARD_NOTICE_TESTID);
  await expect(
    card,
    `the assistant answered but no IEEE 485 calculation card carrying the ` +
      `accuracy notice appeared within ${AI_TURN_TIMEOUT_MS} ms. Either the ` +
      `model did not invoke the calculateIEEE485 tool this turn (a ` +
      `nondeterministic miss, not a regression) or the notice was dropped from ` +
      `the card. Re-run before treating this as a failure.`,
  ).toBeVisible({ timeout: AI_TURN_TIMEOUT_MS });

  await expect(card).toContainText(IEEE485_ACCURACY_NOTICE.heading);
});
