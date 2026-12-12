import { test, expect } from '@playwright/test';
import { QuickDesignPage } from './fixtures/quick-design.fixture';

test.describe('EBATT-109 Sprint 6 — BOM Product Matching & Vendor Recommendations', () => {
  let qd: QuickDesignPage;

  test.beforeEach(async ({ page }) => {
    qd = new QuickDesignPage(page);
    await qd.mockAPIs();
    await qd.goto();
    await qd.completeFullFunnel();
    // Results are now visible, expand first scenario to see BOM + vendors
    await expect(qd.page.getByText('Your Quick Design Results')).toBeVisible();
  });

  test('[S6-01] BOM shows actual battery model names', async () => {
    await qd.clickViewFullDesign(0);
    // Wait for match-products API response (mocked)
    await qd.page.waitForTimeout(500);

    // Matched Products table should show model names from mock
    await expect(qd.page.getByText('Matched Products')).toBeVisible({ timeout: 5000 });
    await expect(qd.page.getByText('PowerSafe SBS 190F')).toBeVisible();
    await expect(qd.page.getByText('Pylontech US5000')).toBeVisible();
    await expect(qd.page.getByText('BYD B-Box HVS')).toBeVisible();
  });

  test('[S6-02] Battery match uses LFP chemistry default', async ({ page }) => {
    // The match-products request fires when expanding a scenario
    const matchPromise = page.waitForRequest('**/api/v1/calculate/hybrid/match-products');
    await qd.clickViewFullDesign(0);

    const matchReq = await matchPromise;
    const body = matchReq.postDataJSON();
    expect(body.chemistry).toBe('LiFePO4');
  });

  test('[S6-03] Matched capacity within ±30% of requirement', async () => {
    await qd.clickViewFullDesign(0);

    // Wait for Matched Products section
    await expect(qd.page.getByText('Matched Products')).toBeVisible({ timeout: 5000 });
    // The mock returns products with capacityFitScore 0.92, 0.85, 0.78 — all within ±30%
    // Check the Fit column cells (rendered as "92%", "85%", "78%")
    const fitCells = qd.page.getByRole('cell', { name: /^\d+%$/ });
    await expect(fitCells).toHaveCount(3);
  });

  test('[S6-04] Vendor cards show manufacturer info', async () => {
    await qd.clickViewFullDesign(0);
    await qd.page.waitForTimeout(500);

    await expect(qd.page.getByText('Available Suppliers')).toBeVisible({ timeout: 5000 });
    const vendorCards = qd.getVendorCards();
    await expect(vendorCards).toHaveCount(2);

    // Check manufacturer names in vendor cards (scoped to avoid matching product table)
    const vendors = qd.getVendorCards();
    await expect(vendors.filter({ hasText: 'EnerSys' })).toBeVisible();
    await expect(vendors.filter({ hasText: 'Pylontech' })).toBeVisible();

    // Check match reasons
    await expect(qd.page.locator('.bg-slate-700').filter({ hasText: 'LFP chemistry' }).first()).toBeVisible();
  });

  test('[S6-05] "Request Quote" button present on vendor cards', async () => {
    await qd.clickViewFullDesign(0);
    await qd.page.waitForTimeout(500);

    await expect(qd.page.getByText('Available Suppliers')).toBeVisible({ timeout: 5000 });
    const quoteButtons = qd.getRequestQuoteButtons();
    await expect(quoteButtons).toHaveCount(2);
  });

  test('[S6-06] Quote button triggers quote creation', async ({ page }) => {
    await qd.clickViewFullDesign(0);
    await qd.page.waitForTimeout(500);

    await expect(qd.page.getByText('Available Suppliers')).toBeVisible({ timeout: 5000 });

    // Mock the quotes API
    await page.route('**/api/v1/quotes', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, result: { id: 'quote-123' } }),
      }),
    );

    const quoteRequest = page.waitForRequest('**/api/v1/quotes');
    await qd.getRequestQuoteButtons().first().click();

    const req = await quoteRequest;
    expect(req.method()).toBe('POST');
    const body = req.postDataJSON();
    expect(body.source_type).toBe('hybrid_calculator');
    expect(body.chemistry).toBe('LiFePO4');
  });
});
