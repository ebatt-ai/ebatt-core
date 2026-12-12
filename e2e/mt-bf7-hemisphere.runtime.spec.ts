/**
 * EBATT-644 §8.A Part 2 — the hemisphere-aware offline climate fallback as a REAL
 * BROWSER on a real Workers preview.
 *
 * The module and engine are proved browser-free by
 * `scripts/verify-mt-bf7-hemisphere.ts` (RA-644a..d). This file proves the
 * user-observable path: when the NASA POWER lookup fails, Quick Design runs
 * `getSolarFallback` in the browser and posts the resulting `pv.monthlyKtm` /
 * `pv.ambientTemp` to `/api/v1/hybrid/simulations`. Those arrays are the
 * observable read — the quick-design UI never renders the monthly values as
 * text — so nothing here asserts rendered numbers.
 *
 *   B1 Nelson (−41.27, 173.28): the posted arrays are the T9 literals, both
 *      peaking in January.
 *   B2 northern mirror (+41.27): the posted arrays are today's unchanged
 *      temperate literals, peaking in July. This control proves B1 is the
 *      hemisphere shift and not some other path.
 *
 * Routes installed before navigation: solar-lookup → 500 (forces the fallback),
 * simulations POST → record the body and answer 503 (no D1 writes, no rate
 * limit; the existing verification-failed UI state is not asserted),
 * quick-design/events → 200 (no analytics rows). `qd.mockAPIs()` is deliberately
 * NOT called: it would stub solar-lookup to 200 and defeat the test.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts:38`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). A run where every case SKIPPED is not an acceptance.
 */
import { test, expect, type Page } from "@playwright/test";
import { QuickDesignPage } from "./fixtures/quick-design.fixture";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** Nelson at −41.27: the shifted temperate arrays (spec T9). */
const NELSON_KTM = [0.53, 0.50, 0.46, 0.42, 0.38, 0.36, 0.38, 0.40, 0.44, 0.47, 0.50, 0.52];
const NELSON_TEMP = [21, 20, 16, 11, 6, 3, 2, 3, 7, 11, 15, 19];
/** The unchanged northern temperate arrays the +41.27 control must receive. */
const TEMPERATE_KTM = [0.38, 0.40, 0.44, 0.47, 0.50, 0.52, 0.53, 0.50, 0.46, 0.42, 0.38, 0.36];
const TEMPERATE_TEMP = [2, 3, 7, 11, 15, 19, 21, 20, 16, 11, 6, 3];

const AUTONOMY_TIMEOUT_MS = 15_000;
const POST_TIMEOUT_MS = 60_000;

interface PostedPv {
  monthlyKtm: number[];
  ambientTemp: number[];
}

/** Installs the fallback-forcing stubs and returns the recorded simulation POST bodies. */
async function installRoutes(page: Page): Promise<Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/api/v1/calculate/hybrid/solar-lookup", (route) =>
    route.fulfill({ status: 500, body: "Error" }),
  );
  await page.route("**/api/v1/hybrid/simulations", (route) => {
    if (route.request().method() === "POST") {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: '{"success":false}',
      });
    }
    return route.continue();
  });
  await page.route("**/api/v1/quick-design/events", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: '{"success":true}' }),
  );
  return bodies;
}

/** Drive the Quick Design flow to the results page at the given manual coordinates. */
async function runFlow(qd: QuickDesignPage, lat: string, lng: string): Promise<void> {
  await qd.goto();
  await qd.selectApplication("Telecom");
  await qd.getSizeButtons().first().click();
  await qd.page.getByRole("heading", { name: "Where is the site?" }).waitFor();
  await qd.enterManualCoords(lat, lng);
  await qd.page
    .getByRole("heading", { name: "How much battery autonomy?" })
    .waitFor({ timeout: AUTONOMY_TIMEOUT_MS });
  await qd.selectAutonomy("8 hours");
  await qd.selectBudget("Balanced");
}

function pvOf(body: Record<string, unknown>): PostedPv | null {
  return (body.pv as PostedPv | undefined) ?? null;
}

/** Index of the first maximum (month index, 0 = January). */
function firstMaxMonth(values: number[]): number {
  return values.indexOf(Math.max(...values));
}

test.describe("EBATT-644 hemisphere-aware climate fallback", () => {
  test("B1 — Nelson posts Dec–Feb-peaking fallback arrays", async ({ page }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    const qd = new QuickDesignPage(page);
    const bodies = await installRoutes(page);

    await runFlow(qd, "-41.27", "173.28");

    await expect
      .poll(() => bodies.filter((body) => pvOf(body) != null).length, { timeout: POST_TIMEOUT_MS })
      .toBeGreaterThan(0);

    const withPv = bodies.filter((body) => pvOf(body) != null);
    for (const body of withPv) {
      const pv = pvOf(body);
      expect(body.latitude).toBe(-41.27);
      expect(pv?.monthlyKtm).toEqual(NELSON_KTM);
      expect(pv?.ambientTemp).toEqual(NELSON_TEMP);
      expect(firstMaxMonth(pv?.monthlyKtm ?? [])).toBe(0);
      expect(firstMaxMonth(pv?.ambientTemp ?? [])).toBe(0);
    }
  });

  test("B2 — northern mirror posts today's unchanged temperate arrays", async ({ page }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    const qd = new QuickDesignPage(page);
    const bodies = await installRoutes(page);

    await runFlow(qd, "41.27", "173.28");

    await expect
      .poll(() => bodies.filter((body) => pvOf(body) != null).length, { timeout: POST_TIMEOUT_MS })
      .toBeGreaterThan(0);

    const withPv = bodies.filter((body) => pvOf(body) != null);
    for (const body of withPv) {
      const pv = pvOf(body);
      expect(body.latitude).toBe(41.27);
      expect(pv?.monthlyKtm).toEqual(TEMPERATE_KTM);
      expect(pv?.ambientTemp).toEqual(TEMPERATE_TEMP);
      expect(firstMaxMonth(pv?.monthlyKtm ?? [])).toBe(6);
      expect(firstMaxMonth(pv?.ambientTemp ?? [])).toBe(6);
    }
  });
});
