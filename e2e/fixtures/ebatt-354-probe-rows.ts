/**
 * EBATT-354 Sprint 2 — the eight-row A2 cluster probe table.
 *
 * Support module for `e2e/ebatt-354-a2-cluster-probe.runtime.spec.ts`; split out
 * under plan fallback FB4. Not collected by vitest or Playwright (see the header
 * of `./ebatt-354-probe-stubs`). The D2 fidelity contract — what is copied
 * byte-verbatim and what was trimmed — is in `./ebatt-354-probe-payloads`.
 *
 * Each row mirrors ONE owning runtime test's route, auth posture, route stubs and
 * pre-affordance drive steps VERBATIM — including row 19's `/tools?tab=battery`
 * and row 15's anonymous posture, which spec §4.4 forbids "correcting". Probing a
 * fixed-up journey would measure a different system and prove nothing about the
 * cluster.
 *
 * Per-row differences that a shared helper must NOT flatten (plan F15):
 *   - rows 15/16/26 click `+ Add Load` first; row 21 does NOT.
 *   - row 17 has no calculate button (the H₂ result computes reactively) and
 *     WAITS for each fill target to become visible before filling it
 *     (EBATT-367; see `fillAfterWait` below). Before EBATT-367 it instead
 *     guarded every fill behind a non-waiting visibility predicate, which
 *     silently skipped all five fills.
 *   - rows 11 and 18 stub the same three routes with DIFFERENT payloads.
 *
 * BOUNDED ACTIONS (extends plan D4). `playwright.preview.config.ts` sets no
 * `actionTimeout`, so a `click()` on the permanently-disabled `Get recommendations`
 * button (rows 11/18) would retry until the 120s test timeout and the probe would
 * never reach its affordance observation. Every action here carries an explicit
 * `PROBE_ACTION_TIMEOUT_MS`. Sprint 3 must therefore NOT read a drive-step timeout
 * as "the owning test's 120s wait also elapsed".
 *
 * The rows 11/18 click failure additionally performs a gate-state read (EBATT-368
 * Sprint 3). That read is seven timeout-carrying DOM reads bounded at
 * `READ_TIMEOUT_MS` each (`./dcsc-gate-state:80`) = 14s worst case, inside the
 * probe spec's 180s per-test budget
 * (`../ebatt-354-a2-cluster-probe.runtime.spec.ts:143`); see the EBATT-368 Sprint 3
 * plan risk R2 for the full arithmetic.
 */
import type { Locator, Page } from "@playwright/test";

import { readDcscGateState } from "./dcsc-gate-state";
import {
  mark,
  messageOf,
  stubBatteries,
  stubDcSystems305,
  stubDcSystems330,
  stubDocRegisterSaveMinimal,
  stubProjectsMinimal,
  stubAuthCheck,
} from "./ebatt-354-probe-stubs";

/** Upper bound on any single drive action and on the affordance wait (plan D4). */
export const PROBE_ACTION_TIMEOUT_MS = 30_000;

/** One cluster row: what to navigate, how to drive it, what to wait for. */
export interface ProbeRow {
  /** EBATT-347 registry `failureNo` — 11, 15, 16, 17, 18, 19, 21, 26. */
  failureNo: number;
  /** Byte-verbatim test title. Sprint 3 and the RA-1 collection check join on it. */
  title: string;
  /** The OWNING TEST's route, never a corrected one (spec §4.4). */
  path: string;
  /** Attach the seeded session cookie, mirroring the owning test. */
  withSession: boolean;
  /** Route stubs — registered BEFORE `page.goto` (plan D1). */
  stub?: (page: Page) => Promise<void>;
  /** Pre-affordance drive steps only (plan D2). */
  drive?: (page: Page) => Promise<void>;
  /** The affordance the owning test waits for. */
  locate: (page: Page) => Locator;
}

const IEEE485_PATH = "/tools/ieee-485-battery-sizing";
const DCSC_PATH = "/tools/dc-system-configurator";

/** ebatt-328/ieee485-323 idiom: `+ Add Load`, three load fields, Calculate. */
async function computeSizing(page: Page): Promise<void> {
  const t = { timeout: PROBE_ACTION_TIMEOUT_MS };
  await page.getByRole("button", { name: "+ Add Load" }).click(t);
  await fillLoadFields(page);
  await page.getByRole("button", { name: "Calculate Battery Capacity" }).click(t);
}

/** The three stable-prefix load inputs, shared by every IEEE 485 row. */
async function fillLoadFields(page: Page): Promise<void> {
  const t = { timeout: PROBE_ACTION_TIMEOUT_MS };
  await page.locator('input[id^="load-power-"]').first().fill("10", t);
  await page.locator('input[id^="load-start-"]').first().fill("0", t);
  await page.locator('input[id^="load-end-"]').first().fill("180", t);
}

/**
 * Collapse runs of whitespace to single spaces.
 *
 * `rightPanelText` comes from `innerText`, which preserves the panel's line
 * breaks. A `DiagnosticReport` `events` entry is one JSON string, so an embedded
 * newline survives into the artifact and splits one observation across lines
 * under any line-oriented read (`grep`, a terminal dump of the report).
 * Collapsing keeps one marker on one line. Applied BEFORE the 120-char slice, so
 * the character budget buys panel text rather than the panel's indentation.
 */
function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * ebatt-305/330 idiom: fill the two empty DCSC fields, click the gated button.
 *
 * THE CLICK IS EXPECTED TO FAIL for rows 11 and 18 — that timeout IS the symptom
 * under investigation (EBATT-368 §2.2, measured identically in CI runs
 * 30374006543 and 30380736741). The error names the symptom but not the cause:
 * the gate (`src/components/tools/DcConfiguratorStack.tsx` — the shared
 * recommend gate since the 2026-08-14 flatten) is a
 * three-way disjunction — `!validation.valid || auth !== "authenticated" ||
 * recommendStatus === "loading"` — and "element is not enabled" says only that
 * one of the three holds. `readDcscGateState` reads the observable DOM and names
 * WHICH, so Sprint 4's corrective edit is selected by a measurement instead of a
 * guess (spec §5 Sprint 4 branch table, §7).
 *
 * THE ORIGINAL ERROR IS RETHROWN, NEVER SWALLOWED. The probe spec's step-4 catch
 * (`../ebatt-354-a2-cluster-probe.runtime.spec.ts:185-191`) records `drive error=…`;
 * this marker is emitted BEFORE the rethrow, so it ADDS evidence in front of that
 * one rather than replacing it. Rethrowing also preserves the existing control
 * flow exactly — the drive still aborts at the click, so step 4's catch and the
 * step-5 affordance wait run exactly as they did before this change.
 *
 * The read cannot destroy the evidence it is diagnosing: `readDcscGateState`
 * routes every DOM access through `safeRead` (`./dcsc-gate-state:92-100`) and
 * `classifyGate` is total, so the call does not throw.
 *
 * `failureNo` is a PARAMETER for the same reason it is one on `fillAfterWait`
 * below: two rows call this helper (11 and 18), and a hardcoded row number would
 * mislabel one of them in the one artifact Sprint 4 is scoped from.
 */
export async function driveDcsc(
  page: Page,
  failureNo: number,
  power: string,
  duration: string,
): Promise<void> {
  const t = { timeout: PROBE_ACTION_TIMEOUT_MS };
  await page.locator("#dc-load-power-1").fill(power, t);
  await page.locator("#dc-load-duration-1").fill(duration, t);
  try {
    await page.getByRole("button", { name: "Get recommendations" }).click(t);
  } catch (error) {
    const gate = await readDcscGateState(page);
    await mark(
      page,
      `row=${failureNo} gate verdict=${gate.verdict} present=${gate.buttonPresent} ` +
        `disabled=${gate.buttonDisabled} label="${gate.buttonLabel}" ` +
        `cta=${gate.signInCtaPresent} power="${gate.powerValue}" ` +
        `dur="${gate.durationValue}" powerInvalid=${gate.powerInvalid} ` +
        `powerError="${gate.powerErrorText ?? "none"}" ` +
        `panel="${collapse(gate.rightPanelText).slice(0, 120)}"`,
    );
    throw error;
  }
}

/**
 * Row 17's WAITING fill, verbatim from `ebatt-329-h2-parity.runtime.spec.ts:215-221`,
 * plus a per-field marker. Risk R11: "no fill happened" and "fills happened, chip
 * absent" are different causes, and without this marker they are indistinguishable
 * in the artifact.
 *
 * THE VERBATIM SOURCE MOVED, AND THAT IS THE POINT (EBATT-367 Sprint 2). This
 * helper previously mirrored `ebatt-329:196-205`, which guarded each fill behind
 * an immediate `isVisible()` predicate. That predicate does NOT auto-wait, and
 * the H₂ calculator is `dynamic(..., { ssr: false, loading: () => null })`
 * (`src/components/tools/HydrogenVentingCalculator.tsx:14-20`), so at ~270ms
 * nothing was mounted, all five fills were skipped, `hasUserInteracted` never
 * flipped (`src/hooks/useH2VentingCalculatorState.ts:181-182`), no compute POST
 * was issued, and the `{apiResult && ...}` block owning `h2-save-chip` never
 * rendered. Sprint 1 replaced that idiom in the owning test with a real
 * `waitFor({ state: "visible" })`; this helper is re-synced to it so the probe
 * keeps measuring the SAME system the matrix measures. That is the EBATT-362
 * mirroring contract being HONOURED, not broken — the mirror follows its source.
 *
 * The probe stays NON-FATAL (`mark` swallows: `./ebatt-354-probe-stubs:40-48`);
 * a failure here is reported in the marker, never thrown.
 *
 * `failureNo` is a PARAMETER, not the literal 17: the marker text is the artifact
 * Sprint 3 reads per row, so a second caller inheriting a hardcoded row number
 * would mislabel its evidence in the one place that is expensive.
 *
 * `visible` and a fill failure are reported SEPARATELY and deliberately. If the
 * field became visible but `fill()` then failed (detached, disabled, intercepted),
 * collapsing that into `visible=false` would state something untrue and rebuild
 * the exact Risk-R11 ambiguity this marker exists to remove. `waited=true` is what
 * lets a reader tell a post-EBATT-367 artifact from the pre-EBATT-367 reports.
 */
async function fillAfterWait(
  page: Page,
  failureNo: number,
  id: string,
  value: string,
): Promise<void> {
  const el = page.locator(`#${id}`).first();
  let visible = false;
  let detail = "";
  try {
    await el.waitFor({ state: "visible", timeout: PROBE_ACTION_TIMEOUT_MS });
    visible = true;
  } catch (error) {
    detail = ` waitError=${messageOf(error)}`;
  }
  if (visible) {
    try {
      await el.fill(value, { timeout: PROBE_ACTION_TIMEOUT_MS });
    } catch (error) {
      detail = ` fillError=${messageOf(error)}`;
    }
  }
  await mark(
    page,
    `row=${failureNo} fill id=${id} visible=${visible} waited=true${detail}`,
  );
}

export const PROBE_ROWS: readonly ProbeRow[] = [
  {
    failureNo: 11,
    title: "[A2-R11] probe — ebatt-305-dc-configurator [S6-3]",
    path: DCSC_PATH,
    withSession: false,
    stub: stubDcSystems305,
    drive: (page) => driveDcsc(page, 11, "5000", "300"),
    // Middot U+00B7 in the Pill label; ASCII-hyphen dataVintage (ebatt-305 D2).
    // MULTI-MATCH BY DESIGN: two cards render, so the owning test asserts
    // `toHaveCount(2)` (ebatt-305:179). Left UNFILTERED here so `domCount` records
    // the multiplicity; the probe applies `.first()` at the strict `waitFor` call
    // site — see the note there before adding `.first()` to this line.
    locate: (page) => page.getByText("INDICATIVE · 2019-2020"),
  },
  {
    failureNo: 15,
    // Anonymous BY DESIGN and load-bearing — the owning test is titled
    // "[§8.A #1] anonymous:". Do not attach a session here.
    title: "[A2-R15] probe — ebatt-328-save-chip [§8.A #1]",
    path: IEEE485_PATH,
    withSession: false,
    drive: computeSizing,
    locate: (page) => page.getByTestId("ieee485-save-chip"),
  },
  {
    failureNo: 16,
    title: "[A2-R16] probe — ebatt-328-save-chip [§8.A #2]",
    path: IEEE485_PATH,
    withSession: false,
    stub: async (page) => {
      await stubAuthCheck(page);
      await stubProjectsMinimal(page);
      await stubDocRegisterSaveMinimal(page);
    },
    drive: computeSizing,
    locate: (page) => page.getByTestId("ieee485-save-chip"),
  },
  {
    failureNo: 17,
    title: "[A2-R17] probe — ebatt-329-h2-parity [§8.A #3]",
    path: "/tools/hydrogen-venting-calculator",
    withSession: true,
    drive: async (page) => {
      await fillAfterWait(page, 17, "h2-num-cells", "24");
      await fillAfterWait(page, 17, "h2-capacity", "200");
      await fillAfterWait(page, 17, "h2-length", "6");
      await fillAfterWait(page, 17, "h2-width", "4");
      await fillAfterWait(page, 17, "h2-height", "3");
    },
    locate: (page) => page.getByTestId("h2-save-chip"),
  },
  {
    failureNo: 18,
    title: "[A2-R18] probe — ebatt-330-dcsc-persistence [§8.A #2]",
    path: DCSC_PATH,
    withSession: false,
    stub: async (page) => {
      await stubProjectsMinimal(page);
      await stubDocRegisterSaveMinimal(page);
      await stubDcSystems330(page);
    },
    drive: (page) => driveDcsc(page, 18, "100", "60"),
    locate: (page) => page.getByTestId("dcsc-save-chip"),
  },
  {
    failureNo: 19,
    // `/tools?tab=battery` is the PRE-EBATT-362 CALC_PATH of the owning test
    // (ebatt-331:47, since repointed to `/tools/ieee-485-battery-sizing`) and is
    // reproduced verbatim HERE ON PURPOSE: the probe must measure the same system
    // the matrix measured, so it deliberately retains the dead route. Do not
    // "correct" it. Static reading says `src/app/tools/page.tsx` never reads
    // searchParams (spec §2.3 H3) — measuring that is the point.
    title: "[A2-R19] probe — ebatt-331-battery-to-studio [S2-1]",
    path: "/tools?tab=battery",
    withSession: false,
    stub: stubBatteries,
    // No drive: the affordance IS the journey's first step.
    locate: (page) => page.getByRole("button", { name: "Select Battery Model" }),
  },
  {
    failureNo: 21,
    // NO `+ Add Load` click — ebatt-335:129-136 fills the default row directly.
    title: "[A2-R21] probe — ebatt-335-add-charger [RA-1]",
    path: IEEE485_PATH,
    withSession: true,
    drive: async (page) => {
      await fillLoadFields(page);
      await page
        .getByRole("button", { name: "Calculate Battery Capacity" })
        .click({ timeout: PROBE_ACTION_TIMEOUT_MS });
    },
    locate: (page) => page.getByRole("button", { name: "Add Charger" }),
  },
  {
    failureNo: 26,
    title: "[A2-R26] probe — ieee485-323-h2-bridge [§8.A #3]",
    path: IEEE485_PATH,
    withSession: true,
    drive: computeSizing,
    locate: (page) =>
      page.getByRole("button", { name: "Derive H₂ ventilation from this sizing" }),
  },
];

export { mark, messageOf };
