/**
 * EBATT-329 §8.A runtime acceptance (Sprint 3, FINAL) — the artifact that proves,
 * on a REAL Workers preview (not a vitest mock), that the restored Cosmic H₂
 * calculator's three server-backed workflow legs work on the live edge:
 *
 *   §8.A #1 (authed API, quote round-trip): POST /api/v1/quotes with the shape the
 *          "Request quote" button sends ({ sourceType: "h2_venting_calculator",
 *          title, sourceDataJson }) → 2xx (not 500), response `result.id` a
 *          non-empty string — the quote button's server leg is real, not a
 *          green-CI mock (cf. drawings-500, #304).
 *   §8.A #2 (authed API, doc save): POST /api/v1/doc-register/save (multipart: a
 *          small PDF blob, a projectId, docType=H2VENT, status=S0, and the REAL
 *          sha256 the route recomputes and compares) → 2xx, `success === true`
 *          with a non-empty `result.docRegisterId` — the SaveChip's server leg
 *          (`useSaveToProject`) persists on the edge.
 *   §8.A #3 (authed UI): GET /tools/hydrogen-venting-calculator → 2xx/3xx (not
 *          5xx — itself part of the guard); the cosmic variant renders, and after
 *          driving a minimal sizing the result block shows the Request quote, Get
 *          Expert Review, and Save-to-project (h2-save-chip) affordances.
 *
 * This drives a REAL Chromium / real HTTP against a REAL Workers runtime
 * (opennextjs preview / wrangler dev, or an external preview via
 * E2E_PREVIEW_BASE_URL). It self-skips unless the Workers-runtime config ran it
 * (E2E_RUNTIME_CONFIG, set by playwright.preview.config.ts) or an external preview
 * URL is provided, AND — for every case below, which is authenticated — a seeded
 * session cookie is supplied via E2E_SESSION_COOKIE. It is a NON-BLOCKING CI /
 * manual artifact, not an in-dispatch gate: the standing local-preview hang
 * (#333 / iwo-dbos-stack#43) has blocked in-dispatch runtime probing on every
 * client-only sprint of this program.
 *
 * Prerequisites:
 *   npx playwright install chromium --with-deps
 *   E2E_PREVIEW_BASE_URL=<deployed preview>  (or the local preview:local config)
 *   E2E_SESSION_COOKIE=<opaque ebatt_session value for a seeded/known user>
 *   E2E_PROJECT_ID=<uuid of a project the seeded user owns>   (optional — the save
 *          route falls back to the caller's own default project on an unowned or
 *          missing projectId per EBATT-216 Sprint 6, so a placeholder still works)
 *   npm run test:e2e:runtime                 (uses playwright.preview.config.ts)
 *
 * playwright.preview.config.ts globs **\/*.runtime.spec.ts, so this file is
 * auto-discovered — no config edit. The preview must serve the cosmic H₂ variant
 * (readUiFlag() → ui="cosmic"), which is what preview/prod serve.
 */
import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias
// here, matching the ieee485-323-h2-bridge runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

// The save route falls back to the caller's own default project when this id is
// unowned/missing (EBATT-216 Sprint 6), so the placeholder keeps the test
// self-contained when no seeded project id is supplied.
const PROJECT_ID =
  process.env.E2E_PROJECT_ID ?? "00000000-0000-0000-0000-000000000000";

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. Every §8.A case here is authenticated (quotes, " +
  "doc-register, and the calculator page are auth-gated); an unauthenticated run " +
  "would only prove a 401.";

/** The H₂ quote body shape the "Request quote" button sends (spec §8.A #1). */
const h2QuoteBody = () => ({
  sourceType: "h2_venting_calculator",
  title: "H₂ Venting — e2e runtime probe",
  sourceDataJson: JSON.stringify({
    calculationType: "h2_venting",
    batteryType: "VRLA",
    numCells: 24,
    batteryCapacity: 200,
    roomLength: 6,
    roomWidth: 4,
    roomHeight: 3,
  }),
});

test("[§8.A #1] POST /api/v1/quotes (H₂, authed) → 2xx with result.id", async ({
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

  const res = await context.request.post("/api/v1/quotes", {
    data: h2QuoteBody(),
  });
  expect(
    res.status() >= 200 && res.status() < 300,
    `expected 2xx (not 500) for an H₂ quote create, got ${res.status()}`,
  ).toBe(true);

  const body = (await res.json()) as { result?: { id?: string } };
  const id = body.result?.id;
  expect(typeof id === "string" && id.length > 0, "result.id must be a non-empty string").toBe(
    true,
  );
});

test("[§8.A #2] POST /api/v1/doc-register/save (H2VENT, authed) → 2xx success + docRegisterId", async ({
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

  // A minimal PDF payload; the route recomputes sha256 server-side and rejects a
  // mismatch, so the hash must be the REAL digest of the bytes we post.
  const pdf = Buffer.from(
    "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<<>>\n%%EOF\n",
    "utf-8",
  );
  const sha256 = createHash("sha256").update(pdf).digest("hex");

  const res = await context.request.post("/api/v1/doc-register/save", {
    multipart: {
      pdfBlob: {
        name: "report.pdf",
        mimeType: "application/pdf",
        buffer: pdf,
      },
      projectId: PROJECT_ID,
      docType: "H2VENT",
      status: "S0",
      sha256,
      title: "H₂ Venting — e2e runtime probe",
    },
  });
  expect(
    res.status() >= 200 && res.status() < 300,
    `expected 2xx (not 500) for an H2VENT doc save, got ${res.status()}`,
  ).toBe(true);

  const body = (await res.json()) as {
    success?: boolean;
    result?: { docRegisterId?: string };
  };
  expect(body.success, "response success must be true").toBe(true);
  const docRegisterId = body.result?.docRegisterId;
  expect(
    typeof docRegisterId === "string" && docRegisterId.length > 0,
    "result.docRegisterId must be a non-empty string",
  ).toBe(true);
});

test("[§8.A #3] Cosmic H₂ page renders + result block exposes quote/expert/save affordances", async ({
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

  // A route-2xx/3xx here is itself part of the §8.A guard (green CI ≠ live edge).
  const resp = await page.goto("/tools/hydrogen-venting-calculator");
  expect(resp, "GET /tools/hydrogen-venting-calculator returned no response").not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // Drive a minimal sizing. The Cosmic H₂ result computes reactively from the
  // inputs (no explicit "calculate" button), so filling the stable-id fields is
  // what surfaces the result block. Fragile UI leg — resilient id/testId/role
  // locators, generous timeouts.
  /**
   * EBATT-367: fill a Cosmic H₂ input, WAITING for it to exist first.
   *
   * The previous form guarded on `isVisible()`, which — unlike `fill()`,
   * `waitFor()` and `expect().toBeVisible()` — does NOT auto-wait. The calculator
   * is `dynamic(..., { ssr: false, loading: () => null })`
   * (`src/components/tools/HydrogenVentingCalculator.tsx:14-20`), so at ~270ms
   * nothing is mounted yet, every fill was skipped, `hasUserInteracted` never
   * flipped (`src/hooks/useH2VentingCalculatorState.ts:181-182`), no compute POST
   * was issued and the `{apiResult && ...}` block owning `h2-save-chip`
   * (`CosmicHydrogenVentingCalculator.tsx:499,592`) never rendered. Registry row 17.
   *
   * A skipped fill must NOT look like a successful step: if the field never
   * appears, that is the finding, and it is reported here rather than 60s later
   * as a confusing absence of a downstream affordance.
   */
  const HYDRATION_TIMEOUT_MS = 30_000;

  const fill = async (id: string, value: string) => {
    const el = page.locator(`#${id}`).first();
    await el.waitFor({ state: "visible", timeout: HYDRATION_TIMEOUT_MS });
    await el.fill(value);
  };
  await fill("h2-num-cells", "24");
  await fill("h2-capacity", "200");
  await fill("h2-length", "6");
  await fill("h2-width", "4");
  await fill("h2-height", "3");

  // The three restored affordances live in the {apiResult && (...)} result block.
  // EBATT-367: this is also the proof that the interaction-gated compute fired.
  // Without the waiting fills above, a regression re-breaking them would once
  // again surface only as a confusing 60s absence of `h2-save-chip`.
  // The effect debounces 400ms (useH2VentingCalculatorState.ts:207,226) and the
  // guard is `if (!hasUserInteracted) return;` (:181-182).
  await expect(
    page.getByTestId("h2-save-chip"),
    "h2-save-chip should appear once the debounced compute returns — if the five " +
      "fills above succeeded but this is absent, the defect is in the result block, " +
      "not the fill (EBATT-367 §2.8)",
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page.getByRole("button", { name: /Request quote|Requesting/ }),
    "Request quote button should be visible",
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page.getByRole("button", { name: "Get Expert Review" }),
    "Get Expert Review button should be visible",
  ).toBeVisible({ timeout: 60_000 });
});
