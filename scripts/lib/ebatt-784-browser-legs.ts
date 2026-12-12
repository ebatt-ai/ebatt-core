/**
 * Browser legs RA-784B0, B2 and B1 for the EBATT-784 §8.A probe (scripts/verify-ebatt-784-drag-snap-steps.ts).
 * Split out only to keep that probe under the file-length cap (the ebatt-775-browser-legs.ts
 * precedent); part of the same §8.A artefact, no other caller.
 *
 * Runs only under DRAG_SNAP_BROWSER=1, in Playwright Chromium (`PW_CHANNEL` fallback), against the
 * routes-stripped preview on :8788: a Studio drag does not complete on GPU-less CI runners
 * (EBATT-390), so these legs are Tester-run and are not in any e2e/ suite. React commits are
 * counted by a minimal DevTools hook installed before any page script (COMMIT_COUNTER_SCRIPT).
 * Every press scrolls to the top and re-reads the canvas box and targets, settled over two reads
 * 250 ms apart (the chip moves the canvas), and presses only where the canvas is topmost. A grab is
 * proven only by its effect: a release whose PATCH entry for that rackId differs from the one before.
 *   - RA-784B0 press (up to 5 targets x y offsets 0/12/24 px), move 40 px toward the floor in 5 steps,
 *     release: within 5 s a PATCH with one entry and the chip "1 unit(s) manually positioned"; the
 *     counter counted >= 1 commit from both renderers.
 *   - RA-784B2 press the same unit again; 100 moves alternating 1 px inside one cell add <= 5 commits
 *     (one retry 3 px further right); still holding, move 60 px toward the floor and release: a new
 *     PATCH with a differing entry within 30 s proves the moves were made during a held drag.
 *   - RA-784B1 press it again and slide in 100 steps to the floor point (0.635 w, 0.742 h of the
 *     canvas): within 30 s of the release a PATCH (version 1, one entry, a differing entry), and
 *     first move to that PATCH within 60 s (software GL sets the pace, operator ruling).
 * Cleanup (not a leg): Ctrl+Z (at most 5) until the chip is gone and a placementOverrides null PATCH
 * is seen. No network-idle wait: the Studio's blob: worker never settles.
 */
import type { Browser, Page } from "@playwright/test";
import { errorText, type LegVerdict, type Probe } from "./probe-kit";
import {
  COMMIT_COUNTER_SCRIPT,
  chipShows,
  CHIP_TEXT,
  elementAt,
  entryBefore,
  entryDiffers,
  floorPoint,
  inCanvas,
  jiggle,
  machineFacts,
  newEntryPatch,
  overridesOf,
  overridesPatches,
  prime,
  readCommits,
  readScene,
  readTargets,
  scrollToTop,
  studioUrl,
  towardFloor,
  undoAll,
  waitFor,
  type Box,
  type Entry,
  type PatchRecord,
  type Point,
} from "./ebatt-784-drag-instruments";

export interface BrowserLegOpts {
  baseUrl: string;
  projectId: string;
  /** The FIXTURE's ebatt_session cookie value. */
  session: string;
  cookieName: string;
}

interface Studio { page: Page; log: PatchRecord[] }
/** The unit B0 grabbed and the y offset that grabbed it. */
interface Grab { rackId: string; offsetY: number }
/** A held press: the box it used, the point, the entry and log length before it, the commit total. */
interface Pressed { box: Box; p: Point; before: Entry | undefined; from: number; c0: number }

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const OPTIMIZE_WAIT_MS = 30_000;
const TARGET_WAIT_MS = 15_000;
const GRAB_Y_OFFSETS_PX = [0, 12, 24] as const;
const MAX_GRAB_TARGETS = 5;
const B0_MOVE_PX = 40;
const B0_PATCH_WAIT_MS = 5_000;
const B2_SLIDE_PX = 60;
const MOVE_STEPS = 5;
const RELEASE_PATCH_WAIT_MS = 30_000;
const SLIDE_BUDGET_MS = 60_000;
const B2_MOVES = 100;
const B2_MAX_COMMITS = 5;
const B2_RETRY_SHIFT_PX = 3;
const B1_STEPS = 100;
const PRD_SLIDE_M = 3.0;
const LEG_IDS = ["784B0", "784B2", "784B1"] as const;

/** Opens the Studio, generates a layout and waits for an on-canvas scene target. */
async function openStudio(browser: Browser, opts: BrowserLegOpts): Promise<Studio | string> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addCookies([{ name: opts.cookieName, value: opts.session, url: opts.baseUrl }]);
  await context.addInitScript(COMMIT_COUNTER_SCRIPT);
  const page = await context.newPage();
  const log: PatchRecord[] = [];
  const projectPath = `/api/v1/projects/${opts.projectId}`;
  page.on("request", (req) => {
    if (req.method() !== "PATCH" || new URL(req.url()).pathname !== projectPath) return;
    let body: unknown = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    log.push({ at: Date.now(), body });
  });
  await page.goto(`${opts.baseUrl}${studioUrl(opts.projectId)}`);
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
  const optimized = page
    .waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === OPTIMIZE_PATH, {
      timeout: OPTIMIZE_WAIT_MS,
    })
    .then((r) => r.status())
    .catch(() => null);
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const status = await optimized;
  if (status === null || status < 200 || status >= 300) {
    return `optimize POST not 2xx within 30 s (status ${String(status)})`;
  }
  const found = await waitFor(TARGET_WAIT_MS, async () => {
    const box = await page.locator("canvas").first().boundingBox();
    return box !== null && (await readTargets(page)).some((t) => inCanvas(t, box));
  });
  return found ? { page, log } : "no scene target on the canvas within 15 s";
}

/** The press rule (fault 1): scroll to the top, re-read the box and targets, then press on `rackId`
 *  at `offsetY`, only where the canvas is the topmost element. */
async function press(studio: Studio, rackId: string, offsetY: number): Promise<Pressed | string> {
  const { page, log } = studio;
  await scrollToTop(page);
  const scene = await readScene(page);
  if (typeof scene === "string") return scene;
  const t = scene.targets.find((s) => s.rackId === rackId);
  if (!t) return `${rackId} has no on-canvas scene target`;
  const before = entryBefore(log, rackId);
  const from = log.length;
  const c0 = (await readCommits(page)).total;
  const p = { x: scene.box.x + t.x, y: scene.box.y + t.y + offsetY };
  const top = await elementAt(page, p);
  if (top !== "CANVAS") return `press point for ${rackId} at y offset +${offsetY} px is covered by ${top}`;
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  return { box: scene.box, p, before, from, c0 };
}

/** RA-784B0's checks on a proven grab: one-entry version-1 PATCH, the chip, the counter. */
async function grabVerdict(studio: Studio, rec: PatchRecord, chip: boolean, c0: number): Promise<{ verdict: LegVerdict; note: string }> {
  const env = overridesOf(rec.body);
  const keys = Object.keys(env?.entries ?? {});
  const commits = await readCommits(studio.page);
  const delta = commits.total - c0;
  const note = `commits +${delta}; renderers [${commits.renderers.join(", ")}]`;
  if (env?.version !== 1 || keys.length !== 1) {
    return { verdict: `PATCH placementOverrides version=${String(env?.version)} entries=${keys.length} (expected 1, 1)`, note };
  }
  if (!chip) return { verdict: `chip did not read "${CHIP_TEXT}" within 5 s of the release`, note };
  if (delta < 1) return { verdict: `commit counter counted +${delta} over the grab (expected >= 1)`, note };
  const both = commits.renderers.includes("react-dom") && commits.renderers.includes("@react-three/fiber");
  return { verdict: both ? null : `renderers [${commits.renderers.join(", ")}] lack react-dom or @react-three/fiber`, note };
}

/** RA-784B0 (faults 3 and 4): find a press that grabs, proven by the release's PATCH. */
async function grabLeg(studio: Studio): Promise<{ verdict: LegVerdict; grab: Grab | null }> {
  const { page, log } = studio;
  const first = await readScene(page);
  if (typeof first === "string") return { verdict: first, grab: null };
  const racks = first.targets.slice(0, MAX_GRAB_TARGETS).map((t) => t.rackId);
  let presses = 0;
  let skipped = "none";
  for (const rackId of racks) {
    for (const offsetY of GRAB_Y_OFFSETS_PX) {
      const pressed = await press(studio, rackId, offsetY);
      if (typeof pressed === "string") {
        skipped = pressed;
        continue;
      }
      presses += 1;
      const end = towardFloor(pressed.p, pressed.box, B0_MOVE_PX);
      await page.mouse.move(end.x, end.y, { steps: MOVE_STEPS });
      await page.mouse.up();
      const found = (): PatchRecord | undefined => newEntryPatch(log, pressed.from, rackId, pressed.before);
      await waitFor(B0_PATCH_WAIT_MS, async () => found() !== undefined && (await chipShows(page)));
      const rec = found();
      if (!rec) continue;
      const { verdict, note } = await grabVerdict(studio, rec, await chipShows(page), pressed.c0);
      console.log(`NOTE  RA-784B0 grabbed ${rackId} at y offset +${offsetY} px after ${presses} press(es); ${note}`);
      return { verdict, grab: { rackId, offsetY } };
    }
  }
  const verdict = `no grab on ${presses} press(es) over ${racks.length} target(s): offsets 0/12/24 px produced no placementOverrides PATCH; last skip: ${skipped}`;
  return { verdict, grab: null };
}

/** RA-784B2: 100 same-cell moves add at most 5 commits, inside a held drag whose release commits. */
async function jiggleLeg(studio: Studio, grab: Grab): Promise<LegVerdict> {
  const { page, log } = studio;
  const pressed = await press(studio, grab.rackId, grab.offsetY);
  if (typeof pressed === "string") return pressed;
  const { p } = pressed;
  await prime(page, p.x, p.y);
  const first = await jiggle(page, p.x, p.y, B2_MOVES);
  let second: number | null = null;
  let x = p.x;
  if (first > B2_MAX_COMMITS) {
    x = p.x + B2_RETRY_SHIFT_PX;
    await prime(page, x, p.y);
    second = await jiggle(page, x, p.y, B2_MOVES);
  }
  const end = towardFloor({ x, y: p.y }, pressed.box, B2_SLIDE_PX);
  await page.mouse.move(end.x, end.y, { steps: MOVE_STEPS });
  await page.mouse.up();
  const found = (): PatchRecord | undefined => newEntryPatch(log, pressed.from, grab.rackId, pressed.before);
  await waitFor(RELEASE_PATCH_WAIT_MS, async () => found() !== undefined);
  const moved = found() !== undefined;
  const chip = await chipShows(page);
  const counts = `run 1 +${first} commits, run 2 ${second === null ? "not needed" : `+${second} commits`}`;
  console.log(`NOTE  RA-784B2 ${counts} (bound ${B2_MAX_COMMITS} per ${B2_MOVES} moves); release PATCH ${moved ? "differs" : "none"}; chip ${String(chip)}`);
  if (first > B2_MAX_COMMITS && (second === null || second > B2_MAX_COMMITS)) {
    return `${counts}; both over the bound of ${B2_MAX_COMMITS}`;
  }
  if (!moved) {
    return `no new placementOverrides PATCH for ${grab.rackId} within 30 s of the release: the 100 moves were not made during a held drag`;
  }
  return chip ? null : `chip did not read "${CHIP_TEXT}" after the release`;
}

/** RA-784B1: a 100-step slide to the floor point commits one placement within 60 s of the first move. */
async function slideLeg(studio: Studio, grab: Grab): Promise<LegVerdict> {
  const { page, log } = studio;
  const pressed = await press(studio, grab.rackId, grab.offsetY);
  if (typeof pressed === "string") return pressed;
  const c0 = (await readCommits(page)).total;
  const started = Date.now();
  const end = floorPoint(pressed.box);
  await page.mouse.move(end.x, end.y, { steps: B1_STEPS });
  const commits = (await readCommits(page)).total - c0;
  await page.mouse.up();
  await waitFor(RELEASE_PATCH_WAIT_MS, async () => overridesPatches(log, pressed.from).length > 0);
  const rec = overridesPatches(log, pressed.from)[0];
  const elapsedS = ((rec?.at ?? Date.now()) - started) / 1000;
  const env = rec ? overridesOf(rec.body) : undefined;
  const keys = Object.keys(env?.entries ?? {});
  const a = pressed.before;
  const b = env?.entries?.[grab.rackId];
  const metres = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : NaN;
  const timing = rec ? `elapsed ${elapsedS.toFixed(1)} s first move to PATCH` : `no PATCH (${elapsedS.toFixed(1)} s from first move)`;
  console.log(`NOTE  RA-784B1 ${timing}, +${commits} commits over ${B1_STEPS} steps, moved ${metres.toFixed(2)} m; ${await machineFacts(page)}`);
  if (Number.isFinite(metres) && metres < PRD_SLIDE_M) {
    console.log(`NOTE  RA-784B1 drag covered ${metres.toFixed(2)} m, under the PRD's 3.5 m`);
  }
  if (!rec) return "no placementOverrides PATCH within 30 s of the release";
  if (env?.version !== 1 || keys.length !== 1) {
    return `PATCH placementOverrides version=${String(env?.version)} entries=${keys.length} (expected 1, 1)`;
  }
  if (!entryDiffers(a, b)) {
    return `release committed no new position for ${grab.rackId} (end point off the floor or press missed)`;
  }
  return elapsedS * 1000 <= SLIDE_BUDGET_MS ? null : `first move to PATCH ${elapsedS.toFixed(1)} s, over the 60 s budget`;
}

async function runLegs(probe: Probe, studio: Studio): Promise<void> {
  let grab: Grab | null = null;
  await probe.leg("784B0", async () => {
    const result = await grabLeg(studio);
    grab = result.grab;
    return result.verdict;
  });
  const gate = "instrument or grab not established (RA-784B0)";
  if (!grab) {
    probe.fail("784B2", gate);
    probe.fail("784B1", gate);
    return;
  }
  const grabbed: Grab = grab;
  await probe.leg("784B2", () => jiggleLeg(studio, grabbed));
  await probe.leg("784B1", () => slideLeg(studio, grabbed));
}

/** Runs B0, B2, B1 in one Chromium. Any setup failure FAILs all three, never skips them. */
export async function runBrowserLegs(probe: Probe, opts: BrowserLegOpts): Promise<void> {
  let browser: Browser;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  } catch (err) {
    for (const id of LEG_IDS) probe.fail(id, `Chromium did not start: ${errorText(err)}`);
    return;
  }
  try {
    const studio = await openStudio(browser, opts).catch((err: unknown) => `studio setup threw: ${errorText(err)}`);
    if (typeof studio === "string") {
      for (const id of LEG_IDS) probe.fail(id, studio);
      return;
    }
    try {
      await runLegs(probe, studio);
    } finally {
      await undoAll(studio.page, studio.log).catch((err: unknown) => console.log(`NOTE  RA-784 cleanup threw: ${errorText(err)}`));
    }
  } finally {
    await browser.close();
  }
}
