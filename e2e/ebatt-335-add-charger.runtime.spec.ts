/**
 * EBATT-335 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers preview (not a vitest mock), that the Add Charger (DCSC) wiring on the
 * IEEE 485 results footer mounts, prefills, and persists on the live edge
 * (green vitest ≠ working edge — cf. drawings-500, #304).
 *
 *   RA-1 (surface, authed UI): after a real IEEE 485 sizing, the "Add Charger"
 *        button is visible; clicking it mounts the drawer (role="dialog") with a
 *        NON-EMPTY prefilled continuous load row (#dc-load-power-1) — proving the
 *        memoised prefill reached the DOM, not a 500/blank.
 *   RA-2 (persist, authed API — the edge proof): a direct
 *        PATCH /api/v1/projects/{id} with a representative DcSystemResultSnapshot +
 *        { stage:3, stageStatuses:{"3":"complete"} } → 2xx (not 500); a follow-up
 *        GET /api/v1/projects/{id} returns project.dcSystemResult non-null with
 *        requirement.optimumChargerContinuousRatingA present; the client-sent
 *        stageStatuses is accepted (2xx) and ignored (EBATT-545 D5). An unmigrated
 *        column would 500 on write or drop the field on read (P07 migration 0070 is
 *        the dependency).
 *   RA-3 (document, authed API): POST /api/v1/doc-register/save (multipart,
 *        docType=DCSC_REPORT, status=S0, a small PDF + its sha256) → 2xx with a
 *        docRegisterId — re-proving z.enum(DOC_TYPES_V2) accepts DCSC_REPORT from
 *        this new caller.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). Every case is authenticated (the calculator calc + the
 * project/doc-register routes are auth-gated) so it also requires
 * E2E_SESSION_COOKIE; RA-2/RA-3 additionally require E2E_PROJECT_ID (a project the
 * seeded session owns). Auto-discovered by the `**\/*.runtime.spec.ts` glob; runs
 * NON-BLOCKING in e2e-runtime-acceptance.yml — NOT an in-dispatch gate (the
 * local-preview hang #333 has blocked in-dispatch runtime probing on every
 * client-only sprint of this program).
 *
 * ROUTE DEVIATION (documented, load-bearing): spec §3 names the route
 * `/tools?tab=battery`, but src/app/tools/page.tsx is a STATIC landing page with
 * NO tab handling — the IEEE 485 calculator (CosmicIEEE485SizingCalculator, which
 * hosts the Add Charger footer) renders at /tools/ieee-485-battery-sizing. This
 * spec uses that real route (the same correction the ebatt-323 runtime spec made
 * for the identical component). The deployer's §8.A crash-safety probe should
 * target /tools/ieee-485-battery-sizing for a meaningful proof of the modified
 * surface (a /tools probe only proves the landing page renders).
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-321/323 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const PROJECT_ID = process.env.E2E_PROJECT_ID;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. Every §8.A case here is authenticated.";

const PROJECT_SKIP_REASON =
  "requires E2E_PROJECT_ID — a project id the seeded session owns, for the " +
  "authenticated PATCH/GET/save round-trip.";

/** The 9-field DcSystemNumericOutputs a DCSC recommend returns. */
const REQUIREMENT = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2000,
  totalEnergyDemandWh: 2000,
  designEnergyDemandWh: 2400,
  optimumBatteryCapacityAh: 100,
  continuousLoadCurrentA: 41.67,
  optimumChargerContinuousRatingA: 42.4,
};

/** A representative DcSystemResultSnapshot (P07 shape) for the RA-2 write. */
const SNAPSHOT = {
  requirement: REQUIREMENT,
  cheapest: null,
  smallest: null,
  candidateCount: 0,
  input: {
    nominalBatteryVoltage: 48,
    depthOfDischargePercent: 85,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    rechargeRatePercent: 10,
  },
  savedAt: "2026-07-20T00:00:00Z",
};

/** A minimal PDF and its precomputed SHA-256 (the doc-register/save contract
 *  re-verifies the digest server-side). */
const PDF_BYTES = "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF";
const PDF_SHA256 =
  "5685e2d63d2a3b750e0850b8654c06f87fe9a1b138525deef264166e4152efbc";

test("[RA-1] IEEE 485 sizing → Add Charger opens a prefilled DCSC drawer", async ({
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

  // A route-2xx here is itself part of the §8.A guard (green CI ≠ live edge).
  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // Drive a minimal full-span sizing so a standing load is derived (start 0,
  // end 180 spans the whole cycle → a non-zero prefill). Prefix/role locators
  // keep the fragile UI leg resilient (ebatt-323 idiom).
  await page.locator('input[id^="load-power-"]').first().fill("10");
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
  await page
    .getByRole("button", { name: "Calculate Battery Capacity" })
    .click();

  // After a sizing, the Add Charger action appears in the right-panel footer.
  const addBtn = page.getByRole("button", { name: "Add Charger" });
  await expect(addBtn).toBeVisible({ timeout: 60_000 });
  await addBtn.click();

  // The DCSC drawer mounts prefilled: the continuous load-power field carries
  // the derived standing-load watts (non-empty — proves the memoised prefill
  // reached the DOM, not a blank/500).
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await expect(dialog.locator("#dc-load-power-1")).not.toHaveValue("");
  // Shared-stack invariant (2026-08-14 flatten): the environment form —
  // voltage select included — is co-visible with the load table in one scroll.
  await expect(dialog.locator("#dc-env-voltage")).toBeVisible();
});

test("[RA-2] PATCH project with the DCSC snapshot → GET returns it (client stageStatuses ignored, D5)", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.skip(!PROJECT_ID, PROJECT_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  const patchRes = await context.request.patch(
    `/api/v1/projects/${PROJECT_ID}`,
    {
      data: {
        dcSystemResult: SNAPSHOT,
        stage: 3,
        stageStatuses: { "3": "complete" },
      },
    },
  );
  expect(
    patchRes.status() >= 200 && patchRes.status() < 300,
    `PATCH returned ${patchRes.status()} (expected 2xx, not 500 — an unmigrated column would 500 here)`,
  ).toBe(true);

  const getRes = await context.request.get(`/api/v1/projects/${PROJECT_ID}`);
  expect(getRes.ok(), `GET returned ${getRes.status()}`).toBe(true);
  const body = (await getRes.json()) as {
    result?: { project?: Record<string, unknown> };
    project?: Record<string, unknown>;
  };
  const project = (body.result?.project ?? body.project ?? {}) as {
    dcSystemResult?: {
      requirement?: { optimumChargerContinuousRatingA?: number };
    } | null;
  };
  expect(project.dcSystemResult, "dcSystemResult should persist").toBeTruthy();
  expect(
    project.dcSystemResult?.requirement?.optimumChargerContinuousRatingA,
    "charger rating should survive the round-trip",
  ).toBeDefined();
  // EBATT-545 (D5): a DC system result is not D5 evidence and the server ignores the
  // client's stageStatuses; the PATCH's 2xx above proves the key is still accepted.
});

test("[RA-3] POST doc-register/save DCSC_REPORT/S0 → 2xx with a docRegisterId", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.skip(!PROJECT_ID, PROJECT_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  const saveRes = await context.request.post("/api/v1/doc-register/save", {
    multipart: {
      pdfBlob: {
        name: "report.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(PDF_BYTES),
      },
      projectId: PROJECT_ID!,
      docType: "DCSC_REPORT",
      status: "S0",
      sha256: PDF_SHA256,
      title: "DC System Configuration",
    },
  });
  expect(
    saveRes.status() >= 200 && saveRes.status() < 300,
    `doc-register/save returned ${saveRes.status()} (expected 2xx — proves DOC_TYPES_V2 accepts DCSC_REPORT)`,
  ).toBe(true);
  const body = (await saveRes.json()) as {
    result?: { docRegisterId?: string };
    docRegisterId?: string;
  };
  expect(body.result?.docRegisterId ?? body.docRegisterId).toBeTruthy();
});
