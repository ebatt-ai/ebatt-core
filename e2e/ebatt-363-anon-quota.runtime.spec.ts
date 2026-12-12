/**
 * EBATT-363 §8.A runtime acceptance (Sprint 3) — proves, on a REAL Workers
 * preview (not a vitest mock), that POST /api/v1/calculate/ieee485 serves
 * ANONYMOUS callers, that the `ebatt_anon_sid` cookie round-trips through a
 * real browser cookie jar, and that the durable D1 quota engages at three free
 * uses (green vitest ≠ working edge — cf. drawings-500, #304).
 *
 *   §8.A #1 — a fresh context POSTs a valid IEEE 485 body and gets 200 +
 *             success:true (the route used to 401 every anonymous caller).
 *   §8.A #2 — after #1 the context holds `ebatt_anon_sid` with a UUID value.
 *             Guards the silent-never-engages failure of spec §2.1: if the
 *             cookie does not round-trip, every request mints a fresh anon id
 *             and the quota can never bind.
 *   §8.A #3 — four sequential POSTs in one context: 1-3 return 200 with
 *             X-Anon-Quota-Remaining 2, 1, 0; call 4 returns 429 with
 *             error.type === "rate_limit_exceeded".
 *   §8.A #4 — the UI leg: drive the calculator to a result and assert the
 *             SaveChip renders. Same surface as runtime-registry rows 15/16.
 *   §8.A #5 — a SECOND fresh context still computes after the first exhausted
 *             its budget. If this fails an IP key is in the path, which would
 *             turn registry rows 21/22/26 red (spec §2.5).
 *
 * Each assertion is its own `test()` on purpose: Playwright gives every test a
 * fresh BrowserContext → fresh cookie jar → fresh anon id → its own budget of
 * three, so the blocks cannot starve each other (R-5).
 *
 * This self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG,
 * set by playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). It is auto-discovered by the `**\/*.runtime.spec.ts`
 * glob and runs NON-BLOCKING in e2e-runtime-acceptance.yml — NOT an in-dispatch
 * gate (the local-preview hang #333 / iwo-dbos-stack#43 has blocked in-dispatch
 * runtime probing on every client-only sprint of this program). The in-dispatch
 * gate is the browser-free `npm run verify:runtime:anon-quota` probe instead.
 *
 * HONEST STATUS AT AUTHORING TIME: this file has never been executed on any
 * runtime. It follows the proven ebatt-328-save-chip idiom, but "compiles and
 * mirrors a working pattern" is not "passes". The API-layer assertions (#1-#3)
 * were separately proven against live production by the Sprint 2 deployer.
 *
 * The Secure attribute on `ebatt_anon_sid` is expected to survive plain
 * http://localhost because Chromium treats localhost as a trustworthy origin.
 * If #2 fails, do NOT drop Secure — that weakens the production cookie.
 * Escalate; any fix must be preview-only.
 */
import { test, expect } from "@playwright/test";
// EBATT-371 Sprint 2: one shared owner of the "was the compute accepted?"
// verdict, so the three specs that drive this calculator cannot drift apart.
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const API_PATH = "/api/v1/calculate/ieee485";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const FREE_USES = 3;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** Satisfies ieee485InputSchema (src/lib/calculations/shared/schemas.ts:24-36).
 *  Kept as a literal, matching scripts/verify-ebatt-363-anon-quota-runtime.ts. */
const VALID_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 500,
      current: (500 * 1000) / 48, // kW convention: power is 500 kW (EBATT-488 / #769)
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "Runtime probe load",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
};

interface CalcProbe {
  status: number;
  remaining: string | null;
  limit: string | null;
  success: unknown;
  errorType: unknown;
}

/**
 * POST from INSIDE the page so the browser cookie jar sends and stores
 * `ebatt_anon_sid` — an APIRequestContext (`request.post`) uses a separate jar
 * and would not prove the browser round-trip that §8.A #2 is about.
 */
async function postCalc(
  page: import("@playwright/test").Page,
): Promise<CalcProbe> {
  return page.evaluate(
    async ([path, body]) => {
      const res = await fetch(path as string, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      let parsed: unknown = null;
      try {
        parsed = await res.json();
      } catch {
        /* a non-JSON body is itself an assertion failure surface below */
      }
      const shaped = parsed as
        | { success?: unknown; error?: { type?: unknown } }
        | null;
      return {
        status: res.status,
        remaining: res.headers.get("x-anon-quota-remaining"),
        limit: res.headers.get("x-anon-quota-limit"),
        success: shaped?.success ?? null,
        errorType: shaped?.error?.type ?? null,
      };
    },
    [API_PATH, VALID_BODY] as const,
  );
}

/** Drive the Cosmic IEEE 485 calculator to a sizing result (mirrors the proven
 *  ebatt-328-save-chip / ieee485-323-h2-bridge idiom). */
async function computeSizing(page: import("@playwright/test").Page): Promise<void> {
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
}

test("[§8.A #1] anonymous POST /api/v1/calculate/ieee485 returns 200, not 401", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  const probe = await postCalc(page);
  expect(probe.status, `expected 200 for an anonymous calc, got ${probe.status}`).toBe(200);
  expect(probe.success).toBe(true);
  expect(probe.limit).toBe(String(FREE_USES));
});

test("[§8.A #2] the anon cookie round-trips through a real browser cookie jar", async ({
  page,
  context,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(PAGE_PATH);
  await postCalc(page);

  const cookies = await context.cookies();
  const anon = cookies.find((c) => c.name === ANON_COOKIE_NAME);
  expect(
    anon,
    `${ANON_COOKIE_NAME} absent from the jar — every request would mint a fresh ` +
      "anon id and the quota could never engage (spec §2.1)",
  ).toBeDefined();
  expect(anon!.value).toMatch(UUID_RE);
  expect(anon!.httpOnly).toBe(true);
});

test("[§8.A #3] the quota engages: three 200s then a 429 in one context", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(PAGE_PATH);

  const expectedRemaining = ["2", "1", "0"];
  for (let i = 0; i < FREE_USES; i++) {
    const probe = await postCalc(page);
    expect(probe.status, `call ${i + 1} of ${FREE_USES} should still be allowed`).toBe(200);
    expect(probe.success).toBe(true);
    expect(probe.remaining, `X-Anon-Quota-Remaining after call ${i + 1}`).toBe(
      expectedRemaining[i],
    );
  }

  const rejected = await postCalc(page);
  expect(rejected.status, "the 4th anonymous calc must be refused").toBe(429);
  expect(rejected.errorType).toBe("rate_limit_exceeded");
});

test("[§8.A #4] the UI leg still computes anonymously and renders the SaveChip", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(PAGE_PATH);
  await computeSizing(page);

  // Consumes 1 of this context's 3 free uses; the remaining 2 are unused.
  const chip = page.getByTestId("ieee485-save-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).toHaveText("Save to project");
});

test("[§8.A #5] the quota is keyed per anon id, not per IP", async ({ browser }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(180_000);

  // Context A burns its whole budget.
  const contextA = await browser.newContext();
  try {
    const pageA = await contextA.newPage();
    await pageA.goto(PAGE_PATH);
    for (let i = 0; i < FREE_USES; i++) await postCalc(pageA);
    const exhausted = await postCalc(pageA);
    expect(exhausted.status, "context A should be out of free uses").toBe(429);
  } finally {
    await contextA.close();
  }

  // Context B shares the IP but not the cookie jar, so it must still compute.
  // A 429 here means an IP key shipped (spec §2.5 — registry rows 21/22/26).
  const contextB = await browser.newContext();
  try {
    const pageB = await contextB.newPage();
    await pageB.goto(PAGE_PATH);
    const fresh = await postCalc(pageB);
    expect(
      fresh.status,
      "a second browser context on the same IP was refused — the quota is IP-keyed",
    ).toBe(200);
    expect(fresh.remaining).toBe(String(FREE_USES - 1));
  } finally {
    await contextB.close();
  }
});
