/**
 * EBATT-369 Sprint 3 (P09) — the green-board gate's `--selftest` CASES: the 12
 * SPEC §5 Sprint-3 cases plus one review-driven regression (case 13, R6's
 * `cancelled`/no-conclusion legs). The fixture data they run over is in
 * `green-board-selftest-fixtures.ts`.
 *
 * Pure: no `fs`, no network, no clock, no `console`, no top-level side effect
 * (SPEC §7). The gate is passed in as `GateApi` rather than imported, so nothing
 * here creates a runtime import cycle with `verify-green-board.ts`; the only edge
 * back is `import type`.
 */

import { REGISTRY } from "./rebaseline-runtime-registry";
import { SKIP_BUDGET } from "./green-board-skip-budget";
import type { GateApi } from "./verify-green-board";
import {
  ALL_GREEN, ALL_IDS, ARTIFACTS_NO_DIAGNOSTICS, ARTIFACTS_ZERO_DIAGNOSTICS, AUTHZ_STEP, GATE_STEP,
  LATE_CONDITIONAL_STEP, POSTURE_STEP, SEED_LOG_CLEAN, SEED_LOG_ECHO_AND_EMITTED_ON_ONE_LINE,
  SEED_LOG_WARNED_RAW, SEED_LOG_WARNED_RENDERED,
  STEPS_GATE_CANCELLED, STEPS_GATE_NO_CONCLUSION, STEPS_POSTURE_FAILED,
  board, budgetPlus, failed, fileSuite, from, isGreen, mentions, redRowNos, requirement, skipped,
  type Fail,
} from "./green-board-selftest-fixtures";

/** One `--selftest` case. `run` must not perform I/O. */
export interface SelftestCase {
  /** The SPEC §5 Sprint-3 test-case number; >12 is a review-driven addition. */
  readonly n: number;
  readonly name: string;
  run(api: GateApi, fail: Fail): void;
}

function throws(fail: Fail, api: GateApi, what: string, thunk: () => unknown): void {
  try {
    thunk();
    fail(`${what} did not throw`);
  } catch (err) {
    if (!(err instanceof api.GateInputError)) fail(`${what} threw ${String(err)}, not a GateInputError`);
  }
}

export const SELFTEST_CASES: readonly SelftestCase[] = [
  {
    n: 1,
    name: "a fully green board → green:true and all seven requirements PASS",
    run: (api, fail) => {
      const v = api.judgeBoard(ALL_GREEN);
      isGreen(fail, v, true);
      for (const id of ALL_IDS) requirement(fail, v, id, true);
      if (v.redRows.length !== 0) fail(`redRows ${JSON.stringify(redRowNos(v))} !== []`);
      if (v.registry.passed !== REGISTRY.length) {
        fail(`registry.passed ${v.registry.passed} !== ${REGISTRY.length}`);
      }
    },
  },
  {
    n: 2,
    name: "one registry row failed → green:false and that row is in redRows",
    run: (api, fail) => {
      const v = api.judgeBoard(
        from({
          report: board({ 3: failed("page.waitForFunction: Timeout 180000ms exceeded") }),
          stats: { expected: REGISTRY.length - 1, unexpected: 1, skipped: 0, flaky: 0 },
        }),
      );
      isGreen(fail, v, false);
      if (redRowNos(v).join(",") !== "3") fail(`redRows ${JSON.stringify(redRowNos(v))} !== [3]`);
      // No REQUIREMENT fails here: a red row alone must be able to flip the verdict.
      for (const id of ALL_IDS) requirement(fail, v, id, true);
    },
  },
  {
    n: 3,
    name: "a skip that IS in the budget → absent from unbudgetedSkips, R1-skips PASS",
    run: (api, fail) => {
      const file = "e2e/ebatt-333-tech-schedules.runtime.spec.ts";
      const tag = "[§8.A#1]";
      const v = api.judgeBoard(
        from({
          report: board({}, [fileSuite(file, { title: `${tag} vendor sees the schedule`, file, tests: skipped() })]),
          stats: { expected: REGISTRY.length, unexpected: 0, skipped: 1, flaky: 0 },
        }),
      );
      if (v.unbudgetedSkips.length !== 0) fail(`unbudgetedSkips ${JSON.stringify(v.unbudgetedSkips)} !== []`);
      const r = requirement(fail, v, "R1-skips", true);
      mentions(fail, r.detail, "1 suite-wide skip", "R1-skips detail");
      isGreen(fail, v, true);
    },
  },
  {
    n: 4,
    name: "a skip that is NOT in the budget → R1-skips FAIL and the test is named",
    run: (api, fail) => {
      // Deliberately OFF the 26-row registry: an R1 scoped to the registry
      // instead of to the flat spec list would pass this vacuously.
      const file = "e2e/ebatt-999-not-in-the-registry.runtime.spec.ts";
      const tag = "[UNBUDGETED]";
      const v = api.judgeBoard(
        from({
          report: board({}, [fileSuite(file, { title: `${tag} a new skip nobody declared`, file, tests: skipped() })]),
          stats: { expected: REGISTRY.length, unexpected: 0, skipped: 1, flaky: 0 },
        }),
      );
      const r = requirement(fail, v, "R1-skips", false);
      mentions(fail, r.detail, file, "R1-skips detail");
      mentions(fail, r.detail, tag, "R1-skips detail");
      if (v.unbudgetedSkips.length !== 1) fail(`unbudgetedSkips ${JSON.stringify(v.unbudgetedSkips)} !== 1 entry`);
      if (v.redRows.length !== 0) {
        fail(`redRows ${JSON.stringify(redRowNos(v))} !== [] — R1 alone must be able to flip the verdict`);
      }
      isGreen(fail, v, false);
    },
  },
  {
    n: 5,
    name: "canary row 21 skipped → R2-canaries FAIL even though nothing failed",
    run: (api, fail) => {
      const v = api.judgeBoard(
        from({
          report: board({ 21: skipped() }),
          stats: { expected: REGISTRY.length - 1, unexpected: 0, skipped: 1, flaky: 0 },
          budget: budgetPlus(21),
        }),
      );
      const r = requirement(fail, v, "R2-canaries", false);
      mentions(fail, r.detail, "row 21=skipped", "R2-canaries detail");
      requirement(fail, v, "R1-skips", true); // isolation: only R2 may fail
      if (v.redRows.length !== 0) fail(`redRows ${JSON.stringify(redRowNos(v))} !== [] — a skip is not a failure`);
      isGreen(fail, v, false);
    },
  },
  {
    n: 6,
    name: "row 20 skipped → R4-row20 FAIL",
    run: (api, fail) => {
      const v = api.judgeBoard(
        from({
          report: board({ 20: skipped() }),
          stats: { expected: REGISTRY.length - 1, unexpected: 0, skipped: 1, flaky: 0 },
          budget: budgetPlus(20),
        }),
      );
      const r = requirement(fail, v, "R4-row20", false);
      mentions(fail, r.detail, "row 20=skipped", "R4-row20 detail");
      requirement(fail, v, "R2-canaries", true); // isolation: only R4 may fail
      isGreen(fail, v, false);
    },
  },
  {
    n: 7,
    name: "an EMITTED re-seed warning in EITHER form → R3-seed FAIL; omitted → unproven, NOT a PASS",
    run: (api, fail) => {
      // The `##[warning]` leg is the one that matters: it is byte-verbatim from
      // run 30281703146:14217, the only measured log in which the re-seed really
      // failed. An R3 needle that matches only `::warning::` PASSES this log,
      // which is the exact condition R3 exists to catch.
      const rendered = api.judgeBoard(from({ seedLog: SEED_LOG_WARNED_RENDERED }));
      const rr = requirement(fail, rendered, "R3-seed", false);
      mentions(fail, rr.detail, "##[warning]re-seed seed-expert-reply-e2e.ts failed", "R3-seed(rendered) detail");
      isGreen(fail, rendered, false);

      const raw = api.judgeBoard(from({ seedLog: SEED_LOG_WARNED_RAW }));
      const rw = requirement(fail, raw, "R3-seed", false);
      mentions(fail, rw.detail, "re-seed seed-expert-reply-e2e.ts failed", "R3-seed(raw) detail");
      isGreen(fail, raw, false);

      const omitted = api.judgeBoard(from({ seedLog: undefined }));
      const ro = requirement(fail, omitted, "R3-seed", false);
      mentions(fail, ro.detail, "unproven", "R3-seed(omitted) detail");
      isGreen(fail, omitted, false);

      // The false-FAIL regression: SEED_LOG_CLEAN *contains* the needle, but only
      // inside the workflow's own echoed `|| echo "::warning::…"` command source.
      // Run 30497429037's log is exactly this shape and its re-seed DID succeed
      // (SPEC §2.4(3)); a naive substring test makes GREEN unreachable forever.
      const clean = requirement(fail, api.judgeBoard(from({ seedLog: SEED_LOG_CLEAN })), "R3-seed", true);
      // …and the PASS detail publishes a BYTE count. SEED_LOG_CLEAN carries `§`
      // (2 bytes) and the ANSI escapes, so bytes > UTF-16 code units here; a
      // String.length figure would understate what Sprint 4 prints as bytes.
      mentions(fail, clean.detail, `${Buffer.byteLength(SEED_LOG_CLEAN, "utf8")}-byte log`, "R3-seed(clean) detail");
      if (Buffer.byteLength(SEED_LOG_CLEAN, "utf8") <= SEED_LOG_CLEAN.length) {
        fail("fixture bug: SEED_LOG_CLEAN has no multi-byte character, so it cannot catch a String.length byte count");
      }
      // Review L2: the discriminator is a STRIP, not a line-wide veto, so one line
      // carrying BOTH the echoed source and a real annotation still FAILs.
      requirement(fail, api.judgeBoard(from({ seedLog: SEED_LOG_ECHO_AND_EMITTED_ON_ONE_LINE })), "R3-seed", false);
    },
  },
  {
    n: 8,
    name: "a step with conclusion:failure → R6-steps FAIL and the step is named",
    run: (api, fail) => {
      const v = api.judgeBoard(from({ steps: STEPS_POSTURE_FAILED }));
      const r = requirement(fail, v, "R6-steps", false);
      mentions(fail, r.detail, POSTURE_STEP, "R6-steps detail");
      mentions(fail, r.detail, "#12", "R6-steps detail");
      isGreen(fail, v, false);
    },
  },
  {
    n: 9,
    name: "steps skipped BEHIND a failure are one consequence line, not extra FAILs",
    run: (api, fail) => {
      const v = api.judgeBoard(from({ steps: STEPS_POSTURE_FAILED }));
      const reds = v.requirements.filter((x) => !x.ok);
      if (reds.length !== 1 || reds[0]?.id !== "R6-steps") {
        fail(`failing requirements ${JSON.stringify(reds.map((x) => x.id))} !== ["R6-steps"]`);
      }
      const r = requirement(fail, v, "R6-steps", false);
      mentions(fail, r.detail, AUTHZ_STEP, "R6-steps detail");
      mentions(fail, r.detail, GATE_STEP, "R6-steps detail");
      // The later conditional skip (#36) ran AFTER an unrelated success, so it is
      // not a consequence of the failure and must not be reported as one.
      if (r.detail.includes(LATE_CONDITIONAL_STEP)) {
        fail(`R6-steps detail names the unrelated conditional skip ${JSON.stringify(LATE_CONDITIONAL_STEP)}`);
      }
    },
  },
  {
    n: 10,
    name: "zero-byte or absent runtime-diagnostics → R5-artifacts FAIL; unsupplied → unproven",
    run: (api, fail) => {
      const zero = api.judgeBoard(from({ artifacts: ARTIFACTS_ZERO_DIAGNOSTICS }));
      mentions(fail, requirement(fail, zero, "R5-artifacts", false).detail, "0 B", "R5(zero) detail");
      isGreen(fail, zero, false);

      const missing = api.judgeBoard(from({ artifacts: ARTIFACTS_NO_DIAGNOSTICS }));
      mentions(fail, requirement(fail, missing, "R5-artifacts", false).detail, "absent", "R5(absent) detail");

      const unsupplied = api.judgeBoard(from({ artifacts: undefined }));
      mentions(fail, requirement(fail, unsupplied, "R5-artifacts", false).detail, "unproven", "R5(unsupplied) detail");
    },
  },
  {
    n: 11,
    name: "the real data is the size the gate was built against",
    run: (_api, fail) => {
      if (SKIP_BUDGET.length !== 20) fail(`SKIP_BUDGET.length ${SKIP_BUDGET.length} !== 20`);
      if (REGISTRY.length !== 26) fail(`REGISTRY.length ${REGISTRY.length} !== 26`);
    },
  },
  {
    n: 12,
    name: "malformed input and bad usage throw GateInputError → exit 2, not NOT-GREEN",
    run: (api, fail) => {
      throws(fail, api, "malformed results JSON", () => api.parseResults("{ not json"));
      throws(fail, api, "results JSON with no top-level stats", () => api.parseResults('{"suites":[]}'));
      throws(fail, api, "results JSON with a non-numeric stat", () =>
        api.parseResults('{"suites":[],"stats":{"expected":"58","unexpected":0,"skipped":0,"flaky":0}}'),
      );
      throws(fail, api, "--steps with no value", () => api.parseArgs(["--steps"]));
      throws(fail, api, "--artifacts followed by another flag", () => api.parseArgs(["--artifacts", "--steps", "x"]));
      throws(fail, api, "an unknown flag", () => api.parseArgs(["--nope"]));
      throws(fail, api, "jobs JSON with no jobs array", () => api.parseSteps("{}"));
      throws(fail, api, "artifacts JSON with no artifacts array", () => api.parseArtifacts("{}"));
      if (api.MALFORMED_EXIT_CODE !== 2) {
        fail(`MALFORMED_EXIT_CODE ${api.MALFORMED_EXIT_CODE} !== 2 — malformed must differ from NOT GREEN (1)`);
      }
      // …and well-formed input must NOT throw.
      const good = api.parseResults('{"suites":[],"stats":{"expected":58,"unexpected":13,"skipped":13,"flaky":0}}');
      if (good.stats.expected !== 58 || good.stats.skipped !== 13) {
        fail(`well-formed parse lost stats: ${JSON.stringify(good.stats)}`);
      }
      const args = api.parseArgs(["r.json", "--steps", "j.json", "--artifacts", "a.json", "--seed-log", "l.txt"]);
      if (args.resultsPath !== "r.json" || args.stepsPath !== "j.json" || args.artifactsPath !== "a.json") {
        fail(`parseArgs lost a path: ${JSON.stringify(args)}`);
      }
    },
  },
  {
    // NOT a SPEC §5 case — added in the Sprint-3 review pass. R6's PASS branch
    // keyed only off `failure`, so a `cancelled` or unparseable conclusion read
    // as PASS and was counted in the published "N ran" tally.
    n: 13,
    name: "a cancelled or no-conclusion step → R6-steps FAIL, and never counted as having run",
    run: (api, fail) => {
      for (const [what, steps] of [
        ["cancelled", STEPS_GATE_CANCELLED],
        ["no conclusion", STEPS_GATE_NO_CONCLUSION],
      ] as const) {
        const v = api.judgeBoard(from({ steps }));
        const r = requirement(fail, v, "R6-steps", false);
        mentions(fail, r.detail, GATE_STEP, `R6-steps(${what}) detail`);
        mentions(fail, r.detail, "#14", `R6-steps(${what}) detail`);
        mentions(fail, r.detail, "neither ran nor were deliberately skipped", `R6-steps(${what}) detail`);
        if (r.detail.includes("concluded failure")) {
          fail(`R6-steps(${what}) detail calls it a failure, which it is not: ${r.detail}`);
        }
        if (r.detail.includes("ran,")) fail(`R6-steps(${what}) detail publishes a "ran" tally on a FAIL: ${r.detail}`);
        isGreen(fail, v, false);
      }
      // The PASS branch counts only `success` as "ran": STEPS_ALL_OK is 6 steps,
      // 5 success + 1 deliberate skip, so the tally must read "5 ran, 1 skipped".
      const green = requirement(fail, api.judgeBoard(ALL_GREEN), "R6-steps", true);
      mentions(fail, green.detail, "(5 ran, 1 skipped)", "R6-steps(all-ok) detail");
    },
  },
];
