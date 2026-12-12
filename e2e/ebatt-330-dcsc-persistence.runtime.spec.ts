/**
 * EBATT-330 §8.A runtime acceptance (Sprint 4, FINAL) — proves, on a REAL
 * Workers preview (not a vitest mock), that the DC System Configurator
 * SaveChip + AttachToProjectModal wiring mounts, opens, and persists on the
 * live edge (green vitest ≠ working edge — cf. drawings-500, #304).
 *
 *   §8.A #1 (structural, auth-stubbed): drive the DCSC wizard to a
 *          recommendation (auth + calculate + recommend stubbed via page.route),
 *          assert the SaveChip (data-testid="dcsc-save-chip") renders "Save to
 *          project", and that clicking it with no active project opens the shared
 *          AttachToProjectModal ("Save to a project" dialog).
 *   §8.A #2 (auth-stubbed save round-trip, route-intercepted): with auth +
 *          projects + doc-register/save + the project PATCH stubbed, pick a
 *          project in the modal and assert BOTH RA-2 (POST /api/v1/doc-register/
 *          save with docType=DCSC_REPORT) AND RA-1 (PATCH /api/v1/projects/{id}
 *          with stage:3 + dcSystemResult and no stageStatuses) FIRE,
 *          then the chip flips to "Saved to … ✓" with a /projects/{id} link.
 *          This is the authoritative guard for the B1 fix — it proves the save +
 *          persist run against the just-attached project id rather than
 *          no-opping on the stale project=null closure the spec's §5 sample would
 *          have captured.
 *
 * The AUTHENTICATED D1 round-trip variant of RA-1 (write via PATCH, then GET →
 * dcSystemResult deep-equals, proving
 * migration 0070 landed on the edge) requires the ebatt-321 seeded-session
 * cookie harness (SESSION_CONFIG.COOKIE_NAME + a D1 seed script) and is run in
 * CI, not encoded here — these two page.route cases forge no session (ebatt-305/
 * ebatt-328 idiom) so they need no seeded D1.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). Auto-discovered by the `**\/*.runtime.spec.ts` glob;
 * runs NON-BLOCKING in e2e-runtime-acceptance.yml — NOT an in-dispatch gate (the
 * local-preview hang #333 has blocked in-dispatch runtime probing on every
 * client-only sprint of this program).
 */
import { test, expect } from "@playwright/test";
// Sprint 2 owns the CTA literal; import it rather than re-declaring a second
// copy that can drift from the component (EBATT-368 Sprint 4 plan §3 Phase 2).
import { SIGN_IN_CTA_TEXT } from "./fixtures/dcsc-gate-state";
// Sprint 5 owns the counting auth stub + its byte-identical body, shared with
// ebatt-305 so the two rows cannot drift apart (EBATT-368 Sprint 5 plan §4 P1).
import {
  installAuthCheckCounter,
  withAuthProbeDiagnostics,
} from "./fixtures/dcsc-auth-probe";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/dc-system-configurator";
/** Pre-click gate assertion budget — see `driveToRecommendation` (EBATT-368). */
const GATE_ASSERT_TIMEOUT_MS = 10_000;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** The 9-field DcSystemNumericOutputs the calculate + recommend routes return. */
const REQUIREMENT = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 1000,
  totalEnergyDemandWh: 8000,
  designEnergyDemandWh: 9000,
  optimumBatteryCapacityAh: 200,
  continuousLoadCurrentA: 20,
  optimumChargerContinuousRatingA: 30,
};

/** Stub auth + the two server calcs, then drive the wizard to a recommendation.
 *  candidateCount:0 keeps the recommend fixture minimal (no catalog payload to
 *  forge); DcRecommendationCards renders its safe empty state and the SaveChip
 *  still renders below it — enough to exercise the save/persist wiring. */
async function driveToRecommendation(
  page: import("@playwright/test").Page,
): Promise<void> {
  // EBATT-368 Sprint 5: the same body this helper has always served, now behind
  // a COUNTING handler. Both [§8.A #1] and [§8.A #2] run through here, so both
  // gain the measurement; neither test's own assertions are touched.
  const authProbe = await installAuthCheckCounter(page);
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: REQUIREMENT }),
    }),
  );
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          requirement: REQUIREMENT,
          recommendation: {
            cheapest: null,
            smallest: null,
            candidateCount: 0,
            deliveryEstimated: false,
          },
          skippedOriginRows: 0,
        },
      }),
    }),
  );

  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // Default state has one empty continuous load row (id 1); env fields default
  // to valid values, so filling power + duration makes the form valid.
  await page.locator("#dc-load-power-1").fill("100");
  await page.locator("#dc-load-duration-1").fill("60");

  // EBATT-368: name a closed gate in 10 s instead of burning the whole 120 s
  // budget inside `.click()` on a permanently disabled button (run 30415225549
  // failed here at 120 130 ms with no statement of the cause). One-way probe,
  // not a partition: the CTA renders only under `s.auth === "unauthenticated"`
  // (CosmicDcSystemConfigurator.tsx:195) while the button's gate is the wider
  // `s.auth !== "authenticated"` (:310). CTA presence therefore PROVES the auth
  // disjunct; its absence does not refute it, because an auth still "loading"
  // closes the gate with no CTA on screen and this count-0 check passes on its
  // first poll in that window. So the second message reports what was observed,
  // never a settled cause.
  //
  // Sprint 5 wraps (does not alter) both assertions so a failure carries
  // `authCheckServed=<n> authCheckFailed=<n> firstServedAt=<ms>` read at the
  // moment of failure — the discriminator that names Sprint 6's branch.
  // Sprint 6 passes `page` so the same line also carries `swControlled=<v>`:
  // under `serviceWorkers: "block"` that must read `false`, and a `true` would
  // mean the block never took effect and the counts are still ambiguous.
  await withAuthProbeDiagnostics(authProbe, async () => {
    await expect(
      page.getByRole("link", { name: SIGN_IN_CTA_TEXT, exact: true }),
      "DCSC right panel shows the anonymous sign-in CTA despite the stubbed authenticated /api/auth/check — the gate is held by auth, not validation",
    ).toHaveCount(0, { timeout: GATE_ASSERT_TIMEOUT_MS });
    await expect(
      page.getByRole("button", { name: "Get recommendations", exact: true }),
      "the recommend button never became enabled; the sign-in CTA was absent when checked a moment earlier, but auth may still have been loading then — read the settled disjunct (auth, validation, or an in-flight recommend) off the attached failure snapshot",
    ).toBeEnabled({ timeout: GATE_ASSERT_TIMEOUT_MS });
  }, page);

  await page.getByRole("button", { name: "Get recommendations" }).click();
}

test("[§8.A #1] SaveChip renders on a recommendation and clicking opens the attach modal", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await driveToRecommendation(page);

  const chip = page.getByTestId("dcsc-save-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).toHaveText("Save to project");

  // No active project → clicking opens the shared AttachToProjectModal.
  await chip.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Save to a project")).toBeVisible();
});

test("[§8.A #2] pick a project → doc-register/save + project PATCH fire → chip flips to Saved", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const PROJECT_ID = "proj-e2e-330";
  const PROJECT_NAME = "E2E DCSC Project";

  // listProjects(): GET /api/v1/projects?limit=50 → { success, result:{ projects:[] } }.
  //
  // EBATT-368 Sprint 7: the trailing `*` is load-bearing. The modal requests
  // `GET /api/v1/projects?limit=50` (AttachToProjectModal.tsx:59 ->
  // ProjectContextProvider.tsx:281-287), and a glob ending at `projects` is
  // anchored against the WHOLE url, so it cannot absorb the query string —
  // verified against playwright-core@1.59.1's own `urlMatches`. Without the `*`
  // this stub silently misses, the request falls through to the real route,
  // which 401s an unforged session, `listProjects` swallows it and returns []
  // (ProjectContextProvider.tsx:287), and the modal renders its empty state
  // "No projects yet — create one." with no loading state to distinguish it —
  // costing the full 60 s `attach-project-row` timeout (registry row 18).
  // Single `*`, not `**`: `*` does not cross `/`, so `/api/v1/projects/{id}`
  // is left to the sibling glob below rather than depending on route order.
  await page.route("**/api/v1/projects*", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          projects: [
            { id: PROJECT_ID, name: PROJECT_NAME, stage: 1, updatedAt: "2026-07-19T00:00:00Z" },
          ],
        },
      }),
    });
  });

  // GET (activate) vs PATCH (RA-1 persist) share the /{id} glob — split by method.
  await page.route("**/api/v1/projects/*", (route) => {
    const method = route.request().method();
    if (method !== "GET" && method !== "PATCH") return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          project: {
            id: PROJECT_ID,
            name: PROJECT_NAME,
            stage: 3,
            stageStatuses: { "3": "complete" },
            application: null,
            roomDimensions: null,
            temperatureRangeC: null,
          },
        },
      }),
    });
  });

  // RA-2: POST /api/v1/doc-register/save → useSaveToProject success contract.
  await page.route("**/api/v1/doc-register/save", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          docRegisterId: "reg-e2e-330",
          docVersionId: "ver-e2e-330",
          revisionLetter: "A",
          docNumber: "E2E-DCSC-001",
          sha256: "a".repeat(64),
          createdAt: "2026-07-19T00:00:00Z",
        },
        metadata: {},
      }),
    });
  });

  await driveToRecommendation(page);

  const chip = page.getByTestId("dcsc-save-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).toHaveText("Save to project");

  // RA-2 + RA-1 must actually fire after the attach.
  const savePost = page.waitForRequest(
    (req) =>
      req.url().includes("/api/v1/doc-register/save") && req.method() === "POST",
    { timeout: 60_000 },
  );
  const projectPatch = page.waitForRequest(
    (req) =>
      /\/api\/v1\/projects\/[^/]+$/.test(req.url()) && req.method() === "PATCH",
    { timeout: 60_000 },
  );

  await chip.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByTestId("attach-project-row").first().click();

  await savePost; // RA-2 — DCSC_REPORT document saved
  const patchReq = await projectPatch; // RA-1 — snapshot + stage-3 persisted
  const patchBody = JSON.parse(patchReq.postData() ?? "{}");
  expect(patchBody.stage).toBe(3);
  expect(patchBody).not.toHaveProperty("stageStatuses");
  expect(patchBody.dcSystemResult).toBeTruthy();

  // …and the chip flips to the saved affordance with a link into the project.
  await expect(page.getByTestId("dcsc-save-chip")).toContainText(
    `Saved to ${PROJECT_NAME} ✓`,
    { timeout: 60_000 },
  );
  await expect(
    page.locator(`a[href="/projects/${PROJECT_ID}"]`),
  ).toBeVisible();
});
