/**
 * EBATT-632 (ENCLCLEARUI) §8.A RA-632B1, `cabinet` mode (Sprint 5), with operator amendment A1 and the rule-5 alert.
 * Split out of scripts/lib/ebatt-632-enclclearui-browser-leg.ts (D3; the 300-line cap), which loads this file through a
 * dynamic import from its mode dispatcher and passes a fresh page. Part of the probe's §8.A artefact.
 *
 * In Chromium at 1280 × 800 on /design-studio?sceneTargets=1: Design tab → the cabinet layout → tick
 * #include-charger-checkbox → room ROOM_OVF, Battery Count N_OVF → wait until "Generate Layout" is enabled (the
 * EBATT-BUGFIX-1622 hold: the cabinet catalogue has settled and auto-selected the first enclosed Library row) →
 * Generate twice. "before": page.route continues the spatial POST with the request JSON minus `batteryUnits`
 * (buildOptimizeBody appends it last, so this is the pre-change body byte for byte); unrouted afterwards. "after":
 * unmodified. This mode has NO equipment POST: only the spatial response is awaited.
 * FAIL checks per run: exactly one spatial POST, answered 200 (counted when the response lands, as the equipment leg
 * counts; not re-read after the settle); "after" sends batteryUnits
 * { kind: "enclosed" }, "before" sends none and its response carries no scores.wallAdjacency (the rewrite reached the
 * server); the rule-5 alert ("… room too small for N racks with …") is visible and ends in "front working space"
 * ("after") or "IEEE 484 clearances" ("before"). A1, from the spatial response's bestCandidate ?? candidates[0], over
 * ALL positions (CHG-1 is position 0), rear = y unturned, x turned, isTurned on the SENT body's batteryWidth (the
 * auto-selected row's width is not known in advance): "after" — the minimum rear is 0.1 ± 0.001 and no violation is
 * maintenance_access / aisle_width; "before" — some rear is ≥ 0.9. Writes cabinet-before.png and cabinet-after.png
 * ("Plan View (Orthographic)"), each non-empty. The VISUAL-SHADOW judgement (cabinets and CHG-1 back-to-wall,
 * abutting, front clear; D7 RoomEnvelope inset) is the Tester's, not an automated check.
 *
 * Fixture (plan Phase 5.4 step 2; derived once in-process with engineOf + the hook's body and bridge, never tuned
 * against the live UI): the seeded preview D1's first enclosed row (ORDER BY sort_order) is cab-telecom-compact,
 * 600 W × 400 D × 600 H mm, wall_mount, wall 3 mm. With INITIAL_FORM's 137 × 228 × 213 mm, 2 V block and default
 * clearances it holds 3 blocks, so N_OVF = 64 needs 22 cabinets + CHG-1 = 23 positions at 128 V (ws 0.914 m).
 * In the 5 × 4 × 3 m room the undeclared body places 5 of 23 (15 of 64 blocks; rears 0.914, 2.228, 2.686) and the
 * declared body 16 of 23 (48 of 64; rears 0.1 and 1.414, no violations): both overflow, both place ≥ 1 (FB5-3 not needed).
 * A different auto-selected row (e.g. production, amendment A3) can change these numbers: plan risk S5-R2.
 *
 * SKIPs only when the cabinet layout control never renders or the spatial POST is 403'd by the plain `npm run
 * preview` Host/Origin simulation, and only on a localhost BASE_URL (A3). node:fs is fine: a Node script.
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SCENE_TARGET_PARAM } from "../../src/lib/3d/scene-target";
import { isTurned } from "../../src/lib/spatial/wall-mount-layout";
import type { LayoutCandidate, LayoutOptimizationResult } from "../../src/lib/spatial/types";
import { chooseStudioMode, studioModeControl } from "../../e2e/fixtures/studio-mode";
import {
  BUTTON_TIMEOUT_MS, CAPTURE_DIR, CATALOGUE_TIMEOUT_MS, OPEN_RACK, OPEN_RACK_MIN_REAR_M, PLAN_TITLE, POST_TIMEOUT_MS,
  REAR_GAP_M, SEGMENT_TIMEOUT_MS, SPATIAL_PATH, TOL_M, isPost, settle, skipOrFail,
  type BrowserLegResult, type Check, type Page,
} from "./ebatt-632-enclclearui-browser-leg";

const ROOM_OVF = { length: "5", width: "4" }; // height stays INITIAL_FORM's 3 m
const N_OVF = "64";
const ALERT = /room too small for/;
const ALERT_TIMEOUT_MS = 15_000;
const DECL = JSON.stringify({ kind: "enclosed" });
type Run = "before" | "after";
type Body = { batteryUnits?: unknown; batteryWidth?: number } | null;
interface Generated { status: number | null; best: LayoutCandidate | null; requestBody: Body }

/** RA-632B1 `cabinet`: two Generates on one fresh page; see the header. */
export async function cabinetMode(page: Page, baseUrl: string): Promise<BrowserLegResult> {
  let posts = 0;
  const sent: Body[] = [];
  page.on("request", (r) => { if (isPost(r.method(), r.url(), SPATIAL_PATH)) posts++; });
  await page.goto(`/design-studio?${SCENE_TARGET_PARAM}=1`);
  const designTab = page.getByRole("button", { name: "Design", exact: true }); // exact (EBATT-358): not "Design Room"
  if (await designTab.isVisible()) await designTab.click();
  const shown = await studioModeControl(page, "cabinet").waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS }).then(() => true, () => false);
  if (!shown) return skipOrFail("cabinet", baseUrl, "the cabinet layout control never rendered");
  await chooseStudioMode(page, "cabinet");
  await page.locator("#include-charger-checkbox").check();
  await page.getByTestId("design-room-length").fill(ROOM_OVF.length);
  await page.getByTestId("design-room-width").fill(ROOM_OVF.width);
  await page.locator('label:text-is("Battery Count") + input').fill(N_OVF); // the auto-update spec's locator

  await page.route((u) => u.pathname === SPATIAL_PATH, async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const body = JSON.parse(req.postData() ?? "{}") as Record<string, unknown>;
    delete body.batteryUnits;
    sent.push(body);
    return route.continue({ postData: JSON.stringify(body) });
  });
  const before = await generateOnce(page, () => { posts = 0; });
  if ("skip" in before) return skipOrFail("cabinet", baseUrl, before.skip);
  const beforeChecks = await runChecks(page, "before", before, posts, sent.at(-1) ?? null);
  await page.unrouteAll({ behavior: "wait" });
  const after = await generateOnce(page, () => { posts = 0; });
  if ("skip" in after) return skipOrFail("cabinet", baseUrl, after.skip);
  return { checks: [...beforeChecks, ...await runChecks(page, "after", after, posts, after.requestBody)] };
}

/** One Generate Layout click once the catalogue hold lifts; returns the spatial status, best candidate and sent body. */
async function generateOnce(page: Page, reset: () => void): Promise<Generated | { skip: string }> {
  const generate = page.getByRole("button", { name: "Generate Layout" });
  await generate.waitFor({ state: "visible", timeout: CATALOGUE_TIMEOUT_MS });
  await page.waitForFunction(() => [...document.querySelectorAll("button")]
    .some((b) => b.textContent?.trim() === "Generate Layout" && !(b as HTMLButtonElement).disabled), undefined, { timeout: CATALOGUE_TIMEOUT_MS });
  reset();
  const sp = page.waitForResponse((r) => isPost(r.request().method(), r.url(), SPATIAL_PATH), { timeout: POST_TIMEOUT_MS });
  await generate.click({ timeout: CATALOGUE_TIMEOUT_MS });
  const res = await sp.catch(() => null);
  if (!res) return { status: null, best: null, requestBody: null };
  if (res.status() === 403) return { skip: "spatial POST 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46); use npm run preview:local" };
  const json = (await res.json().catch(() => null)) as { result?: LayoutOptimizationResult } | null;
  const best = json?.result?.bestCandidate ?? json?.result?.candidates[0] ?? null;
  return { status: res.status(), best, requestBody: JSON.parse(res.request().postData() ?? "null") as Body };
}

/** The rule-5 alert's text, read once it names `want` (the "after" run must not read the "before" run's stale alert),
 *  or after the timeout whatever alert is shown; null when none is. */
async function alertText(page: Page, want: string): Promise<string | null> {
  const alert = page.getByText(ALERT);
  await alert.filter({ hasText: want }).first().waitFor({ state: "visible", timeout: ALERT_TIMEOUT_MS }).catch(() => undefined);
  return (await alert.first().isVisible()) ? ((await alert.first().textContent()) ?? "").trim() : null;
}

/** One run's FAIL checks: POST shape, declaration, rule-5 alert, A1 over all positions, and the Plan capture. */
async function runChecks(page: Page, run: Run, g: Generated, posts: number, body: Body): Promise<Check[]> {
  const units = body?.batteryUnits;
  const want = run === "after" ? "front working space" : "IEEE 484 clearances";
  const text = await alertText(page, want);
  const canvas = page.locator("canvas").first();
  await page.locator(`button[title="${PLAN_TITLE}"]`).click({ timeout: BUTTON_TIMEOUT_MS });
  const stable = await settle(page, canvas);
  await mkdir(CAPTURE_DIR, { recursive: true });
  const png = join(CAPTURE_DIR, `cabinet-${run}.png`);
  await writeFile(png, await canvas.screenshot());
  const bytes = await stat(png).then((s) => s.size, () => 0);
  const best = g.best;
  const slotW = g.requestBody?.batteryWidth;
  const turned = best !== null && slotW !== undefined && isTurned(best, slotW);
  const rears = best ? best.positions.map((p) => (turned ? p.x : p.y)) : [];
  const open = best ? best.violations.filter((v) => OPEN_RACK.includes(v.type)) : [];
  const a1: Check[] = run === "after" ? [
    ["cabinet after (A1): row 0 exists with its rear at 0.1 ± 0.001 m (all positions, CHG-1 included)",
      rears.length > 0 && Math.abs(Math.min(...rears) - REAR_GAP_M) <= TOL_M, `rears ${JSON.stringify(rears)} (turned ${turned})`],
    ["cabinet after (A1): no maintenance_access / aisle_width", best !== null && open.length === 0,
      open.map((v) => `${v.type}@${v.placementIndex}`).join(" ")],
  ] : [
    [`cabinet before (A1): some rear ≥ ${OPEN_RACK_MIN_REAR_M} m (open-rack rule)`, rears.some((r) => r >= OPEN_RACK_MIN_REAR_M),
      `rears ${JSON.stringify(rears)} (turned ${turned})`],
    ["cabinet before: the response is undeclared (no scores.wallAdjacency; the rewrite reached the server)",
      best !== null && best.scores.wallAdjacency === undefined, JSON.stringify(best?.scores)],
  ];
  return [
    [`cabinet ${run}: spatial POST 200`, g.status === 200, `got ${g.status}`],
    [`cabinet ${run}: exactly one spatial POST`, posts === 1, `got ${posts}`],
    run === "after" ? ["cabinet after: the request's batteryUnits is { kind: \"enclosed\" }", JSON.stringify(units) === DECL, JSON.stringify(units)]
      : ["cabinet before: the sent request has no batteryUnits", body !== null && units === undefined, JSON.stringify(body)],
    [`cabinet ${run} (rule 5): the overflow alert reads "… room too small for … with ${want}"`, text !== null && text.includes(want),
      text ?? "alert not shown"],
    ...a1,
    [`${png} written, non-empty`, bytes > 0, `${bytes} bytes, settled ${stable}`],
  ];
}
