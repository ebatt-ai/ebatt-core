/**
 * EBATT-354 Sprint 2 — `page.route` stubs and the probe-marker helper.
 *
 * Behavior half of the A2 cluster probe's support layer; the canned bodies these
 * serve live in `./ebatt-354-probe-payloads`, whose header carries the D2
 * fidelity contract (what is verbatim, what was trimmed, and why). Split out of
 * `e2e/ebatt-354-a2-cluster-probe.runtime.spec.ts` under plan fallback FB4.
 *
 * NOT a test file: the name matches neither vitest's default `*.{test,spec}.ts`
 * include nor `playwright.preview.config.ts`'s `**\/*.runtime.spec.ts` testMatch,
 * so no runner collects it. `@playwright/test` is `import type` only, so nothing
 * is value-imported from it.
 */
import type { Page } from "@playwright/test";

import {
  AUTH_OK_BODY,
  DOC_REGISTER_SAVE_BODY,
  FIXTURE_BATTERY,
  PROJECT_DETAIL_BODY,
  PROJECT_LIST_BODY,
  RECOMMEND_RESULT_305,
  RECOMMEND_RESULT_330,
  REQUIREMENT_305,
  REQUIREMENT_330,
} from "./ebatt-354-probe-payloads";

/** Console-marker prefix. Greppable in a `DiagnosticReport`'s `events` array. */
export const MARKER = "[EBATT-354-probe]";

/**
 * Emit a probe-side observation into the page console, where the Sprint-1
 * fixture's `page.on("console")` recorder captures it (plan D3).
 *
 * `console.info`, NEVER `console.error`: `verdictFor()` maps any console event
 * with `label === "error"` to `"console-error"`, so an error-level marker would
 * make the probe's own bookkeeping masquerade as a finding
 * (`e2e/fixtures/runtime-diagnostics.ts:78-107`).
 */
export async function mark(page: Page, text: string): Promise<void> {
  try {
    await page.evaluate((m) => console.info(m), `${MARKER} ${text}`);
  } catch (error) {
    // The page is gone (crash / navigation mid-call). The marker's ABSENCE from
    // the report is itself evidence, so swallow-and-note rather than fail the probe.
    console.warn(`${MARKER} could not emit marker: ${String(error)}`);
  }
}

/** Normalize a thrown value to a message string for marker text. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A 200 JSON fulfillment — the ebatt-331 `fulfillJson` idiom. */
const json = (payload: unknown): { status: number; contentType: string; body: string } => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(payload),
});

/** `**\/api/auth/check` — verbatim across ebatt-305/328/330/331. */
export async function stubAuthCheck(page: Page): Promise<void> {
  await page.route("**/api/auth/check", (route) => route.fulfill(json(AUTH_OK_BODY)));
}

/** Row 11's three stubs, in ebatt-305's registration order (`:145-176`). */
export async function stubDcSystems305(page: Page): Promise<void> {
  await stubAuthCheck(page);
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill(json({ success: true, result: REQUIREMENT_305, metadata: {} })),
  );
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill(json({ success: true, result: RECOMMEND_RESULT_305, metadata: {} })),
  );
}

/** Row 18's three stubs, in ebatt-330's registration order (`:69-102`). No
 *  `metadata` key — that difference from row 11 is verbatim, not an oversight. */
export async function stubDcSystems330(page: Page): Promise<void> {
  await stubAuthCheck(page);
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill(json({ success: true, result: REQUIREMENT_330 })),
  );
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill(json({ success: true, result: RECOMMEND_RESULT_330 })),
  );
}

/**
 * Rows 16 + 18, POST-affordance (D2-trimmed). Method guards use
 * `route.fallback()` so a verb neither handler claims still reaches the network,
 * exactly as ebatt-328:107 / ebatt-330:76 do.
 *
 * Registration order CANNOT mirror both owning specs — ebatt-328 registers the
 * `/{id}` glob first (`:106`, then the list at `:129`) and ebatt-330 the reverse
 * (list at `:148`, `/{id}` at `:165`). Order is not observable here: the two
 * globs are disjoint (`**\/api/v1/projects*` matches no path with a trailing
 * segment — a single `*` does not cross `/`), so Playwright's
 * last-registered-wins tie-break never applies. This helper serves both rows in
 * one order and that is not a fidelity divergence.
 */
export async function stubProjectsMinimal(page: Page): Promise<void> {
  // Trailing `*` required to match the app's `?limit=50` — see the comment at
  // e2e/ebatt-330-dcsc-persistence.runtime.spec.ts:181 for why (EBATT-368 Sprint 7).
  await page.route("**/api/v1/projects*", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill(json(PROJECT_LIST_BODY));
  });

  // GET (activate) vs PATCH (the ebatt-330 persist leg) share the `/{id}` glob.
  await page.route("**/api/v1/projects/*", (route) => {
    const method = route.request().method();
    if (method !== "GET" && method !== "PATCH") return route.fallback();
    return route.fulfill(json(PROJECT_DETAIL_BODY));
  });
}

/** POST /api/v1/doc-register/save → 201, the `useSaveToProject` contract. */
export async function stubDocRegisterSaveMinimal(page: Page): Promise<void> {
  await page.route("**/api/v1/doc-register/save", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(DOC_REGISTER_SAVE_BODY),
    });
  });
}

/** Row 19's catalog stubs — the picker's list + detail endpoints (ebatt-331:73-79). */
export async function stubBatteries(page: Page): Promise<void> {
  await stubAuthCheck(page);
  await page.route("**/api/v1/batteries?**", (route) =>
    route.fulfill(
      json({
        success: true,
        result: {
          batteries: [FIXTURE_BATTERY],
          pagination: { page: 1, limit: 50, total: 1, total_pages: 1 },
        },
      }),
    ),
  );
  await page.route(`**/api/v1/batteries/${FIXTURE_BATTERY.id}`, (route) =>
    route.fulfill(
      json({
        success: true,
        result: { battery: FIXTURE_BATTERY, discharge_rates: {} },
      }),
    ),
  );
}
