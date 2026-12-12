/**
 * EBATT-699 Sprint 1 guard: the KNOWN_RED budget (empty since EBATT-769) and `R7-unexpected`.
 *
 * Drives the real `judgeBoard()` with the shipped `--selftest` fixture builders
 * (`board`, `failed`, `skipped`, `fileSuite`, `from`, `redRowNos`), so the
 * budget cannot drift from the registry, the two budgets stay disjoint, and the
 * suite-wide requirement keeps failing closed.
 */
import { describe, it, expect } from "vitest";

import { judgeBoard } from "../../../scripts/green-board-judge";
import { KNOWN_RED, type KnownRedEntry } from "../../../scripts/green-board-known-red";
import { SKIP_BUDGET } from "../../../scripts/green-board-skip-budget";
import { REGISTRY } from "../../../scripts/rebaseline-runtime-registry";
import {
  ALL_IDS,
  board,
  failed,
  fileSuite,
  from,
  passed,
  redRowNos,
  skipped,
} from "../../../scripts/green-board-selftest-fixtures";
import type { BoardVerdict, RequirementId } from "../../../scripts/green-board-types";

const S4_FILE = "e2e/design-studio/auto-update.runtime.spec.ts";

/** Case-local fixture, in the shape the shipped entry had before EBATT-769. Never shipped. */
const FIXTURE_KNOWN_RED: readonly KnownRedEntry[] = [
  { specFile: S4_FILE, testTag: "[S4-A-R3]", issues: [654, 698], reason: "Case-local fixture only. NEVER shipped in KNOWN_RED." },
];

const isS4R3 = (e: { specFile: string; testTag: string }): boolean =>
  e.specFile === S4_FILE && e.testTag === "[S4-A-R3]";

function req(v: BoardVerdict, id: RequirementId, ok: boolean) {
  const r = v.requirements.find((x) => x.id === id);
  expect(r, `${id} is missing from the verdict`).toBeDefined();
  expect(r?.ok, `${id} ok=${String(r?.ok)}, expected ${String(ok)} — detail: ${r?.detail}`).toBe(ok);
  expect(r?.detail.trim()).not.toBe("");
  return r as NonNullable<typeof r>;
}

const otherRequirementsPass = (v: BoardVerdict): void => {
  for (const id of ALL_IDS) if (id !== "R7-unexpected") req(v, id, true);
};

describe("EBATT-699 KNOWN_RED budget", () => {
  it("case 1 — is empty since EBATT-769 moved [S4-A-R3] to SKIP_BUDGET", () => {
    expect(KNOWN_RED).toEqual([]);

    const s4 = SKIP_BUDGET.filter(isS4R3);
    expect(s4, "SKIP_BUDGET must hold exactly one [S4-A-R3] entry").toHaveLength(1);
    expect(s4[0].guardVars).toEqual(["E2E_GPU_INTERACTIVE_CAPABLE"]);

    const row1 = REGISTRY.find((r) => r.failureNo === 1);
    expect(row1, "registry row 1 is missing").toBeDefined();
    expect({ specFile: s4[0].specFile, testTag: s4[0].testTag }).toEqual({
      specFile: row1?.specFile,
      testTag: row1?.testTag,
    });
  });

  it("case 2 — is disjoint from SKIP_BUDGET on the (specFile, testTag) pair", () => {
    // Holds vacuously over the empty list today; it binds the next entry.
    const skipPairs = new Set(SKIP_BUDGET.map((b) => JSON.stringify([b.specFile, b.testTag])));
    for (const k of KNOWN_RED) {
      expect(skipPairs.has(JSON.stringify([k.specFile, k.testTag]))).toBe(false);
    }
  });
});

describe("EBATT-699 R7-unexpected", () => {
  it("case 3 — a lone known-red failure is GREEN and R7 names it with its issues", () => {
    const v = judgeBoard(
      from({
        report: board({ 1: failed("TimeoutError: page.waitForResponse: Timeout 2000ms exceeded") }),
        stats: { expected: REGISTRY.length - 1, unexpected: 1, skipped: 0, flaky: 0 },
        knownRed: FIXTURE_KNOWN_RED,
      }),
    );
    expect(v.green).toBe(true);
    expect(redRowNos(v)).toEqual([]);
    expect(v.registry.failed).toBe(1);
    const r = req(v, "R7-unexpected", true);
    expect(r.detail).toContain("[S4-A-R3]");
    expect(r.detail).toContain("#654/#698");
  });

  it("case 4 — any off-registry failure fails R7 and is named, with no red row", () => {
    const off = "e2e/ebatt-999-off-registry.runtime.spec.ts";
    const v = judgeBoard(
      from({
        report: board({ 1: failed("TimeoutError: page.waitForResponse: Timeout 2000ms exceeded") }, [
          fileSuite(off, { title: "[X1] an unexpected off-registry failure", file: off, tests: failed("boom") }),
        ]),
        stats: { expected: REGISTRY.length - 1, unexpected: 2, skipped: 0, flaky: 0 },
        knownRed: FIXTURE_KNOWN_RED,
      }),
    );
    expect(v.green).toBe(false);
    const r = req(v, "R7-unexpected", false);
    expect(r.detail).toContain(off);
    expect(r.detail).toContain("[X1]");
    expect(redRowNos(v)).toEqual([]);
    otherRequirementsPass(v);
  });

  it("case 5 — the skip budget does not budget a failure", () => {
    const file = "e2e/ebatt-333-tech-schedules.runtime.spec.ts";
    const tag = "[§8.A#1]";
    expect(SKIP_BUDGET.some((b) => b.specFile === file && b.testTag === tag)).toBe(true);
    const v = judgeBoard(
      from({
        report: board({}, [fileSuite(file, { title: `${tag} a budgeted skip that failed`, file, tests: failed("boom") })]),
        stats: { expected: REGISTRY.length, unexpected: 1, skipped: 0, flaky: 0 },
      }),
    );
    expect(v.green).toBe(false);
    const r = req(v, "R7-unexpected", false);
    expect(r.detail).toContain(file);
    expect(r.detail).toContain(tag);
    expect(redRowNos(v)).toEqual([]);
  });

  it("case 6 — an absent known-red row stays red", () => {
    const report = {
      suites: (board().suites ?? []).filter((s) => s.file !== S4_FILE),
    };
    const v = judgeBoard(
      from({
        report,
        stats: { expected: REGISTRY.length - 1, unexpected: 0, skipped: 0, flaky: 0 },
      }),
    );
    expect(redRowNos(v)).toEqual([1]);
    expect(v.green).toBe(false);
  });

  it("case 7 — without the budget the same failure is red (seen-red control)", () => {
    const v = judgeBoard(
      from({
        report: board({ 1: failed("TimeoutError: page.waitForResponse: Timeout 2000ms exceeded") }),
        stats: { expected: REGISTRY.length - 1, unexpected: 1, skipped: 0, flaky: 0 },
        knownRed: [],
      }),
    );
    expect(redRowNos(v)).toEqual([1]);
    expect(v.green).toBe(false);
    // The registry row is left to the red-row path, so R7 itself still passes.
    req(v, "R7-unexpected", true);
  });

  it("case 8 — an unattributed unexpected count fails closed", () => {
    const v = judgeBoard(
      from({
        report: board({ 1: failed("TimeoutError: page.waitForResponse: Timeout 2000ms exceeded") }),
        stats: { expected: REGISTRY.length - 1, unexpected: 2, skipped: 0, flaky: 0 },
        knownRed: FIXTURE_KNOWN_RED,
      }),
    );
    expect(v.green).toBe(false);
    const r = req(v, "R7-unexpected", false);
    expect(r.detail).toContain("stats.unexpected is 2");
  });

  it("case 9 — a healed entry is reported, not failed", () => {
    const r = req(judgeBoard(from({ knownRed: FIXTURE_KNOWN_RED })), "R7-unexpected", true);
    expect(r.detail).toContain("[S4-A-R3]");
    expect(r.detail).toContain("did NOT fail this run");
  });
});

describe("EBATT-769 [S4-A-R3] as a budgeted capability skip", () => {
  const S4_SKIPPED_STATS = { expected: REGISTRY.length - 1, unexpected: 0, skipped: 1, flaky: 0 };

  it("case 10 — the post-EBATT-769 nightly shape is GREEN under the shipped budgets", () => {
    const v = judgeBoard(from({ report: board({ 1: skipped() }), stats: S4_SKIPPED_STATS }));
    expect(v.green).toBe(true);
    expect(redRowNos(v)).toEqual([]);
    expect(v.unbudgetedSkips).toEqual([]);
    expect(v.registry.skipped).toBe(1);

    const r1 = req(v, "R1-skips", true);
    expect(r1.detail).toContain("20-entry budget");
    const r7 = req(v, "R7-unexpected", true);
    expect(r7.detail).toContain("no known-red failure this run");
    expect(r7.detail).not.toContain("did NOT fail");
  });

  it("case 11 — an unbudgeted skip still fails (seen-red control)", () => {
    const v = judgeBoard(
      from({
        report: board({ 1: skipped() }),
        stats: S4_SKIPPED_STATS,
        budget: SKIP_BUDGET.filter((e) => !isS4R3(e)),
      }),
    );
    expect(v.green).toBe(false);
    const r1 = req(v, "R1-skips", false);
    expect(r1.detail).toContain(S4_FILE);
    expect(r1.detail).toContain("[S4-A-R3]");
    expect(v.unbudgetedSkips).toHaveLength(1);
  });

  it("case 12 — on a capable runner a failing [S4-A-R3] is red again", () => {
    const v = judgeBoard(
      from({
        report: board({ 1: failed("TimeoutError: page.waitForResponse: Timeout 2000ms exceeded") }),
        stats: { expected: REGISTRY.length - 1, unexpected: 1, skipped: 0, flaky: 0 },
      }),
    );
    expect(redRowNos(v)).toEqual([1]);
    expect(v.green).toBe(false);
  });

  it("case 13 — a budgeted [S4-A-R3] skip plus a passing off-registry [S4-A] is GREEN", () => {
    const v = judgeBoard(
      from({
        report: board({ 1: skipped() }, [
          fileSuite(S4_FILE, {
            title: "[S4-A] auto-update R1, R2 and R4 against the live Worker runtime",
            file: S4_FILE,
            tests: passed(),
          }),
        ]),
        stats: { expected: REGISTRY.length, unexpected: 0, skipped: 1, flaky: 0 },
      }),
    );
    expect(v.green).toBe(true);
    expect(v.unbudgetedSkips).toEqual([]);
    expect(v.registry.skipped).toBe(1);
  });
});
