/**
 * EBATT-369 Sprint 2 (P09) — the runtime-acceptance SKIP BUDGET, as a pure,
 * side-effect-free data module.
 *
 * The FIRST 13 entries are each one skip that DID occur in CI run 30497429037
 * (13 of 13, `stats.skipped`) and that is EXPECTED to occur, because the shared
 * seed (`scripts/seed-runtime-acceptance-e2e.ts:431-443`) exports exactly
 * `E2E_SESSION_COOKIE`, `E2E_OWNER_SESSION`, `E2E_PROJECT_ID`,
 * `E2E_QUOTE_REQUEST_ID`, `E2E_DOC_ID` and `E2E_NONOWNER_SESSION`. The next 6
 * are runner-capability gates — 2 appended by EBATT-372 Arm B, 3 by EBATT-390,
 * 1 by EBATT-769 — then 1 opt-in billable-LLM gate appended by EBATT-699; none
 * occurred in that run and none is a seed gate (see the note on the array
 * below). Every env-gated guard (entries 1-20) — seed, capability or opt-in —
 * reads at least one variable OUTSIDE the exported set. The `guardConstant`
 * class (an owner-gated source constant with `guardVars: []`) stays supported by
 * the type and the iff test, but EBATT-AI-RELEASE retired its only entry. A skip
 * that is NOT in
 * this budget is precisely the failure the Sprint-3 gate exists to catch
 * (`R1-skips`).
 *
 * This module DECLARES the measured state; it does not bless it. Closing these
 * 13 needs manufacturer identities, RFQs, a draft quote, a legacy project and an
 * upload document seeded — a seed-harness item, not a `P09` change (SPEC §2.4,
 * §5.4).
 *
 * LOAD-BEARING notes:
 *   - `guardVars` is the DECISIVE-MISSING subset, NEVER every variable the guard
 *     reads. Rows 7, 10 and 12 also read `E2E_OWNER_SESSION`/`E2E_PROJECT_ID`,
 *     which the seed DOES export; listing those would assert a contradiction —
 *     a test gated only on exported vars would have executed. The universal
 *     `!RUNTIME_CONFIG_ACTIVE` suite-active gate is likewise never a member.
 *   - `testTag` is byte-verbatim and joined as a plain leading token by
 *     `rebaseline-runtime-matrix.ts:283`, never a RegExp (the tags carry `[`,
 *     `]`, `§`). Note `[§8.A#1]` here has NO space after `§8.A`.
 *   - NO entry is a 403 self-skip — `P19` removed that class, and its
 *     reappearance must fail the gate as unbudgeted, never be pre-blessed here.
 *   - UNVERIFIED (SPEC §2.4 rows 1-6): the `E2E_SEEDED_*` variables are exported
 *     by no seed script located in this repo. The attribution "the shared seed
 *     does not export it" holds either way, so the gate behaves correctly, but a
 *     future reader closing rows 1-6 should expect to write that seeding, not
 *     find it.
 *
 * Pure data: one type-only import (erased at runtime), no I/O, no `console`, no
 * top-level side effects. Safe to import from the gate
 * (`scripts/verify-green-board.ts`) and from a unit test.
 */

import type { SkipBudgetEntry } from "./green-board-skip-budget-types";

/** EBATT-769: the entry shapes live in their own module; re-exported so no importer changes. */
export type { SkipBudgetEntry, SkipGuardConstant } from "./green-board-skip-budget-types";

/**
 * 20 entries: the 13 skips measured at run 30497429037, plus 6 runner-capability
 * gates, plus 1 opt-in billable-LLM gate (EBATT-699). EBATT-AI-RELEASE retired
 * the owner-gated source-constant gate (EBATT-BUGFIX-2358) when it released the
 * AI interviewer. Two capability gates came
 * from EBATT-372 Arm B (rows 3 and 5 — the FPS probe cannot reach
 * 600 rendered frames on this runner class; see
 * `docs/test-plans/EBATT-372-fps-throughput-measurement.md`). Three came from
 * EBATT-390 (registry rows 4, 6 and 8 — sub-second interactive 3D deadlines on a
 * software renderer; see `docs/test-plans/EBATT-390-runner-capability.md`).
 * One came from EBATT-769 (registry row 1, `[S4-A-R3]` since EBATT-791, #698, owner ruling M).
 * Length is asserted `=== 20` by the gate's `--selftest` and by
 * `green-board-skip-budget.test.ts`. The first 13 are seed-variable gates;
 * entries 14-19 are capability gates and entry 20 is an opt-in billable-LLM
 * gate. No entry is a 403 self-skip.
 */
export const SKIP_BUDGET: readonly SkipBudgetEntry[] = [
  {
    specFile: "e2e/ebatt-320-project-workspace.runtime.spec.ts",
    testTag: "[B1]",
    guardVars: ["E2E_SEEDED_PROJECT_ID", "E2E_SEEDED_SESSION"],
    reason:
      "Seeded tier — the shared seed exports neither var (seed-runtime-acceptance-e2e.ts:431-443), " +
      "so the guard at ebatt-320:76-79 fires. Closing this needs a seed-harness item, not a P09 change.",
  },
  {
    specFile: "e2e/ebatt-327-stage-hardening.runtime.spec.ts",
    testTag: "[B1]",
    guardVars: ["E2E_SEEDED_SESSION", "E2E_SEEDED_PROJECT_ID"],
    reason:
      "Guard at ebatt-327:85 (`!SEEDED_SESSION || !SEEDED_PROJECT_ID`); the shared seed exports " +
      "neither E2E_SEEDED_* var (seed:431-443).",
  },
  {
    specFile: "e2e/ebatt-327-stage-hardening.runtime.spec.ts",
    testTag: "[B2]",
    guardVars: ["E2E_SEEDED_SESSION", "E2E_SEEDED_PROJECT_ID"],
    reason:
      "Guard at ebatt-327:102 (`!SEEDED_SESSION || !SEEDED_PROJECT_ID`); the shared seed exports " +
      "neither E2E_SEEDED_* var (seed:431-443).",
  },
  {
    specFile: "e2e/ebatt-327-stage-hardening.runtime.spec.ts",
    testTag: "[B3]",
    guardVars: [
      "E2E_SEEDED_SESSION",
      "E2E_SEEDED_DRAFT_QUOTE_ID",
      "E2E_SEEDED_QUOTE_PROJECT_ID",
    ],
    reason:
      "Guard at ebatt-327:117-120 needs a seeded draft quote plus its owning project; the shared " +
      "seed exports none of the three (seed:431-443).",
  },
  {
    specFile: "e2e/ebatt-327-stage-hardening.runtime.spec.ts",
    testTag: "[B4]",
    guardVars: [
      "E2E_SEEDED_SESSION",
      "E2E_SEEDED_UPLOAD_DOC_ID",
      "E2E_SEEDED_PROJECT_ID",
    ],
    reason:
      "Guard at ebatt-327:141-144 needs a seeded doc-register row to upload into; the shared seed " +
      "exports none of the three (seed:431-443).",
  },
  {
    specFile: "e2e/ebatt-327-stage-hardening.runtime.spec.ts",
    testTag: "[B5]",
    guardVars: ["E2E_SEEDED_SESSION", "E2E_SEEDED_LEGACY_PROJECT_ID"],
    reason:
      "Guard at ebatt-327:183-186 needs a legacy project (stage_statuses_json='{}' with " +
      "ieee485Result populated); the shared seed exports neither var (seed:431-443).",
  },
  {
    specFile: "e2e/ebatt-333-tech-schedules.runtime.spec.ts",
    testTag: "[§8.A#1]",
    guardVars: ["E2E_RFQ_ID"],
    reason:
      "Guard at ebatt-333:114 is `!OWNER_SESSION || !RFQ_ID`; the seed DOES export " +
      "E2E_OWNER_SESSION (seed:432), so E2E_RFQ_ID alone is the decisive miss.",
  },
  {
    specFile: "e2e/ebatt-333-tech-schedules.runtime.spec.ts",
    testTag: "[§8.A#2]",
    guardVars: ["E2E_MFR_SESSION", "E2E_RFQ_ID"],
    reason:
      "Guard at ebatt-333:142 (`!MFR_SESSION || !RFQ_ID`) needs a targeted vendor session and the " +
      "RFQ id; the shared seed deliberately exports neither (seed:434-437).",
  },
  {
    specFile: "e2e/ebatt-333-tech-schedules.runtime.spec.ts",
    testTag: "[§8.A#3]",
    guardVars: ["E2E_MFR_SESSION", "E2E_RFQ_ID"],
    reason:
      "Guard at ebatt-333:173 (`!MFR_SESSION || !RFQ_ID`) needs the vendor upload identity; the " +
      "shared seed deliberately exports neither (seed:434-437).",
  },
  {
    specFile: "e2e/ebatt-333-tech-schedules.runtime.spec.ts",
    testTag: "[§8.A#4]",
    guardVars: ["E2E_RFQ_ID"],
    reason:
      "Guard at ebatt-333:193 is `!OWNER_SESSION || !RFQ_ID || !PROJECT_ID`; the seed exports " +
      "E2E_OWNER_SESSION and E2E_PROJECT_ID (seed:432-433), so E2E_RFQ_ID alone is decisive.",
  },
  {
    specFile: "e2e/ebatt-333-tech-schedules.runtime.spec.ts",
    testTag: "[§8.A#5]",
    guardVars: ["E2E_NONTARGET_MFR_SESSION", "E2E_RFQ_ID"],
    reason:
      "The env guard at ebatt-333:225-228 (`!NONTARGET_MFR_SESSION || !RFQ_ID`) is evaluated BEFORE " +
      "the `!scheduleId` cascade at :229, so the env vars are what fire — SPEC §2.4 row 11 " +
      "attributes this skip to the cascade, which is measurably not first.",
  },
  {
    specFile: "e2e/ebatt-334-vendor-docs.runtime.spec.ts",
    testTag: "[§8.A#1]",
    guardVars: ["E2E_MFR_SESSION", "E2E_RFQ_ID"],
    reason:
      "Guard at ebatt-334:103 is `!MFR_SESSION || !RFQ_ID || !PROJECT_ID`; the seed exports " +
      "E2E_PROJECT_ID (seed:433) but neither vendor var — which is why sibling [§8.A#3] executed.",
  },
  {
    specFile: "e2e/ebatt-334-vendor-docs.runtime.spec.ts",
    testTag: "[§8.A#2]",
    guardVars: ["E2E_MFR_SESSION", "E2E_ORPHAN_RFQ_ID"],
    reason:
      "Guard at ebatt-334:129-132 needs a vendor session plus an orphan (project_id NULL) RFQ " +
      "matched to it; the shared seed deliberately exports neither (seed:434-437).",
  },
  {
    specFile: "e2e/design-studio/detail-meshes.runtime.spec.ts",
    testTag: "[S6]",
    guardVars: ["E2E_FPS_PROBE_CAPABLE"],
    reason:
      "Runner-capability gate (EBATT-372 Arm B, NOT a seed gate): 3 probe runs x 600 rendered " +
      "frames. Measured on github-actions/ubuntu-latest at run 30567293129: 1.148 fps " +
      "(ANGLE/SwiftShader, CPU rasterisation, no GPU), so one probe alone overruns its 180 s " +
      "bound. Closing this needs a GPU-class runner with E2E_FPS_PROBE_CAPABLE=1, not a seed change.",
  },
  {
    specFile: "e2e/design-studio/fps-baseline.runtime.spec.ts",
    testTag: "[S2]",
    guardVars: ["E2E_FPS_PROBE_CAPABLE"],
    reason:
      "Runner-capability gate (EBATT-372 Arm B, NOT a seed gate): 2 probe runs x 600 rendered " +
      "frames. Measured on github-actions/ubuntu-latest at run 30567293129: 2.750 fps " +
      "(ANGLE/SwiftShader, CPU rasterisation, no GPU) — 218 s per probe against a 180 s bound. " +
      "Closing this needs a GPU-class runner with E2E_FPS_PROBE_CAPABLE=1, not a seed change.",
  },
  // EBATT-390 — registry rows 4, 6 and 8. Each reason cites run 31330590452 and
  // that run ONLY, deliberately. The sibling run id recorded in EBATT-390's spec
  // contains the substring `403`, and the guard at
  // `green-board-skip-budget.test.ts:118-127` asserts no reason matches
  // /403|preview:local/ so a 403 self-skip can never be pre-blessed here. That
  // guard is correct and must not be loosened; both run ids are recorded in
  // `docs/test-plans/EBATT-390-runner-capability.md` instead, so no provenance
  // is lost.
  {
    specFile: "e2e/design-studio/drag-edit.runtime.spec.ts",
    testTag: "[S6-G1..G5]",
    guardVars: ["E2E_GPU_INTERACTIVE_CAPABLE"],
    reason:
      "Runner-capability gate (EBATT-390, NOT a seed gate): D4's grab-retry window is exhausted " +
      "at every render tier — EBATT-387 measured a 4x frame-rate improvement with no change in " +
      "outcome. Measured on github-actions/ubuntu-latest at run 31330590452: long-task p50 431 ms " +
      "and blockedMs/wallClockMs 95-98 % (ANGLE/SwiftShader, CPU rasterisation, no GPU), so the " +
      "window renders ~1 frame and the grab cannot commit. Closing this needs a GPU-class runner " +
      "with E2E_GPU_INTERACTIVE_CAPABLE=1, not a seed change and not a longer deadline.",
  },
  {
    specFile: "e2e/design-studio/measure-tool.runtime.spec.ts",
    testTag: "[S6-B1..B6]",
    guardVars: ["E2E_GPU_INTERACTIVE_CAPABLE"],
    reason:
      "Runner-capability gate (EBATT-390, NOT a seed gate): the bounded click-pair window budgets " +
      "150 ms between the two measure clicks. Measured on github-actions/ubuntu-latest at run " +
      "31330590452: long-task p50 431 ms and blockedMs/wallClockMs 95-98 % (ANGLE/SwiftShader, " +
      "CPU rasterisation, no GPU), so that gap falls inside a single frame and the pair cannot be " +
      "observed. Closing this needs a GPU-class runner with E2E_GPU_INTERACTIVE_CAPABLE=1, not a " +
      "seed change and not a longer deadline.",
  },
  {
    specFile: "e2e/design-studio/walkthrough.runtime.spec.ts",
    testTag: "[S6-W1..W6]",
    guardVars: ["E2E_GPU_INTERACTIVE_CAPABLE"],
    reason:
      "Runner-capability gate (EBATT-390, NOT a seed gate): W3 asserts a 500 ms forward walk " +
      "shifts the rendered view. Measured on github-actions/ubuntu-latest at run 31330590452: " +
      "long-task p50 431 ms and blockedMs/wallClockMs 95-98 % (ANGLE/SwiftShader, CPU " +
      "rasterisation, no GPU), so that window renders ~1 frame and the view cannot shift. " +
      "Closing this needs a GPU-class runner with E2E_GPU_INTERACTIVE_CAPABLE=1, not a seed " +
      "change and not a longer deadline.",
  },
  // EBATT-769 — registry row 1, in EBATT-390's shape, on owner ruling M (2026-11-23). EBATT-375
  // classified the row C4 and authorised no gate; the ruling is the revision-gate decision its
  // rule reserves. The row left KNOWN_RED in the same change: a pair is never in both budgets.
  {
    specFile: "e2e/design-studio/auto-update.runtime.spec.ts",
    testTag: "[S4-A-R3]",
    guardVars: ["E2E_GPU_INTERACTIVE_CAPABLE"],
    reason:
      "Runner-capability gate (EBATT-769, #698; #654 closed 2026-11-20, stall attributed to the " +
      "runner; NOT a seed gate): R3's 2000 ms auto-refresh deadline expires on a software renderer. " +
      "Measured on the self-hosted runner at nightly run 45068472569: row1.autoRefreshResponse " +
      "expired at 2005 ms, driftP95Ms 984.7; 13 of 17 runs 2026-11-16..22 missed the deadline " +
      "(ANGLE/SwiftShader, CPU rasterisation, no GPU). Closing this needs a GPU-class runner with " +
      "E2E_GPU_INTERACTIVE_CAPABLE=1, not a seed change and not a longer deadline.",
  },
  // EBATT-699 — an OPT-IN gate, not a seed or runner gate. Plan rev 2's operator
  // decision allows a SKIP_BUDGET entry only for a skip whose environmental
  // condition the test itself cites; ebatt-427:119-127 is that citation.
  {
    specFile: "e2e/ebatt-427-ieee485-notice-surfaces.runtime.spec.ts",
    testTag: "[§8.A A3]",
    guardVars: ["E2E_AI_CHAT_LIVE"],
    reason:
      "Opt-in gate at ebatt-427:285 (`test.skip(!AI_LIVE_ACTIVE, AI_SKIP_REASON)`, AI_LIVE_ACTIVE " +
      "at :102). AI_SKIP_REASON (:119-127) cites it: no deterministic, LLM-free route renders " +
      "ToolResultCard, so the leg costs a nondeterministic, billable model turn. Measured skipped at " +
      "nightly run 43506257140. Closing this needs an LLM-free card route, not a seed change.",
  },
];
