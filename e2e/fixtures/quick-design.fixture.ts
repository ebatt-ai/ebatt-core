import { type Page, type Locator, expect } from '@playwright/test';
import {
  GEOCODE_RESPONSE,
  SOLAR_LOOKUP_RESPONSE,
  MATCH_PRODUCTS_RESPONSE,
  SIMULATION_RESULT_RESPONSE,
  CONTACT_CAPTURE_RESPONSE,
} from '../mocks/api-responses';

/**
 * Page Object for the Quick Design flow.
 * Encapsulates all interactions with the 5-step wizard and results page.
 */
export class QuickDesignPage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  /** Navigate to the Quick Design page */
  async goto(): Promise<void> {
    await this.page.goto('/hybrid-calculator?mode=quick-design');
    await this.page.waitForLoadState('domcontentloaded');
    // Wait for Quick Design content to render
    await this.page.getByText('What is your application?').waitFor({ timeout: 15000 });
  }

  /** Set up API route mocks for deterministic testing */
  async mockAPIs(): Promise<void> {
    await this.page.route('**/api/v1/calculate/hybrid/geocode', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(GEOCODE_RESPONSE) }),
    );
    await this.page.route('**/api/v1/calculate/hybrid/solar-lookup', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SOLAR_LOOKUP_RESPONSE) }),
    );
    await this.page.route('**/api/v1/calculate/hybrid/match-products', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MATCH_PRODUCTS_RESPONSE) }),
    );
    await this.page.route('**/api/v1/hybrid/simulations', (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SIMULATION_RESULT_RESPONSE) });
      }
      return route.continue();
    });
    await this.page.route('**/api/v1/hybrid/simulations/*/contact', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CONTACT_CAPTURE_RESPONSE) }),
    );
  }

  // ── Step 1: Application Selection ──

  getApplicationCards(): Locator {
    return this.page.locator('button').filter({ has: this.page.locator('[role="img"]') });
  }

  async selectApplication(name: string): Promise<void> {
    await this.page.getByRole('button', { name }).click();
  }

  // ── Step 2: Size Selection ──

  getSizeButtons(): Locator {
    // Scope to the section below "What size?" heading
    const sizeSection = this.page.getByRole('heading', { name: 'What size?' }).locator('..');
    return sizeSection.locator('.grid button');
  }

  async selectSize(label: string): Promise<void> {
    await this.page.getByRole('button', { name: label }).click();
  }

  // ── Step 3: Location ──

  getLocationInput(): Locator {
    return this.page.getByPlaceholder('e.g. Nairobi, Kenya');
  }

  getSearchButton(): Locator {
    return this.page.getByRole('button', { name: /^Search/ });
  }

  getGpsButton(): Locator {
    return this.page.getByRole('button', { name: /Use My Location|Locating/ });
  }

  getGeocodeResults(): Locator {
    return this.page.locator('.border.border-slate-700.rounded-lg button');
  }

  getManualCoordsLink(): Locator {
    return this.page.getByText('Enter coordinates manually');
  }

  getManualLatInput(): Locator {
    return this.page.locator('#manual-lat');
  }

  getManualLngInput(): Locator {
    return this.page.locator('#manual-lng');
  }

  getUseCoordinatesButton(): Locator {
    return this.page.getByRole('button', { name: 'Use Coordinates' });
  }

  getSolarConfirmation(): Locator {
    return this.page.getByText('Solar data loaded');
  }

  getSolarFallbackBadge(): Locator {
    return this.page.getByText('Solar data unavailable');
  }

  async enterLocation(query: string): Promise<void> {
    await this.getLocationInput().fill(query);
    await this.getSearchButton().click();
  }

  async selectGeocodeResult(index: number): Promise<void> {
    await this.getGeocodeResults().nth(index).click();
  }

  async enterManualCoords(lat: string, lng: string): Promise<void> {
    await this.getManualCoordsLink().click();
    await this.getManualLatInput().fill(lat);
    await this.getManualLngInput().fill(lng);
    await this.getUseCoordinatesButton().click();
  }

  // ── Step 4: Autonomy ──

  getAutonomyPills(): Locator {
    return this.page.locator('.flex.flex-wrap.gap-3 button');
  }

  async selectAutonomy(label: string): Promise<void> {
    await this.page.getByRole('button', { name: label, exact: true }).click();
  }

  // ── Step 5: Budget ──

  getBudgetCards(): Locator {
    // The grid with 3 budget options, excluding the Back button
    return this.page.locator('.grid.grid-cols-1.sm\\:grid-cols-3 button');
  }

  async selectBudget(label: string): Promise<void> {
    await this.page.getByRole('button', { name: label }).click();
  }

  // ── Results ──

  getScenarioCards(): Locator {
    return this.page.locator('.grid.grid-cols-1.sm\\:grid-cols-3 > div');
  }

  getRecommendedBadge(): Locator {
    return this.page.getByText('Recommended');
  }

  getVerifyingSpinner(): Locator {
    return this.page.getByText('Verifying...');
  }

  getVerifiedBadge(): Locator {
    return this.page.getByText('Verified by simulation');
  }

  getRefinedBadge(): Locator {
    return this.page.getByText('Refined estimate');
  }

  async clickViewFullDesign(index: number): Promise<void> {
    const card = this.getScenarioCards().nth(index);
    await card.getByRole('button', { name: /View Full Design/ }).click();
  }

  async clickDownloadReport(index: number): Promise<void> {
    const card = this.getScenarioCards().nth(index);
    await card.getByRole('button', { name: 'Download Full Report' }).click();
  }

  async clickCustomize(index: number): Promise<void> {
    const card = this.getScenarioCards().nth(index);
    await card.getByRole('button', { name: 'Customize This Design' }).click();
  }

  // ── Lead Capture Modal ──

  getLeadModal(): Locator {
    return this.page.locator('.fixed.inset-0.z-50');
  }

  getLeadNameInput(): Locator {
    return this.page.locator('#lead-name');
  }

  getLeadEmailInput(): Locator {
    return this.page.locator('#lead-email');
  }

  getLeadCompanyInput(): Locator {
    return this.page.locator('#lead-company');
  }

  getConsentCheckbox(): Locator {
    return this.page.getByRole('checkbox');
  }

  getSubmitButton(): Locator {
    return this.page.getByRole('button', { name: /Send My Report|Sending/ });
  }

  async fillLeadCapture(data: { name: string; email: string; company?: string; consent?: boolean }): Promise<void> {
    await this.getLeadNameInput().fill(data.name);
    await this.getLeadEmailInput().fill(data.email);
    if (data.company) {
      await this.getLeadCompanyInput().fill(data.company);
    }
    if (data.consent !== false) {
      await this.getConsentCheckbox().check();
    }
  }

  async submitLeadCapture(): Promise<void> {
    await this.getSubmitButton().click();
  }

  // ── BOM & Vendors ──

  getBOMTable(): Locator {
    return this.page.locator('table').first();
  }

  getMatchedProductsTable(): Locator {
    return this.page.locator('h4:has-text("Matched Products") + table, h4:has-text("Matched Products") ~ table').first();
  }

  getVendorCards(): Locator {
    return this.page.locator('.rounded-lg.border.border-slate-700.bg-slate-800\\/40');
  }

  getRequestQuoteButtons(): Locator {
    return this.page.getByRole('button', { name: 'Request Quote' });
  }

  // ── Back navigation ──

  getBackButton(): Locator {
    return this.page.getByRole('button', { name: /Back/ });
  }

  // ── Convenience: complete full funnel ──

  async completeFullFunnel(): Promise<void> {
    await this.selectApplication('Telecom');
    await this.page.waitForTimeout(200);

    // Step 2: Select size (first button in the grid)
    await this.page.getByRole('heading', { name: 'What size?' }).waitFor();
    const sizeButtons = this.getSizeButtons();
    await sizeButtons.first().click();

    // Step 3: Enter location
    await this.page.getByRole('heading', { name: 'Where is the site?' }).waitFor();
    await this.enterLocation('Nairobi');
    await this.getGeocodeResults().first().waitFor();
    await this.selectGeocodeResult(0);
    // Wait for solar data + step advance
    await this.page.getByRole('heading', { name: 'How much battery autonomy?' }).waitFor({ timeout: 5000 });

    // Step 4: Select autonomy
    await this.selectAutonomy('8 hours');

    // Step 5: Select budget
    await this.page.getByRole('heading', { name: 'Budget preference?' }).waitFor();
    await this.selectBudget('Balanced');
  }
}
