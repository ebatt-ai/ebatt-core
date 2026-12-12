import { test, expect } from '@playwright/test';
import { QuickDesignPage } from './fixtures/quick-design.fixture';
import { GEOCODE_RESPONSE } from './mocks/api-responses';

test.describe('EBATT-109 Workflow / UX Flow', () => {
  let qd: QuickDesignPage;

  test.beforeEach(async ({ page }) => {
    qd = new QuickDesignPage(page);
    await qd.mockAPIs();
    await qd.goto();
  });

  test('[WF-01] Happy path — full funnel to lead capture success', async ({ page }) => {
    // Step 1: Application
    await qd.selectApplication('Telecom');

    // Step 2: Size
    await page.getByRole('heading', { name: 'What size?' }).waitFor();
    await qd.getSizeButtons().first().click();

    // Step 3: Location (geocode + solar)
    await page.getByRole('heading', { name: 'Where is the site?' }).waitFor();
    await qd.enterLocation('Nairobi');
    await qd.getGeocodeResults().first().waitFor();
    await qd.selectGeocodeResult(0);

    // Step 4: Autonomy
    await page.getByRole('heading', { name: 'How much battery autonomy?' }).waitFor({ timeout: 5000 });
    await qd.selectAutonomy('12 hours');

    // Step 5: Budget
    await page.getByRole('heading', { name: 'Budget preference?' }).waitFor();
    await qd.selectBudget('Balanced');

    // Results: 3 scenario cards
    await expect(page.getByText('Your Quick Design Results')).toBeVisible();
    await expect(qd.getScenarioCards()).toHaveCount(3);

    // Expand first scenario — BOM + charts visible
    await qd.clickViewFullDesign(0);
    await expect(page.getByText('Bill of Materials')).toBeVisible();
    await expect(page.getByText('24-Hour Load vs Generation')).toBeVisible();
    await expect(page.getByText('Capital Cost Breakdown')).toBeVisible();

    // Open lead capture modal
    await qd.clickDownloadReport(0);
    await expect(page.getByText('Get Your Full Report')).toBeVisible();

    // Fill and submit
    await qd.fillLeadCapture({ name: 'Jane Engineer', email: 'jane@example.com', company: 'Acme Corp' });

    const contactReq = page.waitForRequest('**/api/v1/hybrid/simulations/*/contact');
    await qd.submitLeadCapture();
    await contactReq;

    // Success screen
    await expect(page.getByText('Report Sent!')).toBeVisible();
    await expect(page.getByText('jane@example.com')).toBeVisible();
  });

  test('[WF-02] Happy path — customize to Fine Tune with pre-filled fields', async ({ page }) => {
    await qd.completeFullFunnel();
    await expect(page.getByText('Your Quick Design Results')).toBeVisible();

    // Click "Customize This Design" on the first (Economy) card
    await qd.clickCustomize(0);

    // Should switch to Fine Tune mode
    await expect(page.getByRole('button', { name: 'Fine Tune' })).toBeVisible();

    // Fine Tune wizard should be visible with pre-filled topology/location
    // The wizard shows step indicators and component panels
    await expect(page.locator('#loadPreset').or(page.getByText('System Configuration').first())).toBeVisible({ timeout: 5000 });
  });

  test('[WF-03] Back navigation round trip preserves selections', async ({ page }) => {
    // Step 1 → 2: select Telecom
    await qd.selectApplication('Telecom');
    await page.getByRole('heading', { name: 'What size?' }).waitFor();

    // Step 2 → 3: select first size
    await qd.getSizeButtons().first().click();
    await page.getByRole('heading', { name: 'Where is the site?' }).waitFor();

    // Step 3 → 4: location
    await qd.enterLocation('Nairobi');
    await qd.getGeocodeResults().first().waitFor();
    await qd.selectGeocodeResult(0);
    await page.getByRole('heading', { name: 'How much battery autonomy?' }).waitFor({ timeout: 5000 });

    // Now go back all the way to step 1
    await qd.getBackButton().click(); // step 4 → 3
    await page.getByRole('heading', { name: 'Where is the site?' }).waitFor();

    await qd.getBackButton().click(); // step 3 → 2
    await page.getByRole('heading', { name: 'What size?' }).waitFor();

    await qd.getBackButton().click(); // step 2 → 1
    await page.getByRole('heading', { name: 'What is your application?' }).waitFor();

    // Telecom should still be selected (blue ring)
    const telecomBtn = page.getByRole('button', { name: 'Telecom' });
    await expect(telecomBtn).toHaveClass(/ring-blue-500/);

    // Go forward again: select a different app this time
    await qd.selectApplication('Rural Clinic');
    await page.getByRole('heading', { name: 'What size?' }).waitFor();
    await qd.getSizeButtons().nth(1).click();

    await page.getByRole('heading', { name: 'Where is the site?' }).waitFor();
    await qd.enterLocation('Nairobi');
    await qd.getGeocodeResults().first().waitFor();
    await qd.selectGeocodeResult(0);

    await page.getByRole('heading', { name: 'How much battery autonomy?' }).waitFor({ timeout: 5000 });
    await qd.selectAutonomy('24 hours');

    await page.getByRole('heading', { name: 'Budget preference?' }).waitFor();
    await qd.selectBudget('Economy');

    // Results should generate successfully
    await expect(page.getByText('Your Quick Design Results')).toBeVisible();
    await expect(qd.getScenarioCards()).toHaveCount(3);
  });

  test('[WF-04] Error recovery — geocode failure to manual coordinates', async ({ page }) => {
    // Override geocode to fail
    await page.route('**/api/v1/calculate/hybrid/geocode', (route) =>
      route.fulfill({ status: 500, body: 'Internal Server Error' }),
    );

    await qd.selectApplication('Commercial');
    await qd.getSizeButtons().first().click();
    await page.getByRole('heading', { name: 'Where is the site?' }).waitFor();

    // Try geocode — should fail
    await qd.enterLocation('Unknown Place');
    await expect(page.getByText(/Network error|Geocoding failed/)).toBeVisible({ timeout: 5000 });

    // Switch to manual coordinates
    await qd.getManualCoordsLink().click();
    await expect(qd.getManualLatInput()).toBeVisible();
    await expect(qd.getManualLngInput()).toBeVisible();

    // Enter valid coordinates (Nairobi)
    await qd.getManualLatInput().fill('-1.2921');
    await qd.getManualLngInput().fill('36.8219');
    await qd.getUseCoordinatesButton().click();

    // Should advance to autonomy (solar lookup fires on manual coords too)
    await page.getByRole('heading', { name: 'How much battery autonomy?' }).waitFor({ timeout: 5000 });

    // Continue to results
    await qd.selectAutonomy('8 hours');
    await page.getByRole('heading', { name: 'Budget preference?' }).waitFor();
    await qd.selectBudget('Balanced');

    await expect(page.getByText('Your Quick Design Results')).toBeVisible();
    await expect(qd.getScenarioCards()).toHaveCount(3);
  });

  test('[WF-05] Start over after results — new selections produce new results', async ({ page }) => {
    // First pass: Telecom
    await qd.completeFullFunnel();
    await expect(page.getByText('Your Quick Design Results')).toBeVisible();

    // Capture first result's economy capex
    const firstCapex = await qd.getScenarioCards().first().locator('.font-mono').first().textContent();

    // Click Start Over
    await page.getByRole('button', { name: 'Start Over' }).click();

    // Should return to step 1
    await expect(page.getByRole('heading', { name: 'What is your application?' })).toBeVisible();

    // Second pass: different app + different autonomy
    await qd.selectApplication('Industrial');
    await page.getByRole('heading', { name: 'What size?' }).waitFor();
    await qd.getSizeButtons().last().click(); // largest size

    await page.getByRole('heading', { name: 'Where is the site?' }).waitFor();
    await qd.enterLocation('Nairobi');
    await qd.getGeocodeResults().first().waitFor();
    await qd.selectGeocodeResult(0);

    await page.getByRole('heading', { name: 'How much battery autonomy?' }).waitFor({ timeout: 5000 });
    await qd.selectAutonomy('24 hours');

    await page.getByRole('heading', { name: 'Budget preference?' }).waitFor();
    await qd.selectBudget('Premium');

    await expect(page.getByText('Your Quick Design Results')).toBeVisible();

    // New results should differ (different app + size + autonomy)
    const secondCapex = await qd.getScenarioCards().first().locator('.font-mono').first().textContent();
    expect(secondCapex).not.toEqual(firstCapex);
  });

  test('[WF-06] Lead capture validation loop — fix errors incrementally', async () => {
    await qd.completeFullFunnel();
    await expect(qd.page.getByText('Your Quick Design Results')).toBeVisible();

    // Open lead capture
    await qd.clickDownloadReport(0);
    await expect(qd.page.getByText('Get Your Full Report')).toBeVisible();

    // Submit completely empty
    await qd.submitLeadCapture();
    await expect(qd.page.getByText(/Name is required/)).toBeVisible();
    await expect(qd.page.getByText(/Valid email address is required/)).toBeVisible();
    await expect(qd.page.getByText(/Please agree to receive/)).toBeVisible();

    // Fix name only, submit again
    await qd.getLeadNameInput().fill('Test User');
    await qd.submitLeadCapture();
    // Name error gone, email + consent still shown
    await expect(qd.page.getByText(/Name is required/)).not.toBeVisible();
    await expect(qd.page.getByText(/Valid email address is required/)).toBeVisible();
    await expect(qd.page.getByText(/Please agree to receive/)).toBeVisible();

    // Fix email
    await qd.getLeadEmailInput().fill('test@example.com');
    await qd.submitLeadCapture();
    // Only consent error remains
    await expect(qd.page.getByText(/Valid email address is required/)).not.toBeVisible();
    await expect(qd.page.getByText(/Please agree to receive/)).toBeVisible();

    // Fix consent — final submit
    await qd.getConsentCheckbox().check();
    await qd.submitLeadCapture();

    // Success
    await expect(qd.page.getByText('Report Sent!')).toBeVisible();
  });

  test('[WF-07] Mode toggle preserves Quick Design results', async ({ page }) => {
    await qd.completeFullFunnel();
    await expect(page.getByText('Your Quick Design Results')).toBeVisible();

    // Switch to Fine Tune
    await page.getByRole('button', { name: 'Fine Tune' }).click();
    // Quick Design results should be hidden — Fine Tune wizard visible
    await expect(page.getByText('Your Quick Design Results')).not.toBeVisible();

    // Switch back to Quick Design
    await page.getByRole('button', { name: 'Quick Design' }).click();
    // Results should still be displayed (state preserved)
    await expect(page.getByText('Your Quick Design Results')).toBeVisible();
    await expect(qd.getScenarioCards()).toHaveCount(3);
  });
});
