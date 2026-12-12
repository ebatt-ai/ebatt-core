/**
 * Instruments for the EBATT-784 browser legs (scripts/lib/ebatt-784-browser-legs.ts): the React
 * commit counter, the settled canvas-and-targets read, the timestamped PATCH log helpers, the
 * bounded poll and the Ctrl+Z cleanup. Split out only to keep the legs file under the 300-line cap;
 * part of the same §8.A artefact, no other caller.
 */
import type { Page } from "@playwright/test";
import { SCENE_TARGET_PARAM, SCENE_TARGET_WINDOW_KEY, type SceneTarget } from "../../src/lib/3d/scene-target";

export interface Box { x: number; y: number; width: number; height: number }
export interface Point { x: number; y: number }
/** One PATCH to the fixture project and the time the page sent it; body null when it did not parse. */
export interface PatchRecord { at: number; body: unknown }
export type Entry = { x: number; y: number };
export type Envelope = { version?: unknown; entries?: Record<string, Entry> };
/** A canvas box and its on-canvas targets, both from the same settled read. */
export interface Scene { box: Box; targets: SceneTarget[] }

export const CHIP = "manual-placements-chip";
export const CHIP_TEXT = "1 unit(s) manually positioned";
const POLL_MS = 250;
/** Box and targets count only after two reads this far apart agree (operator ruling, fault 2). */
const SETTLE_GAP_MS = 250;
const SETTLE_WAIT_MS = 10_000;
const COMMIT_SETTLE_MS = 5_000;
/** The floor point, as fractions of the canvas box, at viewport 1280 x 800 (operator ruling, fault 5). */
const FLOOR = { fx: 0.635, fy: 0.742 };
/** A passing run commits 3 placements (B0, B2, B1); each Ctrl+Z pops one. 2 presses of margin. */
const MAX_UNDO_PRESSES = 5;

/** Installed by page.addInitScript before any page script runs. Each React renderer that loads
 *  calls inject() once and onCommitFiberRoot() after every commit; the probe reads the totals. */
export const COMMIT_COUNTER_SCRIPT = `(() => {
  const renderers = new Map();
  const counts = new Map();
  let nextId = 1;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers,
    inject(internals) { const id = nextId++; renderers.set(id, internals); counts.set(id, 0); return id; },
    onCommitFiberRoot(id) { counts.set(id, (counts.get(id) || 0) + 1); },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  window.__ebatt784Commits = () => {
    let total = 0;
    const names = [];
    for (const [id, r] of renderers) { total += counts.get(id) || 0; names.push(String(r && r.rendererPackageName)); }
    return { total, renderers: names };
  };
})();`;

export const studioUrl = (projectId: string): string =>
  `/design-studio?projectId=${projectId}&${SCENE_TARGET_PARAM}=1`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `fn` every 250 ms until it returns true or `timeoutMs` passes. */
export async function waitFor(timeoutMs: number, fn: () => Promise<boolean>): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() >= deadline) return false;
    await sleep(POLL_MS);
  }
}

/** Resolves after the page's next animation frame. */
export async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
}

/** The commit counter's totals; total -1 when the init script did not install. */
export async function readCommits(page: Page): Promise<{ total: number; renderers: string[] }> {
  return page.evaluate(() => {
    const read = (window as unknown as { __ebatt784Commits?: () => { total: number; renderers: string[] } })
      .__ebatt784Commits;
    return read ? read() : { total: -1, renderers: [] };
  });
}

/** Polls the commit total every 250 ms until two consecutive reads agree, or 5 s pass. */
export async function settleCommits(page: Page): Promise<number> {
  let last = (await readCommits(page)).total;
  const deadline = Date.now() + COMMIT_SETTLE_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const next = (await readCommits(page)).total;
    if (next === last) return next;
    last = next;
  }
  return last;
}

/** Moves 1 px off and back, then waits for the counter to settle, so the pick-up's own commits and
 *  the first cell's publish land before RA-784B2's counted window (plan 13.4.3 step 4). */
export async function prime(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x + 1, y);
  await page.mouse.move(x, y);
  await settleCommits(page);
}

/** RA-784B2's jiggle: `moves` pointer moves alternating x and x + 1, one frame apart. Returns the
 *  commits counted across them. */
export async function jiggle(page: Page, x: number, y: number, moves: number): Promise<number> {
  const before = (await readCommits(page)).total;
  for (let i = 0; i < moves; i++) {
    await page.mouse.move(i % 2 === 0 ? x : x + 1, y);
    await nextFrame(page);
  }
  return (await readCommits(page)).total - before;
}

export async function readTargets(page: Page): Promise<SceneTarget[]> {
  return (await page.evaluate((key) => {
    const read = (window as unknown as Record<string, undefined | (() => unknown[])>)[key];
    return read ? read() : [];
  }, SCENE_TARGET_WINDOW_KEY)) as SceneTarget[];
}

export const inCanvas = (t: SceneTarget, box: Box): boolean =>
  t.ndcZ >= -1 && t.ndcZ <= 1 && t.x >= 0 && t.x <= box.width && t.y >= 0 && t.y <= box.height;

const sameBox = (a: Box, b: Box): boolean =>
  Math.round(a.x) === Math.round(b.x) && Math.round(a.y) === Math.round(b.y) &&
  Math.round(a.width) === Math.round(b.width) && Math.round(a.height) === Math.round(b.height);

const sameTargets = (a: SceneTarget[], b: SceneTarget[]): boolean =>
  a.length === b.length &&
  a.every((t, i) => t.rackId === b[i].rackId && Math.round(t.x) === Math.round(b[i].x) &&
    Math.round(t.y) === Math.round(b[i].y));

async function snapshot(page: Page): Promise<{ box: Box | null; targets: SceneTarget[] }> {
  return { box: await page.locator("canvas").first().boundingBox(), targets: await readTargets(page) };
}

/** The canvas box and its on-canvas targets once two reads 250 ms apart agree to the whole pixel
 *  (faults 1 and 2: the chip moves the canvas, and targets drift for ~0.5 s after they appear). */
export async function readScene(page: Page): Promise<Scene | string> {
  const deadline = Date.now() + SETTLE_WAIT_MS;
  let prev = await snapshot(page);
  while (Date.now() < deadline) {
    await sleep(SETTLE_GAP_MS);
    const next = await snapshot(page);
    const box = next.box;
    if (prev.box && box && sameBox(prev.box, box) && sameTargets(prev.targets, next.targets)) {
      return { box, targets: next.targets.filter((t) => inCanvas(t, box)) };
    }
    prev = next;
  }
  return "canvas box or scene targets did not settle within 10 s";
}

/** Scrolls the page to the top. Clicking Generate Layout can scroll it (canvas box y -32 seen), which
 *  puts the canvas's upper part under the fixed ~130 px header, where a press hits the header. */
export async function scrollToTop(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** The tag of the topmost element at `p`; a press grabs only where this is CANVAS. */
export const elementAt = (page: Page, p: Point): Promise<string> =>
  page.evaluate((q) => document.elementFromPoint(q.x, q.y)?.tagName ?? "none", p);

/** The operator's measured floor point in page coordinates. */
export const floorPoint = (box: Box): Point =>
  ({ x: box.x + FLOOR.fx * box.width, y: box.y + FLOOR.fy * box.height });

/** The point `px` CSS pixels from `from` toward the floor point (plan 13.3.7). */
export function towardFloor(from: Point, box: Box, px: number): Point {
  const f = floorPoint(box);
  const d = Math.hypot(f.x - from.x, f.y - from.y);
  if (d <= 1) return { x: from.x + px, y: from.y };
  return { x: from.x + ((f.x - from.x) / d) * px, y: from.y + ((f.y - from.y) / d) * px };
}

/** The body's placementOverrides; undefined when the body does not carry the key. */
export function overridesOf(body: unknown): Envelope | null | undefined {
  if (body === null || typeof body !== "object") return undefined;
  return Object.prototype.hasOwnProperty.call(body, "placementOverrides")
    ? (body as { placementOverrides: Envelope | null }).placementOverrides
    : undefined;
}

/** Records at index `from` or later that carry placementOverrides, in arrival order. */
export const overridesPatches = (log: PatchRecord[], from: number): PatchRecord[] =>
  log.slice(from).filter((r) => overridesOf(r.body) !== undefined);

/** `rackId`'s entry in the newest PATCH that carried placementOverrides. */
export const entryBefore = (log: PatchRecord[], rackId: string): Entry | undefined =>
  overridesOf(overridesPatches(log, 0).at(-1)?.body)?.entries?.[rackId];

/** True when exactly one side is absent, or the snapped positions differ. */
export function entryDiffers(a: Entry | undefined, b: Entry | undefined): boolean {
  if (a === undefined || b === undefined) return a !== b;
  return a.x !== b.x || a.y !== b.y;
}

/** The first placementOverrides PATCH since `from` whose entry for `rackId` differs from `before`. */
export const newEntryPatch = (log: PatchRecord[], from: number, rackId: string, before: Entry | undefined):
  PatchRecord | undefined =>
  overridesPatches(log, from).find((r) => entryDiffers(before, overridesOf(r.body)?.entries?.[rackId]));

export const chipShows = async (page: Page): Promise<boolean> =>
  ((await page.getByTestId(CHIP).first().textContent({ timeout: 1_000 }).catch(() => null)) ?? "").includes(CHIP_TEXT);

/** Canvas-reported WebGL renderer and the core count (operator amendment 5). */
export async function machineFacts(page: Page): Promise<string> {
  return page.evaluate(() => {
    const gl = document.querySelector("canvas")?.getContext("webgl2") ??
      document.querySelector("canvas")?.getContext("webgl");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    const renderer = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : "unknown";
    return `hardwareConcurrency=${navigator.hardwareConcurrency}, WebGL renderer "${renderer}"`;
  });
}

/** Ctrl+Z until the chip is gone and a PATCH carried placementOverrides null (drag-edit G4). Stops at
 *  the first press after which both are seen: a further press would undo form history. */
export async function undoAll(page: Page, log: PatchRecord[]): Promise<void> {
  const from = log.length;
  for (let press = 1; press <= MAX_UNDO_PRESSES; press++) {
    await page.keyboard.press("Control+z");
    await nextFrame(page);
    const gone = await waitFor(2_000, async () => (await page.getByTestId(CHIP).count()) === 0);
    if (gone && (await waitFor(5_000, async () => overridesOf(overridesPatches(log, from).at(-1)?.body) === null))) {
      console.log(`NOTE  RA-784 cleanup: chip gone and placementOverrides null PATCHed after ${press} Ctrl+Z`);
      return;
    }
  }
  console.log(`NOTE  RA-784 cleanup: chip or null PATCH not observed after ${MAX_UNDO_PRESSES} Ctrl+Z; re-run the seed to reset`);
}
