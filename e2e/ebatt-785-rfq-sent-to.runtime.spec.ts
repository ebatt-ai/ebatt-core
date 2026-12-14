/**
 * EBATT-785 B-785 (§8.A rendered half): once the quote page learns of the submit (`onSubmitted`),
 * and again after a reload, the routing card lists the RFQ's stored recipients under "Sent to"
 * and never the unranked match list's RANK_HINT or an "NN% match". The browser-free half (API
 * shape, stored rows, no re-match) is the probe scripts/verify-ebatt-785-rfq-sent-to.ts (leg 3330).
 *
 * Test 2 (amendment 5) was an observation of the filing path: a draft with a project filed its
 * request document before `onSubmitted`, and the card still showed the draft preview meanwhile.
 * EBATT-984 closed that residual — the page now learns of the submit at `onSent`, before the first
 * filing step — and Test 3 pins it: it holds `POST /api/v1/doc-register/save`, asserts "Sent to"
 * with both vendors while the filing is held, then fails the save and asserts the filing sentence
 * and Retry with the card still on "Sent to". Test 2 is kept as the shape it had. The QUOTE_RFQ
 * document a filing-path test files stays in the fixture project's register (titled with the RFQ
 * id); afterAll deletes the quote rows only.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided (E2E_PREVIEW_BASE_URL),
 * and without a seeded session cookie (E2E_SESSION_COOKIE). It seeds vendors 978511 and 978512 in
 * this checkout's local D1, so against a preview that reads another database the vendors are
 * missing and the test FAILS rather than skips. Auto-discovered by the `**\/*.runtime.spec.ts`
 * glob; runs NON-BLOCKING in CI, so the Tester runs it against the preview in the final sprint.
 *
 * Never waits for network idle.
 *
 * Usage: E2E_SESSION_COOKIE=… npx playwright test -c playwright.preview.config.ts \
 *   e2e/ebatt-785-rfq-sent-to.runtime.spec.ts
 */
import { test, expect, type Page, type TestInfo } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { RANK_HINT } from "../src/lib/quotes/match-summary";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "../scripts/lib/probe-sql";
import { FIXTURE } from "../scripts/seed-runtime-acceptance-e2e";

const RUNTIME_CONFIG_ACTIVE = !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const VENDORS = [
  { id: 978511, name: "EBATT-785 e2e vendor A" },
  { id: 978512, name: "EBATT-785 e2e vendor B" },
];
const PREVIEW_HEADING = "Manufacturer Match Preview";
const SEND_BUTTON = "Send to Manufacturers";
const CONTINUE_BUTTON = "Continue without filing";
const FILING_STATUS = "Request sent. Filing the project documents…";
const FAILED_SENTENCE =
  "Your request was sent. The request document was not filed: Upload failed (500)";
const SAVE_URL = "**/api/v1/doc-register/save";
const NOT_AVAILABLE = "Match data not available.";
const CARD_TIMEOUT_MS = 30_000;
const FILING_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 180_000;

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via playwright.preview.config.ts or set E2E_PREVIEW_BASE_URL.";
const AUTH_SKIP_REASON = "B-785 is authenticated — set E2E_SESSION_COOKIE to a seeded ebatt_session value.";

/** Quote ids this run created; afterAll deletes exactly these. */
const createdQuoteIds: string[] = [];

function vendorIds(): string {
  return VENDORS.map((v) => sqlInt(v.id)).join(", ");
}

function cleanupVendors(): void {
  const names = VENDORS.map((v) => sqlLit(v.name)).join(", ");
  runSqlite(`DELETE FROM quote_request_manufacturers WHERE manufacturer_id IN (${vendorIds()});
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN
  (SELECT id FROM manufacturers WHERE id IN (${vendorIds()}) OR name IN (${names}));
DELETE FROM manufacturers WHERE id IN (${vendorIds()}) OR name IN (${names});`);
}

function seedVendors(): void {
  cleanupVendors();
  for (const v of VENDORS) {
    const id = sqlInt(v.id);
    runSqlite(`INSERT INTO manufacturers (id, name, country, vendor_type)
  VALUES (${id}, ${sqlLit(v.name)}, ${sqlLit("XX")}, ${sqlLit("battery")});
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status, chemistries_offered,
  voltage_ranges, min_capacity_ah, max_capacity_ah)
  VALUES (${id}, 1, ${sqlLit("active")}, ${sqlLit('["VRLA"]')}, ${sqlLit("[48]")}, 50, 500);`);
  }
}

/** Creates a manual draft as the fixture user and records its id for cleanup. */
async function createDraft(page: Page, data: Record<string, unknown>): Promise<string> {
  const res = await page.context().request.post("/api/v1/quotes", {
    data: { sourceType: "manual", quantity: 1, ...data },
  });
  expect(res.status(), "POST /api/v1/quotes must return 201").toBe(201);
  const quoteId = ((await res.json()) as { result?: { id?: string } }).result?.id;
  expect(typeof quoteId, "create response carries result.id").toBe("string");
  createdQuoteIds.push(quoteId!);
  return quoteId!;
}

/** Opens the draft and waits for the platform preview with both seeded vendors. */
async function openDraftPreview(page: Page, quoteId: string): Promise<void> {
  await page.goto(`/quotes/${encodeURIComponent(quoteId)}`);
  const heading = page.getByRole("heading", { name: PREVIEW_HEADING });
  await expect(heading).toBeVisible({ timeout: CARD_TIMEOUT_MS });
  const card = heading.locator("..");
  for (const v of VENDORS) await expect(card).toContainText(v.name, { timeout: CARD_TIMEOUT_MS });
}

async function expectSentToBothVendors(page: Page): Promise<void> {
  const sentTo = page.getByTestId("rfq-sent-to");
  await expect(sentTo).toBeVisible({ timeout: CARD_TIMEOUT_MS });
  for (const v of VENDORS) await expect(sentTo).toContainText(v.name);
}

async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
}

test.describe("EBATT-785 B-785 Sent to card", () => {
  test.beforeAll(() => {
    if (!RUNTIME_CONFIG_ACTIVE || !SESSION_COOKIE) return;
    seedVendors();
  });

  test.afterAll(() => {
    if (!RUNTIME_CONFIG_ACTIVE || !SESSION_COOKIE) return;
    if (createdQuoteIds.length > 0) {
      const ids = createdQuoteIds.map(sqlLit).join(", ");
      runSqlite(`DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${ids});
DELETE FROM rfq_invitations WHERE rfq_id IN (${ids});
DELETE FROM rfq_schedule_documents WHERE quote_request_id IN (${ids});
DELETE FROM quote_requests WHERE id IN (${ids});`);
    }
    cleanupVendors();
  });

  test.beforeEach(async ({ context, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
    test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
    test.setTimeout(TEST_TIMEOUT_MS);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL }]);
  });

  test("after onSubmitted and after a reload, the card lists the stored recipients, not the match list", async ({
    page,
  }) => {
    const quoteId = await createDraft(page, { title: "B-785 sent-to RFQ" });
    await openDraftPreview(page, quoteId);

    await page.getByRole("button", { name: SEND_BUTTON }).click();
    await expectSentToBothVendors(page);
    // The absence checks run after the "Sent to" list (their positive anchor) has rendered.
    await expect(page.getByText(RANK_HINT)).toHaveCount(0, { timeout: CARD_TIMEOUT_MS });
    await expect(page.getByText(/\d+% match/)).toHaveCount(0, { timeout: CARD_TIMEOUT_MS });

    await page.reload();
    await expect(page.getByRole("heading", { name: "Request Routing" })).toBeVisible({ timeout: CARD_TIMEOUT_MS });
    await expectSentToBothVendors(page);
    await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);
    await expect(page.getByText(RANK_HINT)).toHaveCount(0);
  });

  test("filing path (observation): what the card shows while a project RFQ files its documents", async ({
    page,
  }, testInfo) => {
    const quoteId = await createDraft(page, { title: "B-785 filing-path RFQ", projectId: FIXTURE.projectId });
    await openDraftPreview(page, quoteId);

    await page.getByRole("button", { name: SEND_BUTTON }).click();
    await attach(page, testInfo, "1-right-after-click");

    const sentTo = page.getByTestId("rfq-sent-to");
    const continueButton = page.getByRole("button", { name: CONTINUE_BUTTON });
    await expect(sentTo.or(continueButton)).toBeVisible({ timeout: FILING_TIMEOUT_MS });
    await attach(page, testInfo, "2-filing-ended");

    if (await continueButton.isVisible()) {
      testInfo.annotations.push({ type: "observation", description: "filing failed" });
      await continueButton.click();
      await attach(page, testInfo, "3-after-continue-without-filing");
    }
    await expect(sentTo).toBeVisible({ timeout: CARD_TIMEOUT_MS });
  });

  test("EBATT-984: the card shows 'Sent to' while the filing request is held, and after it fails", async ({
    page,
  }) => {
    const quoteId = await createDraft(page, { title: "B-984 held-filing RFQ", projectId: FIXTURE.projectId });
    await openDraftPreview(page, quoteId);

    let saveIntercepted = false;
    let releaseSave: () => void = () => undefined;
    const saveHeld = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await page.route(SAVE_URL, async (route) => {
      saveIntercepted = true;
      await saveHeld;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ success: false, error: { message: "Upload failed (500)" } }),
      });
    });

    try {
      await page.getByRole("button", { name: SEND_BUTTON }).click();

      // The positive anchors: "Sent to" with the stored rows and the filing status, while held.
      await expectSentToBothVendors(page);
      await expect(page.getByText(FILING_STATUS)).toBeVisible({ timeout: CARD_TIMEOUT_MS });
      await expect(page.getByRole("heading", { name: PREVIEW_HEADING })).toHaveCount(0);
      await expect(page.getByText(RANK_HINT)).toHaveCount(0);
      await expect(page.getByText(/\d+% match/)).toHaveCount(0);
      // The claim is only proven once the filing request really reached the intercepted route.
      await expect.poll(() => saveIntercepted, { timeout: FILING_TIMEOUT_MS }).toBe(true);

      releaseSave();

      await expect(page.getByText(FAILED_SENTENCE)).toBeVisible({ timeout: FILING_TIMEOUT_MS });
      await expect(page.getByRole("button", { name: "Retry filing" })).toBeVisible();
      await expectSentToBothVendors(page);
      await expect(page.getByRole("heading", { name: PREVIEW_HEADING })).toHaveCount(0);
      await expect(page.getByText(RANK_HINT)).toHaveCount(0);

      await page.getByRole("button", { name: CONTINUE_BUTTON }).click();
      await expect(page.getByRole("button", { name: CONTINUE_BUTTON })).toHaveCount(0);
      await expectSentToBothVendors(page);
      await expect(page.getByRole("heading", { name: PREVIEW_HEADING })).toHaveCount(0);
    } finally {
      releaseSave();
      await page.unroute(SAVE_URL);
    }
  });
});
