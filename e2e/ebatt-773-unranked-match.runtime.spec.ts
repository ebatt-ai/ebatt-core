/**
 * EBATT-773 B-773 (§8.A rendered half): a draft RFQ with no chemistry, voltage or capacity opens
 * at /quotes/{id} with the "Manufacturer Match Preview" card listing the seeded vendor, carrying
 * the OD-4 line and no "NN% match" text. The browser-free half (API shape, submit) is the probe
 * scripts/verify-ebatt-773-unranked-vendor-match.ts (leg 3320).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided (E2E_PREVIEW_BASE_URL),
 * and without a seeded session cookie (E2E_SESSION_COOKIE). It seeds vendor 977302 in this
 * checkout's local D1, so against a preview that reads another database the vendor is missing
 * and the test FAILS rather than skips. Auto-discovered by the `**\/*.runtime.spec.ts` glob; runs
 * NON-BLOCKING in CI, so the Tester runs it against the preview in the final sprint.
 *
 * Cleanup (amendment 5): afterAll deletes the quote rows it created (children first), then the
 * 977302 profile and vendor.
 *
 * Usage: E2E_SESSION_COOKIE=… npx playwright test -c playwright.preview.config.ts \
 *   e2e/ebatt-773-unranked-match.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "../scripts/lib/probe-sql";

const RUNTIME_CONFIG_ACTIVE = !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const VENDOR_ID = 977302;
const VENDOR_NAME = "EBATT-773 e2e vendor";
const OD4_LINE = "Matched on vendor type only. Add chemistry, voltage or capacity to rank vendors.";
const HEADING = "Manufacturer Match Preview";
const CARD_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 120_000;

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via playwright.preview.config.ts or set E2E_PREVIEW_BASE_URL.";
const AUTH_SKIP_REASON = "B-773 is authenticated — set E2E_SESSION_COOKIE to a seeded ebatt_session value.";

/** Quote ids this run created; afterAll deletes exactly these. */
const createdQuoteIds: string[] = [];

function cleanupVendor(): void {
  const id = sqlInt(VENDOR_ID);
  runSqlite(`DELETE FROM quote_request_manufacturers WHERE manufacturer_id = ${id};
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN
  (SELECT id FROM manufacturers WHERE id = ${id} OR name = ${sqlLit(VENDOR_NAME)});
DELETE FROM manufacturers WHERE id = ${id} OR name = ${sqlLit(VENDOR_NAME)};`);
}

function seedVendor(): void {
  cleanupVendor();
  const id = sqlInt(VENDOR_ID);
  runSqlite(`INSERT INTO manufacturers (id, name, country, vendor_type)
  VALUES (${id}, ${sqlLit(VENDOR_NAME)}, ${sqlLit("XX")}, ${sqlLit("battery")});
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status, chemistries_offered,
  voltage_ranges, min_capacity_ah, max_capacity_ah)
  VALUES (${id}, 1, ${sqlLit("active")}, ${sqlLit('["VRLA"]')}, ${sqlLit("[48]")}, 50, 500);`);
}

test.describe("EBATT-773 B-773 unranked match preview", () => {
  test.beforeAll(() => {
    if (!RUNTIME_CONFIG_ACTIVE || !SESSION_COOKIE) return;
    seedVendor();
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
    cleanupVendor();
  });

  test("a draft with no chemistry, voltage or capacity shows the OD-4 line and no percentage", async ({
    context,
    page,
    baseURL,
  }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
    test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
    test.setTimeout(TEST_TIMEOUT_MS);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");

    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL }]);

    const createRes = await context.request.post("/api/v1/quotes", {
      data: { title: "B-773 unranked RFQ", sourceType: "manual", quantity: 1 },
    });
    expect(createRes.status(), "POST /api/v1/quotes must return 201").toBe(201);
    const quoteId = ((await createRes.json()) as { result?: { id?: string } }).result?.id;
    expect(typeof quoteId, "create response carries result.id").toBe("string");
    createdQuoteIds.push(quoteId!);

    await page.goto(`/quotes/${encodeURIComponent(quoteId!)}`);
    const heading = page.getByRole("heading", { name: HEADING });
    await expect(heading).toBeVisible({ timeout: CARD_TIMEOUT_MS });
    // The heading's parent is the card div (QuoteMatchPreview.tsx), not the page container.
    const card = heading.locator("..");

    await expect(card).toContainText(VENDOR_NAME, { timeout: CARD_TIMEOUT_MS });
    await expect(card).toContainText(OD4_LINE);
    await expect(card).not.toContainText(/\d+% match/);
  });
});
