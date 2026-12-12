/**
 * EBATT-BUGFIX-632 (#632) guard — every scene-canvas bounding-box read that carries the
 * pinned assertion goes through the ONE shared bounded poll, and that poll never asserts.
 *
 * WHY THIS EXISTS. #604 measured the defect (R3F's `<Canvas>` is attached and `visible`
 * before its first ResizeObserver sizing pass, so `boundingBox()` returns `null` for the
 * zero-area element for ~400 ms) and fixed exactly ONE call site. Eleven months later the
 * identical race killed `ebatt-378-null-test.runtime.spec.ts`'s row-6 leg on 2 runs out of 3
 * against identical tree content. The failure mode is drift, not ignorance: the knowledge
 * was in the tree twice, in two divergent forms, and neither reached the other four sites.
 * A static pin is the only thing that stops the next call site drifting back, because the
 * behavioural proof is a ~20 min Playwright browser run whose signal is 2-in-3 noisy.
 *
 * LIMITATION, STATED UP FRONT. G1-G7 read source AS TEXT, so they pin the SHAPE of the
 * properties they name, not their behaviour: a refactor that preserves the matched text
 * while breaking the property would pass. That is inherent to a guard which may not import a
 * `*.runtime.spec.ts` (`ebatt-378-probe-specs-guard.test.ts:15-19`). G8 is the exception —
 * the helper is a pure module with a type-only Playwright import, so it CAN be imported and
 * driven directly, which is why the poll's actual loop behaviour is proven rather than
 * pattern-matched.
 *
 * The specs are read AS TEXT and never imported. Importing a `*.runtime.spec.ts` from a
 * vitest test pulls `@playwright/test` in as a VALUE and fails collection with "Playwright
 * Test did not expect test() to be called here" — the failure mode
 * `ieee485-add-load-fill-guard.test.ts` already guards repo-wide.
 *
 * `rawSourceOf` / `executableSourceOf` are REPLICATED from
 * `src/__tests__/e2e/ebatt-383-probe-guard.test.ts:76,83` rather than imported: they are
 * module-local there and not exported. Only BLOCK comments are stripped (stripping `//` to
 * end-of-line would corrupt `https://` literals), which is why the guarded specs' `//`
 * comments must never quote a guarded construct — a line comment naming one survives the
 * strip and is counted as code.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { readSceneBox, BOX_POLL_ATTEMPTS } from "../../../e2e/fixtures/scene-box";

const REPO_ROOT = process.cwd();

const HELPER = "e2e/fixtures/scene-box.ts";

/**
 * Every spec that carries the pinned bounding-box assertion, and therefore every spec that
 * must read the box through the shared poll.
 *
 * `e2e/design-studio/ebatt-387-render-cost.runtime.spec.ts` is DELIBERATELY ABSENT and must
 * stay absent. It declares its OWN copy of the helper at a 6-attempt budget rather than 10;
 * its two call sites carry no assertion at all (they return a failed-probe result on a null
 * box); and `src/__tests__/e2e/ebatt-387-render-cost-guard.test.ts` pins that file's shape.
 * Folding it in would change the poll budget of a probe whose entire purpose is measuring
 * render cost — i.e. it would silently alter the measurement. Do not "complete" the
 * extraction. `e2e/design-studio/walkthrough.runtime.spec.ts:541` is likewise absent: it
 * samples the box but deliberately TOLERATES a null one and records the skip, so there is no
 * assertion to protect.
 */
const AFFECTED = [
  "e2e/design-studio/ebatt-378-null-test.runtime.spec.ts",
  "e2e/design-studio/drag-edit.runtime.spec.ts",
  "e2e/design-studio/measure-tool.runtime.spec.ts",
  "e2e/design-studio/ebatt-386-anon-generate.runtime.spec.ts",
  "e2e/design-studio/ebatt-383-stall-bucket.runtime.spec.ts",
] as const;

/** The one assertion every affected site is permitted, byte-pinned. Identical to
 *  `ebatt-383-probe-guard.test.ts:68-69`; duplicated rather than imported because that
 *  constant is module-local there. */
const PINNED_ASSERTION =
  'expect(box, "the scene canvas must have a bounding box").not.toBeNull();';
/** The pre-#632 form — one unguarded read, racing the first sizing pass. Banned. */
const SINGLE_SAMPLE = "const box = await canvas.boundingBox();";
/** The only permitted form. */
const POLLED_SAMPLE = "const box = await readSceneBox(page);";
/** Occurrences of `PINNED_ASSERTION` per file, pinned so no site gains a second assertion
 *  and no replica loses the one it has. #632 replaced sampling expressions only. */
const ASSERTION_COUNTS: Readonly<Record<string, number>> = {
  "e2e/design-studio/ebatt-378-null-test.runtime.spec.ts": 1,
  "e2e/design-studio/drag-edit.runtime.spec.ts": 1,
  "e2e/design-studio/measure-tool.runtime.spec.ts": 1,
  "e2e/design-studio/ebatt-386-anon-generate.runtime.spec.ts": 1,
  "e2e/design-studio/ebatt-383-stall-bucket.runtime.spec.ts": 2,
};

function rawSourceOf(path: string): string {
  const full = join(REPO_ROOT, path);
  expect(existsSync(full), `${path} is missing — renamed or deleted?`).toBe(true);
  return readFileSync(full, "utf-8");
}

/** Block comments only — see the header for why `//` is deliberately kept. */
function executableSourceOf(path: string): string {
  return rawSourceOf(path).replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Every offset at which `needle` occurs in `haystack`. */
function offsetsOf(haystack: string, needle: string): number[] {
  const found: number[] = [];
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    found.push(at);
  }
  return found;
}

/**
 * The statement immediately preceding the one starting at `start`: sliced back from the
 * preceding `;` to whichever of `;`, `{` or `}` closes the statement before THAT.
 *
 * Whole-line `//` comments are dropped from the slice — the affected specs annotate the
 * substituted line, and those annotations are not part of the statement. This is a
 * LINE-level drop inside an already-narrow slice, never the repo-wide `//` strip the header
 * rules out, so no `https://` literal is at risk.
 */
function precedingStatement(executable: string, start: number): string {
  const end = executable.lastIndexOf(";", start);
  if (end === -1) return "";
  const begin =
    Math.max(
      executable.lastIndexOf(";", end - 1),
      executable.lastIndexOf("{", end - 1),
      executable.lastIndexOf("}", end - 1),
    ) + 1;
  return executable
    .slice(begin, end + 1)
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n")
    .trim();
}

describe("EBATT-BUGFIX-632: every pinned scene-box read goes through the shared poll (G1-G8)", () => {
  it("G1 the shared helper exists and exports the polling read and its budget", () => {
    const source = rawSourceOf(HELPER);
    for (const named of [
      "export async function readSceneBox(",
      "export const BOX_POLL_ATTEMPTS",
      "export const BOX_POLL_INTERVAL_MS",
      "export type BoxT",
    ]) {
      expect(
        source.includes(named),
        `${HELPER} no longer exports \`${named}\`. #632's whole premise is ONE shared ` +
          "implementation with a named budget; an unexported constant forces the next " +
          "consumer to re-declare it, which is the drift this item exists to end.",
      ).toBe(true);
    }
  });

  it("G2 the shared helper is assertion-free", () => {
    const assertions =
      executableSourceOf(HELPER).match(/\bexpect(?:\.soft)?\s*\(/g) ?? [];
    expect(
      assertions.length,
      `${HELPER} makes ${assertions.length} assertions, not 0. It MUST stay assertion-free: ` +
        "`src/__tests__/e2e/ebatt-383-probe-guard.test.ts` case S4-5 pins the EXACT number " +
        "of assertions in ebatt-383-stall-bucket.runtime.spec.ts at two, and that pin is " +
        "what stops the stall-bucket probe becoming a gate (EBATT-383 §8.A A5). An " +
        "assertion in here would defeat it for five specs at once. Return null and let " +
        "each call site's own pinned check speak. NOTE the counter matches expect.soft( " +
        "too — a soft assertion still fails the test at teardown, so it is just as much a " +
        "gate.",
    ).toBe(0);
  });

  it("G3 the shared helper never value-imports Playwright", () => {
    const source = rawSourceOf(HELPER);
    expect(
      source.includes('import type { Page } from "@playwright/test"'),
      `${HELPER} does not import Page type-only from @playwright/test.`,
    ).toBe(true);
    const valueImports =
      source.match(/^import\s+(?!type\b)[^\n]*from\s+"@playwright\/test"/gm) ?? [];
    expect(
      valueImports,
      `${HELPER} value-imports @playwright/test. That breaks vitest collection of this ` +
        'guard with "Playwright Test did not expect test() to be called here" — the ' +
        "failure ieee485-add-load-fill-guard.test.ts guards repo-wide. Keep the import " +
        "type-only (e2e/fixtures/stall-bucket.ts precedent).",
    ).toEqual([]);
  });

  it("G4 every pinned assertion is immediately preceded by the polled read", () => {
    for (const spec of AFFECTED) {
      const executable = executableSourceOf(spec);
      const sites = offsetsOf(executable, PINNED_ASSERTION);
      expect(
        sites.length,
        `${spec} carries no pinned bounding-box assertion at all — it was renamed, ` +
          "weakened or deleted. #632 replaces the SAMPLING expression only.",
      ).toBeGreaterThan(0);
      for (const at of sites) {
        expect(
          precedingStatement(executable, at),
          `${spec} asserts on a box it did not read through the shared poll (offset ` +
            `${at}). #604 measured the race: the canvas is visible ~400 ms before its ` +
            "first sizing pass, so a single read returns null against a fully healthy " +
            "page. That is what made the row-6 null test fail 2 runs in 3 (#632).",
        ).toBe(POLLED_SAMPLE);
      }
    }
  });

  it("G5 the unguarded single-sample form is banned in every affected spec", () => {
    for (const spec of AFFECTED) {
      expect(
        executableSourceOf(spec).includes(SINGLE_SAMPLE),
        `${spec} samples the canvas box once, unguarded. Route it through readSceneBox ` +
          "(e2e/fixtures/scene-box.ts). Do NOT paper over it with a bare waitForTimeout: " +
          "a fixed sleep is too short on a slow runner, dead time on a fast one, and it " +
          "hides a canvas that genuinely never sizes.",
      ).toBe(false);
    }
  });

  it("G6 there is exactly one implementation — no affected spec keeps a local copy", () => {
    for (const spec of AFFECTED) {
      const executable = executableSourceOf(spec);
      expect(
        executable.includes('from "../fixtures/scene-box"'),
        `${spec} does not import the shared helper from "../fixtures/scene-box".`,
      ).toBe(true);
      expect(
        executable.includes("async function readSceneBox("),
        `${spec} declares its own readSceneBox. Two copies is exactly how #604's fix ` +
          "reached one site out of six. Import the shared one.",
      ).toBe(false);
    }
  });

  it("G7 assertion counts are unchanged at every site", () => {
    for (const spec of AFFECTED) {
      const count = offsetsOf(executableSourceOf(spec), PINNED_ASSERTION).length;
      expect(
        count,
        `${spec} carries ${count} pinned bounding-box assertions, not ` +
          `${ASSERTION_COUNTS[spec]}. #632 is assertion-count-NEUTRAL by construction: it ` +
          "replaces a sampling expression and touches no assertion. A moved count also " +
          "breaks ebatt-383-probe-guard.test.ts S4-5 (exactly 2 in the stall-bucket " +
          "probe) and ebatt-378-row6-arm-guard.test.ts's EXPECT_COUNT_BEFORE_ARMING.",
      ).toBe(ASSERTION_COUNTS[spec]);
    }
  });

  it("G8 the poll actually retries a zero-area canvas and gives up bounded", async () => {
    const drive = (
      boxes: ReadonlyArray<{ x: number; y: number; width: number; height: number } | null>,
    ): { page: Parameters<typeof readSceneBox>[0]; reads: () => number } => {
      let i = 0;
      const page = {
        locator: () => ({
          first: () => ({
            waitFor: async (): Promise<void> => {},
            boundingBox: async () => boxes[i++] ?? null,
          }),
        }),
        waitForTimeout: async (): Promise<void> => {},
      };
      return {
        page: page as unknown as Parameters<typeof readSceneBox>[0],
        reads: () => i,
      };
    };

    // #604's exact reading: null on the first read, a real 960x590 rect on the next.
    const sized = drive([null, { x: 0, y: 0, width: 960, height: 590 }]);
    expect(
      await readSceneBox(sized.page),
      "readSceneBox returned the first, unsized reading instead of polling for a laid-out " +
        "canvas — the poll is not retrying and #604's race is back.",
    ).toEqual({ x: 0, y: 0, width: 960, height: 590 });

    // A zero-AREA box is as useless as a null one: every call site multiplies by width.
    const zeroArea = drive([{ x: 0, y: 0, width: 0, height: 0 }, { x: 1, y: 2, width: 8, height: 9 }]);
    expect(
      await readSceneBox(zeroArea.page),
      "readSceneBox accepted a zero-area box. Callers compute click points as " +
        "x + width * fraction, so a zero-area rect clicks the canvas corner every time.",
    ).toEqual({ x: 1, y: 2, width: 8, height: 9 });

    // A canvas that NEVER sizes still fails — bounded, and by returning null rather than
    // throwing, so the call site's own pinned assertion is what reports it.
    const never = drive([]);
    expect(
      await readSceneBox(never.page),
      "readSceneBox did not return null for a canvas that never sizes.",
    ).toBeNull();
    expect(
      never.reads(),
      `readSceneBox made ${never.reads()} attempts, not BOX_POLL_ATTEMPTS. An unbounded ` +
        "poll would hang the leg instead of failing it; a shorter one reopens the race.",
    ).toBe(BOX_POLL_ATTEMPTS);
  });
});
