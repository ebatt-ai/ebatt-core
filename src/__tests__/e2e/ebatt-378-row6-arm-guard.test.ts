/**
 * EBATT-378 Sprint 5 guard (spec §5 Sprint 5 cases 1-4) — row 6's 150 ms click
 * gap is armed with the `paint` recorder, and the arming stays TRANSPARENT.
 *
 * The defining constraint this file exists to pin: the wrapped callback performs
 * ZERO page round-trips. EBATT-375 Sprint 4 wrapped the same gap in the
 * `deadline` recorder, whose two bracketing in-page evaluations dilated a 150 ms
 * window to ~1360 ms on a main thread that stalls ~790-880 ms at a time; that
 * FLIPPED ROW 6 GREEN and destroyed the measurement, and was reverted at
 * 09d5a5b7. A future edit that reaches for `page.evaluate` inside the callback
 * reproduces that defect exactly, and CI would not say so — row 6 turning green
 * reads as good news in every dashboard. S5-G3 turns it red in seconds instead.
 *
 * The spec is read AS TEXT and never imported. Importing a `*.runtime.spec.ts`
 * from a vitest test pulls `@playwright/test` in as a VALUE
 * (deadline-probe.fixture.ts:12-16) and fails collection with "Playwright Test
 * did not expect test() to be called here" — the failure mode
 * `ieee485-add-load-fill-guard.test.ts` already guards repo-wide.
 *
 * `rawSourceOf` / `executableSourceOf` are REPLICATED from
 * `src/__tests__/e2e/ebatt-378-probe-specs-guard.test.ts:49,56` (itself a copy of
 * `ieee485-add-load-fill-guard.test.ts`) rather than imported: they are
 * module-local there and not exported. Only BLOCK comments are stripped —
 * stripping `//` to end-of-line would corrupt `https://` literals repo-wide — so
 * the guarded spec's `//` comments must never quote a guarded construct. They
 * currently do not; the arming comment deliberately says "in-page call" where it
 * means `page.evaluate`, for exactly this reason.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = process.cwd();

/** Row 6 — the only file this sprint modifies. */
const SPEC = "e2e/design-studio/measure-tool.runtime.spec.ts";

const PAINT_FIXTURE = '"../fixtures/paint-timeline.fixture"';
const DEADLINE_FIXTURE = '"../fixtures/deadline-probe.fixture"';

/**
 * Row 6's title, byte-verbatim. It is half the `(specFile, testTag)` join key
 * the EBATT-347 registry uses AND the sole input to the paint sidecar's filename
 * (runtime-diagnostics.ts sanitizes the TITLE, not the path), so a one-character
 * edit both moves the registry row §8.A A8 requires unchanged and silently
 * renames the artifact §8.A A2 reads. Note the em dash before "live Worker".
 */
const ROW_SIX_TITLE =
  "[S6-B1..B6] two clicks measure, the screenshot bytes carry it, Esc exits, " +
  "Clear restores — live Worker + real optimizer";

/**
 * `expect(` count in the executable source BEFORE this sprint armed the row.
 * COUNTED, not guessed: `git show origin/main:<SPEC>` piped through the same
 * block-comment strip yielded 13 (raw count is also 13 — no block comment in the
 * file contains the token). The arming adds NO assertion; this row's verdict
 * must keep meaning exactly what it meant on the merge-base, or §8.A A4's
 * "did row 6 flip?" question becomes unanswerable.
 */
const EXPECT_COUNT_BEFORE_ARMING = 13;

function rawSourceOf(path: string): string {
  const full = join(REPO_ROOT, path);
  expect(existsSync(full), `${path} is missing — renamed or deleted?`).toBe(true);
  return readFileSync(full, "utf-8");
}

/** Block comments only — see the header for why `//` is deliberately kept. */
function executableSourceOf(path: string): string {
  return rawSourceOf(path).replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * The `paint.mark(...)` call text, from the call token to its closing `);`.
 * The first `);` after the token IS the terminator: every inner paren in the
 * call — `pair${pairIdx + 1}`, `waitForTimeout(150)` — closes onto a `,` or a
 * backtick, never onto a `;`. Asserted below rather than assumed.
 */
function markRegionOf(executable: string): string {
  const start = executable.indexOf("paint.mark(");
  expect(start, `${SPEC} no longer calls paint.mark( at all`).toBeGreaterThan(-1);
  const end = executable.indexOf(");", start);
  expect(end, "paint.mark( has no closing );").toBeGreaterThan(start);
  return executable.slice(start, end + 2);
}

/** Region text with `//` comments dropped and whitespace collapsed. Safe here
 *  (and only here): the extracted region carries no URL literal. */
function normalizedMarkCall(executable: string): string {
  return markRegionOf(executable)
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

describe("EBATT-378 Sprint 5: row 6's click gap is armed and the arming is transparent (S5-G1..G6)", () => {
  it("S5-G1 the spec imports test/expect from the composed paint fixture", () => {
    const executable = executableSourceOf(SPEC);
    expect(
      executable.includes(`import { test, expect } from ${PAINT_FIXTURE}`),
      `${SPEC} does not import test/expect from ${PAINT_FIXTURE}. That import IS ` +
        "the opt-in mechanism — without it the `paint` fixture never installs its " +
        "addInitScript and the sidecar §8.A A2 reads is never written.",
    ).toBe(true);
    expect(
      executable.includes(DEADLINE_FIXTURE),
      `${SPEC} still imports from ${DEADLINE_FIXTURE}. The paint fixture EXTENDS ` +
        "that one and re-exports the same `expect`, so importing both is either a " +
        "half-applied revert or two `test` objects in one file.",
    ).toBe(false);
  });

  it("S5-G2 the test destructures both deadline and paint", () => {
    const executable = executableSourceOf(SPEC);
    const testStart = executable.search(/^test\(/m);
    expect(testStart, `${SPEC} has no top-level test(`).toBeGreaterThan(-1);
    const open = executable.indexOf("async ({", testStart);
    const close = executable.indexOf("}) => {", open);
    expect(close, `${SPEC}'s top-level test has no destructured fixture argument`)
      .toBeGreaterThan(open);
    const destructure = executable.slice(open, close);
    expect(
      /\bpaint\b/.test(destructure),
      "`paint` is not destructured. The fixture is { auto: true } so it still " +
        "installs, but `mark` is unreachable and the arming below cannot compile.",
    ).toBe(true);
    expect(
      /\bdeadline\b/.test(destructure),
      "`deadline` was dropped from the destructure. The 3 000 ms clearButton " +
        "wrap still uses it, and §8.A A1 counts this spec's deadline sidecar.",
    ).toBe(true);
  });

  it("S5-G3 the wrapped callback performs no page round-trip", () => {
    const region = markRegionOf(executableSourceOf(SPEC));
    expect(
      region.includes("page.evaluate"),
      "A page.evaluate appeared inside the paint.mark call. This is the exact " +
        "09d5a5b7 defect: each round-trip waits on a main thread that stalls " +
        "~790-880 ms, dilating the 150 ms gap ~9x and flipping row 6 green. The " +
        "instrument must be transparent (spec §2.1, §8.A A3).",
    ).toBe(false);
    const pageCalls = region.match(/page\.[A-Za-z]+/g) ?? [];
    expect(
      pageCalls,
      "the only page.* call inside paint.mark must be the waitForTimeout under " +
        `study; found ${JSON.stringify(pageCalls)}`,
    ).toEqual(["page.waitForTimeout"]);
  });

  it("S5-G4 the wrapped body and the budget are both still 150 ms", () => {
    const call = normalizedMarkCall(executableSourceOf(SPEC));
    expect(
      call.includes("() => page.waitForTimeout(150)"),
      `the wrapped body is no longer () => page.waitForTimeout(150): ${call}`,
    ).toBe(true);
    expect(
      /,\s*150\s*,/.test(call),
      "the paint.mark budget is no longer the literal 150. Arming must not " +
        `become an implicit recalibration of the window under study: ${call}`,
    ).toBe(true);
  });

  it("S5-G5 exactly six row6.clickGap labels are producible", () => {
    const executable = executableSourceOf(SPEC);
    const labels =
      executable.match(
        /`row6\.clickGap\.pair\$\{pairIdx \+ 1\}\.click\$\{clickIdx \+ 1\}`/g,
      ) ?? [];
    expect(
      labels.length,
      "the row6.clickGap label template must appear exactly once, inside the " +
        "nested loops — one literal, six records",
    ).toBe(1);
    // 3 outer pairs...
    const pairs =
      executable.match(/\[\[[\d.]+,\s*[\d.]+\],\s*\[[\d.]+,\s*[\d.]+\]\]/g) ?? [];
    expect(pairs.length, "CLICK_PAIRS must still declare 3 click pairs (D3)").toBe(3);
    expect(
      executable.includes("of CLICK_PAIRS.entries()"),
      "the outer loop no longer enumerates CLICK_PAIRS.entries(), so pairIdx " +
        "cannot number the labels 1..3",
    ).toBe(true);
    // ...x 2 clicks each = 6.
    expect(
      executable.includes("of [p1, p2].entries()"),
      "the inner loop no longer enumerates [p1, p2].entries(), so clickIdx " +
        "cannot number the labels 1..2. §8.A A2 requires exactly six records.",
    ).toBe(true);
  });

  it("S5-G6 title, clearButton wrap and assertion count are unchanged by the arming", () => {
    const executable = executableSourceOf(SPEC);
    expect(
      executable.includes(`test("${ROW_SIX_TITLE}"`),
      "row 6's test title changed. It is half the registry join key (§8.A A8) " +
        "and the sole input to the paint sidecar filename, so an edit here both " +
        "moves a registry row and renames the artifact Sprint 6 reads.",
    ).toBe(true);
    expect(
      /deadline\.measure\(\s*`row6\.clearButton\.pair\$\{pairIdx \+ 1\}`,\s*3_000,/.test(
        executable,
      ),
      "the 3 000 ms clearButton deadline.measure wrap is gone or its budget " +
        "moved. It is deliberately KEPT: it brackets the D3 deadline that " +
        "actually expires, and its budget is ~20x the per-evaluation stall.",
    ).toBe(true);
    const assertions = (executable.match(/expect\(/g) ?? []).length;
    expect(
      assertions,
      `${SPEC} has ${assertions} expect( calls, not ${EXPECT_COUNT_BEFORE_ARMING}. ` +
        "The arming adds NO assertion — if this row's verdict changes meaning, " +
        "§8.A A4 (\"did row 6 flip to expected?\") can no longer be answered.",
    ).toBe(EXPECT_COUNT_BEFORE_ARMING);
  });
});
