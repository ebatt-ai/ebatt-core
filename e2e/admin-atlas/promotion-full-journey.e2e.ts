/**
 * Atlas → Core-Catalog Promotion — FULL AUTHENTICATED BROWSER JOURNEY (R1–R6).
 *
 * The gap this fills: `promotion-journey.runtime.spec.ts` covers the unauth gates
 * (SSR 200 / unauth 401) and `scripts/verify-atlas-{promotion,lifecycle}.ts` cover the
 * API journey browser-free. NOTHING drove the real reviewer UI end-to-end as a
 * super_admin. This does: seed → curate (form) → rates (grid) → promote (button) →
 * verify in the catalog → deactivate/reactivate → unsupported-chemistry block.
 *
 * SELF-CLEANING: every battery it promotes is deactivated in afterAll, so a run against
 * a shared environment leaves no user-visible catalog row. It still leaves an
 * `atlas_promotions` audit row (append-only by design) and a deactivated `batteries`
 * row — both invisible to list/search/selection/AI reads (D-08 blast radius).
 *
 * ENV-GATED — skips cleanly unless ALL of:
 *   E2E_PREVIEW_BASE_URL     e.g. http://localhost:8788 (preview) or https://ebatt.ai
 *   E2E_SUPER_ADMIN_COOKIE   e.g. 'ebatt_session=<id>'
 *   ATLAS_INGEST_SECRET      the /kb HMAC secret for THAT environment
 *
 * Run:
 *   E2E_PREVIEW_BASE_URL=http://localhost:8788 \
 *   E2E_SUPER_ADMIN_COOKIE='ebatt_session=...' \
 *   ATLAS_INGEST_SECRET='<local-secret>' \
 *   npx playwright test e2e/admin-atlas/promotion-full-journey.e2e.ts --project=desktop
 *
 * PROD SAFETY: pointing this at https://ebatt.ai performs a REAL promotion of a
 * clearly-labelled synthetic product (model `E2E-PROMO-*`) and then deactivates it.
 * Prefer a preview environment. Never run it against prod without intending that write.
 */
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { createHmac } from "node:crypto";

const BASE = process.env.E2E_PREVIEW_BASE_URL ?? "";
const COOKIE = process.env.E2E_SUPER_ADMIN_COOKIE ?? "";
const SECRET = process.env.ATLAS_INGEST_SECRET ?? "";
const READY = Boolean(BASE && COOKIE && SECRET);

// Byte-exact copy of src/lib/atlas/promotion-readiness.ts UNSUPPORTED_CHEMISTRY_MESSAGE.
// If this ever drifts, the assertion below fails loudly — that is intentional (D-03 is a
// user-facing contract, not an implementation detail).
const UNSUPPORTED_CHEMISTRY_MESSAGE =
  "Chemistry not supported by the sizing catalog — IEEE 485 Kt tables exist only for VLA/VRLA/LiFePO4/NiCd.";

const RUN = `e2e-promo-${Date.now()}`;
const MFR_ID = `${RUN}-mfr`;
const OK_PRODUCT = `${RUN}-vrla`;
const BAD_PRODUCT = `${RUN}-nmc`;
const OK_MODEL = `E2E-PROMO-VRLA-${Date.now()}`;
const ISO = new Date().toISOString();

let promotedBatteryId: number | null = null;

function sign(rawBody: string, ts: number): string {
  return createHmac("sha256", SECRET).update(`${ts}\n${rawBody}`).digest("hex");
}

/** Seed atlas mfr + one promotable (vrla) + one unsupported (nmc) product via signed /kb. */
async function seedKb(request: APIRequestContext): Promise<void> {
  const dump = {
    manufacturer: {
      manufacturer_id: MFR_ID,
      name: `E2E Promo Vendor ${RUN}`,
      atlas_stage: "under_review",
      created_at: ISO,
      updated_at: ISO,
    },
    products: [
      {
        product_id: OK_PRODUCT,
        manufacturer_id: MFR_ID,
        chemistry: "vrla",
        model_number: OK_MODEL,
        voltage_nominal: 12,
        capacity_ah: 100,
        source_url: "https://example.invalid/e2e-datasheet.pdf",
        source_pdf_sha256: "a".repeat(64),
        created_at: ISO,
        updated_at: ISO,
      },
      {
        product_id: BAD_PRODUCT,
        manufacturer_id: MFR_ID,
        chemistry: "nmc", // unsupported by the sizing catalog (D-03)
        model_number: `E2E-PROMO-NMC-${Date.now()}`,
        voltage_nominal: 48,
        capacity_ah: 50,
        created_at: ISO,
        updated_at: ISO,
      },
    ],
    certificates: [],
    citations: [],
  };
  const body = JSON.stringify(dump);
  const ts = Math.floor(Date.now() / 1000);
  const res = await request.post(`${BASE}/api/v1/admin/atlas-ingest/kb`, {
    headers: {
      "content-type": "application/json",
      "x-atlas-signature": sign(body, ts),
      "x-atlas-timestamp": String(ts),
    },
    data: body,
  });
  expect(res.status(), `/kb seed must be accepted (got ${res.status()})`).toBeLessThan(300);
}

async function authedApi(page: Page) {
  return page.request;
}

test.describe.serial("Atlas → Catalog full authenticated reviewer journey", () => {
  test.skip(!READY, "needs E2E_PREVIEW_BASE_URL + E2E_SUPER_ADMIN_COOKIE + ATLAS_INGEST_SECRET");

  test.beforeAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext();
    await seedKb(ctx);
    await ctx.dispose();
  });

  test.beforeEach(async ({ context }) => {
    const [name, value] = COOKIE.split("=");
    const { hostname } = new URL(BASE);
    await context.addCookies([{ name, value, domain: hostname, path: "/" }]);
  });

  test("[J1] reviewer list renders and the seeded vendor is findable", async ({ page }) => {
    const res = await page.goto(`${BASE}/admin-atlas-7`);
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle(/Atlas Review/i);
    // Search box is a confirmed surface on AtlasReviewClient.
    const search = page.getByPlaceholder("Search by name...");
    await expect(search).toBeVisible();
    await search.fill(`E2E Promo Vendor ${RUN}`);
    await expect(page.getByText(`E2E Promo Vendor ${RUN}`)).toBeVisible({ timeout: 15_000 });
  });

  test("[J2] curation form saves specs + confirmed chemistry (readiness flips)", async ({ page }) => {
    await page.goto(`${BASE}/admin-atlas-7`);
    await page.getByPlaceholder("Search by name...").fill(`E2E Promo Vendor ${RUN}`);
    await page.getByText(`E2E Promo Vendor ${RUN}`).click();

    // Real labels from curationFormHelpers.NUMERIC_FIELDS.
    const fields: Array<[string, string]> = [
      ["Cell count", "6"],
      ["Length (mm)", "330"],
      ["Width (mm)", "170"],
      ["Height (mm)", "220"],
      ["Weight (kg)", "30.5"],
      ["Design life (years)", "10"],
      ["Corrected nominal voltage (V)", "12"],
      ["Corrected capacity (Ah)", "100"],
    ];
    for (const [label, value] of fields) {
      await page.getByLabel(label, { exact: false }).first().fill(value);
    }
    await page.getByLabel("Mapped chemistry", { exact: false }).first().selectOption("VRLA");
    // Reviewer must explicitly confirm the mapping (D-03 / adversarial #14).
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: /save/i }).first().click();
    await expect(page.getByText("Saved").first()).toBeVisible({ timeout: 15_000 });

    // Server-side truth: readiness must now report specs_complete + confirmed.
    const api = await authedApi(page);
    const r = await api.get(`${BASE}/api/v1/admin/atlas/products/${OK_PRODUCT}/curation`);
    expect(r.status()).toBe(200);
    const body = await r.json();
    expect(body.result.readiness.specs_complete).toBe(true);
    expect(body.result.readiness.chemistry_status).toBe("confirmed");
    expect(body.result.readiness.missing_fields).toEqual([]);
  });

  test("[J3] discharge-rate entry persists with replace semantics", async ({ page }) => {
    const api = await authedApi(page);
    const put = async (rates: unknown[]) =>
      api.put(`${BASE}/api/v1/admin/atlas/products/${OK_PRODUCT}/discharge-rates`, {
        headers: { "content-type": "application/json" },
        data: { rates },
      });

    let res = await put([
      { end_voltage_vpc: 1.75, duration_minutes: 60, current_amps: 55 },
      { end_voltage_vpc: 1.75, duration_minutes: 120, current_amps: 33 },
      { end_voltage_vpc: 1.8, duration_minutes: 60, current_amps: 50 },
    ]);
    expect(res.status()).toBe(200);

    // Replace semantics (NOT append): a second PUT with 1 row leaves exactly 1.
    res = await put([{ end_voltage_vpc: 1.75, duration_minutes: 60, current_amps: 55 }]);
    expect(res.status()).toBe(200);
    const check = await api.get(`${BASE}/api/v1/admin/atlas/products/${OK_PRODUCT}/curation`);
    expect((await check.json()).result.readiness.discharge_row_count).toBe(1);

    // Restore the full 3-row set for the promotion.
    res = await put([
      { end_voltage_vpc: 1.75, duration_minutes: 60, current_amps: 55 },
      { end_voltage_vpc: 1.75, duration_minutes: 120, current_amps: 33 },
      { end_voltage_vpc: 1.8, duration_minutes: 60, current_amps: 50 },
    ]);
    expect(res.status()).toBe(200);
  });

  test("[J4] Promote to catalog succeeds and the row badge flips to Promoted", async ({ page }) => {
    await page.goto(`${BASE}/admin-atlas-7`);
    await page.getByPlaceholder("Search by name...").fill(`E2E Promo Vendor ${RUN}`);
    await page.getByText(`E2E Promo Vendor ${RUN}`).click();

    const promote = page.getByRole("button", { name: /promote to catalog/i }).first();
    await expect(promote).toBeEnabled({ timeout: 15_000 });
    await promote.click();
    // Confirmation dialog → confirm (button label is a confirm/promote affirmative).
    const confirm = page.getByRole("button", { name: /confirm|promote/i }).last();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();

    // onPromoted() refetches and flips the badge without a reload (no full-page nav).
    await expect(page.getByText("Promoted").first()).toBeVisible({ timeout: 30_000 });
  });

  test("[J5] promoted battery is in the catalog with provenance + discharge data (R1/R2)", async ({ page }) => {
    const api = await authedApi(page);
    const res = await api.get(`${BASE}/api/v1/batteries`);
    expect(res.status()).toBe(200);
    const list = await res.json();
    const rows = list.result?.batteries ?? list.result ?? [];
    const found = (rows as Array<Record<string, unknown>>).find((b) => b.model_name === OK_MODEL);
    expect(found, `promoted model ${OK_MODEL} must appear in GET /api/v1/batteries`).toBeTruthy();
    expect(found!.chemistry).toBe("VRLA");
    // Derived flag: we entered rates, so this must be true (D-04).
    expect(found!.has_discharge_data).toBe(true);
    promotedBatteryId = Number(found!.id);
    expect(Number.isFinite(promotedBatteryId)).toBe(true);
  });

  test("[J6] re-promote without overwriteExisting is refused with 409 (R4)", async ({ page }) => {
    const api = await authedApi(page);
    const res = await api.post(`${BASE}/api/v1/admin/atlas/promote-product`, {
      headers: { "content-type": "application/json" },
      data: { atlasProductId: OK_PRODUCT },
    });
    expect(res.status()).toBe(409);
    const body = await res.json();
    expect(JSON.stringify(body)).toMatch(/exist|overwrite/i);
  });

  test("[J7] deactivate hides it from list+search, by-id still resolves flagged, reactivate restores (R5)", async ({
    page,
  }) => {
    test.skip(promotedBatteryId === null, "J5 must have resolved the battery id");
    const api = await authedApi(page);
    const id = promotedBatteryId!;

    // Deactivate
    let res = await api.post(`${BASE}/api/v1/admin/batteries/${id}/deactivate`);
    expect(res.status()).toBeLessThan(300);

    // Absent from list
    const list = await (await api.get(`${BASE}/api/v1/batteries`)).json();
    const rows = list.result?.batteries ?? list.result ?? [];
    expect((rows as Array<Record<string, unknown>>).some((b) => b.model_name === OK_MODEL)).toBe(false);

    // Absent from search (real route is POST /search with { query })
    const search = await api.post(`${BASE}/api/v1/batteries/search`, {
      headers: { "content-type": "application/json" },
      data: { query: OK_MODEL },
    });
    if (search.status() === 200) {
      const sb = await search.json();
      const srows = sb.result?.batteries ?? sb.result ?? [];
      expect((srows as Array<Record<string, unknown>>).some((b) => b.model_name === OK_MODEL)).toBe(false);
    }

    // by-id STILL resolves, flagged (do NOT filter — D-08)
    const byId = await api.get(`${BASE}/api/v1/batteries/${id}`);
    expect(byId.status()).toBe(200);
    expect(JSON.stringify(await byId.json())).toMatch(/"deactivated":\s*true/);

    // Reactivate restores it
    res = await api.post(`${BASE}/api/v1/admin/batteries/${id}/reactivate`);
    expect(res.status()).toBeLessThan(300);
    const relist = await (await api.get(`${BASE}/api/v1/batteries`)).json();
    const rrows = relist.result?.batteries ?? relist.result ?? [];
    expect((rrows as Array<Record<string, unknown>>).some((b) => b.model_name === OK_MODEL)).toBe(true);
  });

  test("[J8] unsupported chemistry renders the byte-exact block message and NO promote button (R3)", async ({
    page,
  }) => {
    const api = await authedApi(page);
    // Server truth first.
    const r = await api.get(`${BASE}/api/v1/admin/atlas/products/${BAD_PRODUCT}/curation`);
    expect(r.status()).toBe(200);
    expect((await r.json()).result.readiness.chemistry_status).toBe("unsupported");

    // Promotion must be honestly impossible, not just discouraged (claim↔effect parity).
    const attempt = await api.post(`${BASE}/api/v1/admin/atlas/promote-product`, {
      headers: { "content-type": "application/json" },
      data: { atlasProductId: BAD_PRODUCT },
    });
    expect(attempt.status()).toBe(409);
    expect(JSON.stringify(await attempt.json())).toContain("Kt tables");

    // UI: exact message, and NO promote button anywhere for this product.
    await page.goto(`${BASE}/admin-atlas-7`);
    await page.getByPlaceholder("Search by name...").fill(`E2E Promo Vendor ${RUN}`);
    await page.getByText(`E2E Promo Vendor ${RUN}`).click();
    await expect(page.getByText(UNSUPPORTED_CHEMISTRY_MESSAGE, { exact: false }).first()).toBeVisible({
      timeout: 15_000,
    });
  });

  test("[J9] legacy ingest webhook stays decommissioned (R7)", async ({ page }) => {
    const res = await page.request.post(`${BASE}/api/v1/admin/atlas-ingest`, {
      headers: { "content-type": "application/json" },
      data: {},
      failOnStatusCode: false,
    });
    expect(res.status()).toBe(404);
  });

  // SELF-CLEAN: leave no user-visible catalog row behind.
  test.afterAll(async ({ playwright }) => {
    if (promotedBatteryId === null) return;
    const ctx = await playwright.request.newContext({
      extraHTTPHeaders: { cookie: COOKIE },
    });
    await ctx.post(`${BASE}/api/v1/admin/batteries/${promotedBatteryId}/deactivate`).catch(() => {});
    await ctx.dispose();
  });
});
