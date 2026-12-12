/**
 * EBATT-714 §8.A browser check B-714 (A8, non-gating) — the reviewer console on a real Workers
 * preview build.
 *
 * The browser-free probe (`scripts/verify-review-console.ts`, RA-714a–g) proves the routes on
 * workerd but cannot click. This spec seeds its own operator session and fixture row in local D1,
 * opens `/admin-catalogue-review`, stores the PDF through the upload form, ticks the fixture,
 * chooses `verified` and the stored document, records the review, and after a hard reload asserts
 * the fixture shows the stored status `verified` with the document named in its history.
 *
 * Self-skips unless the Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * playwright.preview.config.ts), and skips a non-localhost external preview because the assertions
 * read local D1 through `runSqlite`. A8: it is named "browser check B-714", not RA-714h, and it
 * seeds/removes its own fixture (ids namespaced `714b…` / `ra-714-b`) rather than the probe's.
 * Cleanup is scoped by equality to those ids; the review record and the evidence row it cites are
 * append-only / foreign-key protected and stay in local D1.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run test:e2e:runtime -- e2e/mt-dv-review-console.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { brandsFromManufacturersSql, productsFromPowerComponentsSql } from "../src/lib/products/registry-writer";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";

const PAGE_PATH = "/admin-catalogue-review";
const MAKER_ID = 714715;
const MAKER_NAME = "RA-714 B-714 Maker";
const BRAND_ID = "brd_714715";
const COMPONENT_ID = "ra-714-b";
const ROW_NAME = "RA-714 B-714 row";
const EVIDENCE_TITLE = "RA-714 B-714 evidence";
const EVIDENCE_DATE = "2026-10-01";

const FIXTURE = {
  userId: "714b0000-0000-4000-8000-000000000001",
  email: "ra714-b714@e2e.invalid",
  sessionId: "714b0000-0000-4000-8000-000000000002",
  tenantId: "ebatt",
  orgId: "org_ebatt",
} as const;

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF", "ascii");

function cleanup(): void {
  runSqlite(`DELETE FROM product_documents WHERE source_table = 'catalogue_evidence' AND owner_org_id = 'org_ebatt'
  AND title = '${EVIDENCE_TITLE}'
  AND id NOT IN (SELECT evidence_document_id FROM catalogue_reviews WHERE evidence_document_id IS NOT NULL);
DELETE FROM products WHERE spec_table = 'power_components' AND spec_id = '${COMPONENT_ID}';
DELETE FROM power_components WHERE id = '${COMPONENT_ID}';
DELETE FROM brands WHERE id = '${BRAND_ID}';
DELETE FROM manufacturers WHERE id = ${MAKER_ID};
DELETE FROM memberships WHERE user_id = '${FIXTURE.userId}';
DELETE FROM user_sessions WHERE user_id = '${FIXTURE.userId}';
DELETE FROM users WHERE id = '${FIXTURE.userId}';`);
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT OR REPLACE INTO manufacturers (id, name) VALUES (${MAKER_ID}, '${MAKER_NAME}');
INSERT OR REPLACE INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name, depth_mm, source_citation, data_vintage)
VALUES ('${COMPONENT_ID}', 'controller', NULL, ${MAKER_ID}, 'RA-714-B', '${ROW_NAME}', 100, 'EBATT-714 fixture', 'ra-2026-11');
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${FIXTURE.userId}', '${FIXTURE.email}', 1, 'e2e.invalid', 'business', 'RA', '714B', 'active', '${FIXTURE.tenantId}', 'admin');
INSERT OR REPLACE INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${FIXTURE.sessionId}', '${FIXTURE.userId}', '${FIXTURE.tenantId}', '2099-01-01T00:00:00.000Z', datetime('now'), 1);
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES ('${FIXTURE.userId}', '${FIXTURE.orgId}', 'admin', 'operator');`);
  runSqlite(brandsFromManufacturersSql(`m.id = ${MAKER_ID}`));
  runSqlite(productsFromPowerComponentsSql(`pc.id = '${COMPONENT_ID}'`));
}

test("browser check B-714", async ({ page, context, baseURL }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(180_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  seed();
  try {
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
    ]);

    await page.goto(`${baseURL}${PAGE_PATH}`);
    await expect(page.getByRole("heading", { name: "Catalogue review" })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel("Manufacturer").selectOption({ label: MAKER_NAME });
    await expect(page.getByText(ROW_NAME)).toBeVisible({ timeout: 30_000 });

    // Store the document the review will cite (A3(a): upload only, no URL control).
    await page.getByLabel("Document type").selectOption("datasheet");
    await page.getByLabel("Title").fill(EVIDENCE_TITLE);
    await page.getByLabel("Document date").fill(EVIDENCE_DATE);
    await page.getByLabel("PDF file").setInputFiles({ name: "ra-714.pdf", mimeType: "application/pdf", buffer: PDF });
    await page.getByRole("button", { name: "Store document" }).click();
    await expect(page.getByText(`Stored ${EVIDENCE_TITLE}`)).toBeVisible({ timeout: 30_000 });

    // Tick the fixture and record the review against the stored document.
    await page.getByRole("checkbox", { name: `Select ${ROW_NAME}` }).check();
    await page.getByLabel("Review status").selectOption("verified");
    await page.getByLabel("Evidence document").selectOption({ label: EVIDENCE_TITLE });
    await page.getByRole("button", { name: "Record review" }).click();
    await expect(page.getByText("1 record(s) written")).toBeVisible({ timeout: 30_000 });

    // A hard reload re-reads the queue from the database: the stored status is `verified`.
    await page.reload();
    await page.getByLabel("Status", { exact: true }).selectOption("verified");
    await page.getByLabel("Manufacturer").selectOption({ label: MAKER_NAME });
    const item = page.getByRole("listitem").filter({ hasText: ROW_NAME });
    await expect(item).toContainText("verified", { timeout: 30_000 });

    await item.getByRole("button", { name: "Open" }).click();
    await expect(page.getByRole("link", { name: EVIDENCE_TITLE })).toBeVisible({ timeout: 30_000 });
  } finally {
    cleanup();
  }
});
