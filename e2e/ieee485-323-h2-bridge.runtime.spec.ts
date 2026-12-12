/**
 * EBATT-323 §8.A runtime acceptance (Sprint 3, FINAL) — the cross-stage artifact
 * that proves, on a REAL Workers preview (not a vitest mock), that the IEEE 485 →
 * H₂ ventilation bridge works on the live edge:
 *
 *   §8.A #1 (authed API): POST the `bridge` shape to /api/v1/ventilation/design for
 *          a VRLA sizing → 200, with bridgeData.hydrogenProductionRate > 0 and a
 *          hybridSplit present — the derived design the UI persists is real, not a
 *          green-CI mock (cf. drawings-500, #304).
 *   §8.A #2 (authed API): the same body with batteryType "lithium" → 400
 *          "Chemistry does not produce hydrogen" (route.ts:120-125) — the lithium
 *          branch the UI gates on is enforced server-side.
 *   §8.A #3 (authed UI): on /tools/ieee-485-battery-sizing, after a VRLA sizing the
 *          "Derive H₂ ventilation from this sizing" button is visible; clicking it
 *          (room dims supplied) renders a VentilationDesignSummary with a fan-system
 *          figure and ≥1 compliance Pill.
 *
 * This drives a REAL Chromium against a REAL Workers runtime (opennextjs preview /
 * wrangler dev, or an external preview via E2E_PREVIEW_BASE_URL). It self-skips
 * unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided, AND — for
 * every case below, which is authenticated — a seeded session cookie is supplied
 * via E2E_SESSION_COOKIE. It is a NON-BLOCKING CI / manual artifact, not an
 * in-dispatch gate: the standing local-preview hang (#333 / iwo-dbos-stack#43) has
 * blocked in-dispatch runtime probing on every client-only sprint of this program.
 *
 * Prerequisites:
 *   npx playwright install chromium --with-deps
 *   E2E_PREVIEW_BASE_URL=<deployed preview>  (or the local preview:local config)
 *   E2E_SESSION_COOKIE=<opaque ebatt_session value for a seeded/known user>
 *   npm run test:e2e:runtime                 (uses playwright.preview.config.ts)
 *
 * playwright.preview.config.ts globs **\/*.runtime.spec.ts, so this file is
 * auto-discovered — no config edit.
 *
 * NOTE (deviation from spec §8.A path): the spec proposed
 * `e2e/preview/ieee485-h2-bridge.spec.ts`, which neither matches the config's
 * testMatch glob (`**\/*.runtime.spec.ts`) nor lives in a real directory, so it
 * would never be collected. Corrected to this filename per the planner.
 * The IEEE 485 page route is `/tools/ieee-485-battery-sizing` (the spec's
 * `/tools/ieee485-sizing` does not exist — verified against src/app/tools/).
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-321 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
// EBATT-371 Sprint 2: one shared owner of the "was the compute accepted?"
// verdict, so the three specs that drive this calculator cannot drift apart.
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. Every §8.A case here is authenticated (the bridge route " +
  "is auth-gated); an unauthenticated run would only prove a 401.";

/** The verified bridge body from spec §8.A, parameterised on battery type. */
const bridgeBody = (batteryType: string) => ({
  bridge: {
    ieee485Result: { cellsInSeries: 24, requiredCellCapacity: 200 },
    roomParams: {
      roomLength: 6,
      roomWidth: 4,
      roomHeight: 3,
      temperatureCelsius: 25,
      altitudeMeters: 0,
      chargingMethod: "Float",
    },
    batteryType,
  },
});

test("[§8.A #1] POST bridge (VRLA, authed) → 200 with hydrogen + hybridSplit", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  const res = await context.request.post("/api/v1/ventilation/design", {
    data: bridgeBody("vrla"),
  });
  expect(
    res.status(),
    `expected 200 for a VRLA bridge derive, got ${res.status()}`,
  ).toBe(200);

  const body = (await res.json()) as {
    result?: {
      bridgeData?: { hydrogenProductionRate?: number };
      hybridSplit?: unknown;
    };
  };
  expect(body.result?.bridgeData?.hydrogenProductionRate ?? 0).toBeGreaterThan(0);
  expect(body.result?.hybridSplit).toBeDefined();
});

test("[§8.A #2] POST bridge (lithium, authed) → 400 chemistry does not produce hydrogen", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  const res = await context.request.post("/api/v1/ventilation/design", {
    data: bridgeBody("lithium"),
  });
  expect(
    res.status(),
    `expected 400 for the lithium branch, got ${res.status()}`,
  ).toBe(400);

  const body = await res.json();
  expect(JSON.stringify(body).toLowerCase()).toContain(
    "does not produce hydrogen",
  );
});

test("[§8.A #3] IEEE 485 results → Derive → VentilationDesignSummary renders", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  // The cosmic calculator (which carries the derive/save UI) renders on the Worker
  // runtime — a route-2xx here is itself part of the §8.A guard (green CI ≠ live).
  const resp = await page.goto("/tools/ieee-485-battery-sizing");
  expect(resp, "GET /tools/ieee-485-battery-sizing returned no response").not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // Drive a minimal VRLA sizing. Load-field ids are stable prefixes; the battery
  // type defaults to "vrla". (Fragile UI leg — resilient prefix/role locators.)
  await page.getByRole("button", { name: "+ Add Load" }).click();
  await page.locator('input[id^="load-power-"]').first().fill("10");
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
  // EBATT-371 §2.3: every locator above lands on the PRE-SEEDED row, while
  // `+ Add Load` appended a SECOND row seeded at zero power — which the server
  // rejects at loads.1.power, leaving the whole result block unmounted. Its
  // start/end defaults (0 → 60) are already valid.
  await page.locator('input[id^="load-power-"]').last().fill("10");
  await clickCalculateAndAssertAccepted(page);

  // After a sizing, the derive action appears in the right-panel footer.
  const deriveBtn = page.getByRole("button", {
    name: "Derive H₂ ventilation from this sizing",
  });
  await expect(deriveBtn).toBeVisible({ timeout: 60_000 });
  await deriveBtn.click();

  // A room-params form may appear when no project room dims are present; fill and
  // confirm it if so, then assert the summary.
  const roomLength = page.locator('input[id^="vent-room-length"]').first();
  if (await roomLength.isVisible().catch(() => false)) {
    await roomLength.fill("6");
    await page.locator('input[id^="vent-room-width"]').first().fill("4");
    await page.locator('input[id^="vent-room-height"]').first().fill("3");
    await page.getByRole("button", { name: "Derive ventilation" }).click();
  }

  await expect(page.getByText("Fan system")).toBeVisible({ timeout: 60_000 });
  const compliancePills = page.locator(
    '[data-testid="vent-compliance"] >> text=/EN 50272-2|IEC/',
  );
  expect(await compliancePills.count()).toBeGreaterThan(0);
});
