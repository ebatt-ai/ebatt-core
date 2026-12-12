import { test, expect } from '@playwright/test';
import { QuickDesignPage } from './fixtures/quick-design.fixture';

test.describe('EBATT-109 Sprint 3 — Results & Lead Capture', () => {
  let qd: QuickDesignPage;

  test.beforeEach(async ({ page }) => {
    qd = new QuickDesignPage(page);
    await qd.mockAPIs();
    await qd.goto();
    await qd.completeFullFunnel();
  });

  test('[S3-01] 3 scenario cards render', async () => {
    await expect(qd.page.getByText('Your Quick Design Results')).toBeVisible();
    const cards = qd.getScenarioCards();
    await expect(cards).toHaveCount(3);
  });

  test('[S3-02] Cards appear <500ms after budget submit', async ({ page }) => {
    // This test re-runs the funnel with timing measurement
    const freshQd = new QuickDesignPage(page);
    await freshQd.mockAPIs();
    await freshQd.goto();

    // Navigate to step 5
    await freshQd.selectApplication('Telecom');
    await freshQd.getSizeButtons().first().click();
    await freshQd.page.getByRole('heading', { name: 'Where is the site?' }).waitFor();
    await freshQd.enterLocation('Nairobi');
    await freshQd.getGeocodeResults().first().waitFor();
    await freshQd.selectGeocodeResult(0);
    await freshQd.page.getByRole('heading', { name: 'How much battery autonomy?' }).waitFor({ timeout: 5000 });
    await freshQd.selectAutonomy('8 hours');
    await freshQd.page.getByRole('heading', { name: 'Budget preference?' }).waitFor();

    const start = Date.now();
    await freshQd.selectBudget('Balanced');
    await expect(freshQd.page.getByText('Your Quick Design Results')).toBeVisible();
    const elapsed = Date.now() - start;
    // Auto-sizer is pure client-side, should be fast
    expect(elapsed).toBeLessThan(500);
  });

  test('[S3-03] Cards show capex, LCOE, monthly fuel, renewable%, CO₂', async () => {
    const firstCard = qd.getScenarioCards().first();
    await expect(firstCard.getByText('Capital Cost')).toBeVisible();
    await expect(firstCard.getByText('LCOE')).toBeVisible();
    await expect(firstCard.getByText('Monthly Fuel')).toBeVisible();
    await expect(firstCard.getByText('Renewable')).toBeVisible();
    await expect(firstCard.getByText('CO₂ Savings')).toBeVisible();
  });

  test('[S3-04] "Best Balance" has recommended visual indicator', async () => {
    await expect(qd.getRecommendedBadge()).toBeVisible();
    // Verify it's on the Balanced card (which has ring-blue-500 border)
    const balancedCard = qd.getScenarioCards().filter({ hasText: 'Balanced' });
    await expect(balancedCard.getByText('Recommended')).toBeVisible();
  });

  test('[S3-05] "View Full Design" expands inline', async () => {
    await qd.clickViewFullDesign(0);
    // BOM table should now be visible within the card
    await expect(qd.page.getByText('Bill of Materials')).toBeVisible();
  });

  test('[S3-06] Expanded view contains BOM table', async () => {
    await qd.clickViewFullDesign(0);
    await expect(qd.page.getByText('Bill of Materials')).toBeVisible();
    // Check BOM table has rows
    const bomTable = qd.page.locator('table').first();
    await expect(bomTable).toBeVisible();
    await expect(bomTable.getByRole('cell', { name: 'Solar PV' })).toBeVisible();
  });

  test('[S3-07] Expanded view contains 24h load/gen chart', async () => {
    await qd.clickViewFullDesign(0);
    await expect(qd.page.getByText('24-Hour Load vs Generation')).toBeVisible();
  });

  test('[S3-08] Expanded view contains cost breakdown pie', async () => {
    await qd.clickViewFullDesign(0);
    await expect(qd.page.getByText('Capital Cost Breakdown')).toBeVisible();
  });

  test('[S3-09] "Download Full Report" opens lead capture modal', async () => {
    await qd.clickDownloadReport(0);
    await expect(qd.getLeadModal()).toBeVisible();
    await expect(qd.page.getByText('Get Your Full Report')).toBeVisible();
  });

  test('[S3-10] Lead capture: email required validation', async () => {
    await qd.clickDownloadReport(0);
    await qd.getLeadNameInput().fill('Test User');
    await qd.getConsentCheckbox().check();
    // Submit without email
    await qd.submitLeadCapture();
    await expect(qd.page.getByText('Valid email address is required')).toBeVisible();
  });

  test('[S3-11] Lead capture: name required validation', async () => {
    await qd.clickDownloadReport(0);
    await qd.getLeadEmailInput().fill('test@example.com');
    await qd.getConsentCheckbox().check();
    // Submit without name
    await qd.submitLeadCapture();
    await expect(qd.page.getByText(/Name is required/)).toBeVisible();
  });

  test('[S3-12] Lead capture: consent required validation', async () => {
    await qd.clickDownloadReport(0);
    await qd.getLeadNameInput().fill('Test User');
    await qd.getLeadEmailInput().fill('test@example.com');
    // Submit without consent
    await qd.submitLeadCapture();
    await expect(qd.page.getByText('Please agree to receive your design report')).toBeVisible();
  });

  test('[S3-13] Submit creates simulation (POST intercepted)', async ({ page }) => {
    await qd.clickDownloadReport(0);
    await qd.fillLeadCapture({ name: 'Test User', email: 'test@example.com' });

    const simRequest = page.waitForRequest('**/api/v1/hybrid/simulations');
    await qd.submitLeadCapture();
    const req = await simRequest;
    expect(req.method()).toBe('POST');
  });

  test('[S3-14] Submit attaches contact (POST intercepted)', async ({ page }) => {
    await qd.clickDownloadReport(0);
    await qd.fillLeadCapture({ name: 'Test User', email: 'test@example.com' });

    const contactRequest = page.waitForRequest('**/api/v1/hybrid/simulations/*/contact');
    await qd.submitLeadCapture();
    const req = await contactRequest;
    expect(req.method()).toBe('POST');
    const body = req.postDataJSON();
    expect(body.email).toBe('test@example.com');
    expect(body.fullName).toBe('Test User');
    expect(body.consent).toBe(true);
  });

  test('[S3-15] "Customize" navigates to Fine Tune mode', async () => {
    await qd.clickCustomize(0);
    // Should switch to Fine Tune mode (wizard with step indicators)
    await expect(qd.page.getByText('Fine Tune')).toBeVisible();
  });
});
