/**
 * EBATT-718 §8.A browser check B-718 (non-gating, precedent B-714) — the prepared comparison panel
 * on a real Workers preview build.
 *
 * The browser-free probe (`scripts/verify-battery-datasheet-compare.ts`, RA-718a–g) proves the two
 * battery-compare routes on workerd but cannot click. This spec seeds its own operator session,
 * fixture battery with a six-cell table and reading in local D1, opens
 * `/admin-catalogue-review`, chooses Batteries, opens the fixture, compares with the reading's id,
 * asserts the differing cell is the first cell row and the label is visible; then stores a PDF
 * through the upload form, ticks the row, records `verified` with that document and, after a hard
 * reload, sees the stored status `verified`.
 *
 * Self-skips unless the Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * playwright.preview.config.ts), and skips a non-localhost external preview because the assertions
 * read local D1 through `runSqlite`. It seeds/removes its own fixture (ids `718718x`, names
 * `RA-718 B-718 …`) rather than the probe's. Cleanup is scoped by equality to those ids; the review
 * record and the evidence row it cites are append-only / foreign-key protected and stay in local D1.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run test:e2e:runtime -- e2e/mt-dv-battery-compare.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { brandsFromManufacturersSql, productsFromBatteriesSql } from "../src/lib/products/registry-writer";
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
const MAKER_ID = 7187180;
const MAKER_NAME = "RA-718 B-718 Maker";
const BRAND_ID = "brd_7187180";
const BATTERY_ID = 7187181;
const EXTRACTION_ID = 7187181;
const MODEL = "RA718-B-718";
const ROW_NAME = MODEL;
const EVIDENCE_TITLE = "RA-718 B-718 evidence";
const EVIDENCE_DATE = "2026-10-01";

const FIXTURE = {
  userId: "718b0000-0000-4000-8000-000000000001",
  email: "ra718-b718@e2e.invalid",
  sessionId: "718b0000-0000-4000-8000-000000000002",
  tenantId: "ebatt",
  orgId: "org_ebatt",
} as const;

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF", "ascii");

/** The probe's six stored cells and the reading's (the first current +5 %: 100 -> 105 A). */
const RATES = [[1.75, 60, 100], [1.75, 120, 60], [1.75, 240, 35], [1.8, 60, 90], [1.8, 120, 55], [1.8, 240, 32]] as const;
const EXTRACTED_RATES = [[1.75, 60, 105], ...RATES.slice(1)] as const;

/** The stored reading: agrees with the battery except the first cell and four unread fields. */
function reading(): Record<string, unknown> {
  const battery = {
    model_name: MODEL,
    product_range: "RA718",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 150,
    weight_kg: 55.5,
    length_mm: 330,
    width_mm: 171,
    height_mm: 220,
    source_page: 2,
  };
  const dischargeRates = EXTRACTED_RATES.map((rate) => ({
    model_name: MODEL,
    end_voltage_vpc: rate[0],
    duration_minutes: rate[1],
    amps: rate[2],
    source_page: 3,
  }));
  return { manufacturer: { name: MAKER_NAME }, batteries: [battery], dischargeRates, confidence: 0.86, warnings: [], pageCount: 4 };
}

function cleanup(): void {
  runSqlite(`DELETE FROM product_documents WHERE source_table = 'catalogue_evidence' AND owner_org_id = 'org_ebatt'
  AND title = '${EVIDENCE_TITLE}'
  AND id NOT IN (SELECT evidence_document_id FROM catalogue_reviews WHERE evidence_document_id IS NOT NULL);
DELETE FROM products WHERE spec_table = 'batteries' AND spec_id = '${BATTERY_ID}';
DELETE FROM brands WHERE id = '${BRAND_ID}';
DELETE FROM discharge_rates WHERE battery_id = ${BATTERY_ID};
DELETE FROM batteries WHERE id = ${BATTERY_ID};
DELETE FROM datasheet_extractions WHERE id = ${EXTRACTION_ID};
DELETE FROM manufacturers WHERE id = ${MAKER_ID};
DELETE FROM memberships WHERE user_id = '${FIXTURE.userId}';
DELETE FROM user_sessions WHERE user_id = '${FIXTURE.userId}';
DELETE FROM users WHERE id = '${FIXTURE.userId}';`);
}

function seed(): void {
  cleanup();
  const rates = RATES.map((rate) => `(${BATTERY_ID}, ${rate[0]}, ${rate[1]}, ${rate[2]})`).join(", ");
  runSqlite(`INSERT OR REPLACE INTO manufacturers (id, name, country) VALUES (${MAKER_ID}, '${MAKER_NAME}', 'XX');
INSERT OR REPLACE INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
   weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id)
VALUES
  (${BATTERY_ID}, ${MAKER_ID}, '${MODEL}', 'RA718', 'VRLA', 12, 6, 150, 55.5, 330, 171, 220, 10, 'ebatt');
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${rates};
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${FIXTURE.userId}', '${FIXTURE.email}', 1, 'e2e.invalid', 'business', 'RA', '718B', 'active', '${FIXTURE.tenantId}', 'admin');
INSERT OR REPLACE INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${FIXTURE.sessionId}', '${FIXTURE.userId}', '${FIXTURE.tenantId}', '2099-01-01T00:00:00.000Z', datetime('now'), 1);
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES ('${FIXTURE.userId}', '${FIXTURE.orgId}', 'admin', 'operator');
INSERT INTO datasheet_extractions
  (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count, extraction_model, extraction_confidence, status, extracted_data_json)
VALUES
  (${EXTRACTION_ID}, ${MAKER_ID}, 'datasheets/7187181.pdf', 'ra-718-b718.pdf', 1024, 4, 'claude', 0.86, 'review', '${JSON.stringify(reading())}');`);
  runSqlite(brandsFromManufacturersSql(`m.id = ${MAKER_ID}`));
  runSqlite(productsFromBatteriesSql(`b.manufacturer_id = ${MAKER_ID}`));
}

test("browser check B-718", async ({ page, context, baseURL }) => {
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
    await page.getByLabel("Table").selectOption({ label: "Batteries" });
    await page.getByLabel("Manufacturer").selectOption({ label: MAKER_NAME });
    await expect(page.getByText(ROW_NAME)).toBeVisible({ timeout: 30_000 });

    // The manufacturer select refetches the queue asynchronously and the previous page stays
    // mounted while it runs, so wait for the filter to narrow the list to the one fixture row
    // before opening it (migration 0107 seeds 25 more unreviewed battery rows).
    const fixture = page.getByRole("listitem").filter({ hasText: ROW_NAME });
    await expect(page.getByRole("button", { name: "Open" })).toHaveCount(1, { timeout: 30_000 });

    // Open the fixture: the comparison panel mounts on a battery row only.
    await fixture.getByRole("button", { name: "Open" }).click();
    await expect(page.getByText("Prepared comparison with a datasheet reading")).toBeVisible({ timeout: 30_000 });

    // Compare with the seeded reading's id: the differing cell is the first cell row.
    await page.getByLabel("Extraction id").fill(String(EXTRACTION_ID));
    await page.getByRole("button", { name: "Compare" }).click();
    await expect(page.getByText("Machine-read from the datasheet and unverified")).toBeVisible({ timeout: 30_000 });
    const firstCell = page.getByRole("table", { name: "Compared discharge cells" }).getByRole("row").nth(1);
    await expect(firstCell).toContainText("Differs");
    await expect(firstCell).toContainText("1.75");
    await expect(firstCell).toContainText("60");
    await expect(firstCell).toContainText("100");
    await expect(firstCell).toContainText("105");

    // Store the document the review will cite (upload only).
    await page.getByLabel("Document type").selectOption("datasheet");
    await page.getByLabel("Title").fill(EVIDENCE_TITLE);
    await page.getByLabel("Document date").fill(EVIDENCE_DATE);
    await page.getByLabel("PDF file").setInputFiles({ name: "ra-718.pdf", mimeType: "application/pdf", buffer: PDF });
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
    await page.getByLabel("Table").selectOption({ label: "Batteries" });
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
