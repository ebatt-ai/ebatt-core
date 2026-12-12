/**
 * EBATT-368 Sprint 3 — unit proof for the probe's gate-verdict marker contract.
 *
 * Sprint 3 is a MEASUREMENT gate: its whole deliverable is that rows 11 and 18
 * emit a NAMED cause into the `runtime-diagnostics` artifact instead of an
 * anonymous 120 s click timeout. Spec §5 Sprint 3 lists three test cases, and two
 * of them cannot be observed in CI before Sprint 4 lands — case 3 needs a
 * *succeeding* click on rows 11/18 (the very thing that is broken), and case 2's
 * "the original error still propagates" is invisible in the artifact because a
 * swallowed error looks exactly like a drive that passed. All three are therefore
 * converted here into deterministic assertions against a fake `Page`.
 *
 * The plan's six cases are all present (spec §5 Sprint 3 cases 1-3 plus two
 * anti-constant checks and a `failureNo` check). Two further cases are ADDITIVE
 * and labelled as such where they appear: `collapse` (new code in this sprint)
 * and the aria-invalid case. Cases are referred to by name, not index — an index
 * goes stale the moment one is inserted.
 *
 * WHAT THIS FILE DOES AND DOES NOT PROVE. The fake mocks the external dependency
 * (Playwright's `Page`), never the unit under test (`driveDcsc`). But it reaches
 * the real `driveDcsc` through an `as unknown as Page` cast — implementing all of
 * `Page` structurally is not feasible — so a fake that is MISSING a method is not
 * a compile error here. It would instead be swallowed by `safeRead`
 * (`e2e/fixtures/dcsc-gate-state.ts:92-100`) and degrade to that read's fallback.
 * The first case is written to close that gap: it asserts the WHOLE marker string
 * against values that all differ from their fallbacks (`label`, `power`, `dur`,
 * `panel`), so a silently-swallowed read fails the assertion rather than passing
 * vacuously. `powerInvalid`/`powerError` are the two fields it CANNOT cover that
 * way — the failing rows 11/18 carry neither, so their observed values ARE the
 * fallbacks — which is what the aria-invalid case exists to cover.
 */
import { describe, expect, it } from "vitest";
import type { Page } from "@playwright/test";

import { MARKER } from "../../../e2e/fixtures/ebatt-354-probe-stubs";
import { driveDcsc } from "../../../e2e/fixtures/ebatt-354-probe-rows";

/** Enabled-state button label — CosmicDcSystemConfigurator.tsx:319. */
const RECOMMEND_LABEL = "Get recommendations";

/** The observable DOM the fake `Page` serves. One flat record per test case. */
interface FakeDom {
  /** `null` ⇒ no recommend button resolves in either label state. */
  buttonName: string | null;
  buttonDisabled: boolean;
  /** `null` ⇒ the click resolves; otherwise it rejects with this error. */
  clickError: Error | null;
  panelText: string;
  ctaPresent: boolean;
  powerValue: string;
  durationValue: string;
  powerAriaInvalid: string | null;
  powerErrorText: string | null;
}

/** The measured shape of the FAILING rows 11/18 (spec §2.2): present, disabled. */
function failingDom(overrides: Partial<FakeDom> = {}): FakeDom {
  return {
    buttonName: RECOMMEND_LABEL,
    buttonDisabled: true,
    clickError: new Error("locator.click: Timeout 30000ms exceeded."),
    panelText: "Recommendation\n\n  Complete the load profile and environment.",
    ctaPresent: false,
    powerValue: "5000",
    durationValue: "300",
    powerAriaInvalid: null,
    powerErrorText: null,
    ...overrides,
  };
}

/**
 * A fake `Page` implementing exactly the surface `driveDcsc` + `readDcscGateState`
 * + `mark` touch, and nothing more.
 *
 * `evaluate` records its SECOND argument, which is faithful: that string is
 * precisely what `mark()` serialises into the page
 * (`e2e/fixtures/ebatt-354-probe-stubs.ts:40-48`).
 */
function fakePage(dom: FakeDom): { page: Page; marks: string[]; fills: string[] } {
  const marks: string[] = [];
  const fills: string[] = [];

  const locator = (selector: string) => {
    const self = {
      first: () => self,
      fill: async (value: string): Promise<void> => {
        fills.push(`${selector}=${value}`);
      },
      innerText: async (): Promise<string> => (selector === "aside" ? dom.panelText : ""),
      inputValue: async (): Promise<string> => {
        if (selector === "#dc-load-power-1") return dom.powerValue;
        if (selector === "#dc-load-duration-1") return dom.durationValue;
        return "";
      },
      getAttribute: async (name: string): Promise<string | null> =>
        selector === "#dc-load-power-1" && name === "aria-invalid" ? dom.powerAriaInvalid : null,
      count: async (): Promise<number> =>
        selector === "#dc-load-power-1-error" && dom.powerErrorText === null ? 0 : 1,
      textContent: async (): Promise<string | null> => dom.powerErrorText,
    };
    return self;
  };

  const getByRole = (role: string, opts: { name: string }) => ({
    count: async (): Promise<number> => {
      if (role === "link") return dom.ctaPresent ? 1 : 0;
      return dom.buttonName === opts.name ? 1 : 0;
    },
    isDisabled: async (): Promise<boolean> => dom.buttonDisabled,
    innerText: async (): Promise<string> => dom.buttonName ?? "",
    click: async (): Promise<void> => {
      if (dom.clickError) throw dom.clickError;
    },
  });

  const evaluate = async (_fn: unknown, arg: string): Promise<void> => {
    marks.push(arg);
  };

  return { page: { locator, getByRole, evaluate } as unknown as Page, marks, fills };
}

/** The markers spec §8.A.2 greps for, isolated from the probe's other markers. */
function gateMarks(marks: string[]): string[] {
  return marks.filter((m) => m.includes("gate verdict="));
}

describe("driveDcsc gate marker", () => {
  // Spec §5 Sprint 3 test case 1.
  it("emits exactly one gate marker, reporting every observed field, when the click fails", async () => {
    const { page, marks } = fakePage(failingDom());

    await expect(driveDcsc(page, 11, "5000", "300")).rejects.toThrow();

    // Whole-string, not substring: every value below differs from the fallback
    // `readDcscGateState` would supply if the fake were missing that method, so
    // this assertion also proves the reads actually ran (see the header).
    expect(gateMarks(marks)).toEqual([
      `${MARKER} row=11 gate verdict=indeterminate present=true disabled=true ` +
        `label="Get recommendations" cta=false power="5000" dur="300" ` +
        `powerInvalid=false powerError="none" ` +
        `panel="Recommendation Complete the load profile and environment."`,
    ]);
  });

  // Spec §5 Sprint 3 test case 2 — the marker ADDS evidence in front of the probe
  // spec's step-4 `drive error=` catch rather than replacing it. `toBe`, not
  // `toThrow`: a replacement error carrying a similar message would still pass
  // `toThrow` and would destroy the evidence that catch records.
  it("rethrows the original click error by identity", async () => {
    const clickError = new Error("locator.click: Timeout 30000ms exceeded.");
    const { page } = fakePage(failingDom({ clickError }));

    await expect(driveDcsc(page, 11, "5000", "300")).rejects.toBe(clickError);
  });

  // Spec §5 Sprint 3 test case 3 — no false evidence on a green row.
  it("emits no gate marker when the click succeeds", async () => {
    const { page, marks, fills } = fakePage(
      failingDom({ clickError: null, buttonDisabled: false }),
    );

    await expect(driveDcsc(page, 11, "5000", "300")).resolves.toBeUndefined();

    expect(gateMarks(marks)).toEqual([]);
    // The drive still did its work — a vacuous pass (e.g. an early return) would
    // also produce zero markers, so pin the fills that must have happened.
    expect(fills).toEqual(["#dc-load-power-1=5000", "#dc-load-duration-1=300"]);
  });

  // Anti-constant (a): the marker must report classifyGate's output, not a literal.
  it("reports auth-unauthenticated when the sign-in CTA is present", async () => {
    const { page, marks } = fakePage(failingDom({ ctaPresent: true }));

    await expect(driveDcsc(page, 11, "5000", "300")).rejects.toThrow();

    expect(gateMarks(marks)[0]).toContain("gate verdict=auth-unauthenticated");
    expect(gateMarks(marks)[0]).toContain("cta=true");
  });

  // Anti-constant (b): a different DOM must produce a different verdict.
  it("reports validation-invalid when the power fill never reached React state", async () => {
    const { page, marks } = fakePage(failingDom({ powerValue: "", durationValue: "60" }));

    await expect(driveDcsc(page, 11, "", "60")).rejects.toThrow();

    const marker = gateMarks(marks)[0];
    expect(marker).toContain("gate verdict=validation-invalid");
    // `power=""` is also `powerValue`'s read-failure fallback (dcsc-gate-state.ts:175-184),
    // so assert the sibling read returned its real value too: that proves the empty
    // power was OBSERVED empty rather than swallowed by safeRead.
    expect(marker).toContain('power="" dur="60"');
  });

  // Anti-vacuity (c): the ONLY case that drives `powerInvalid=`/`powerError=` off
  // their `safeRead` fallbacks (`false` / `null`->"none", dcsc-gate-state.ts:205-217).
  // Without it the fake's `getAttribute`/`textContent` could be deleted outright and
  // every other case would still pass. It also reaches `classifyGate` rule 4 with the
  // values POPULATED — a different path from the rule-5 case above, which gets
  // `validation-invalid` from an empty `powerValue` instead. Sprint 4's branch table
  // splits `validation-invalid` on exactly these two fields.
  it("reports validation-invalid from aria-invalid, naming the rule that fired", async () => {
    const { page, marks } = fakePage(
      failingDom({
        powerAriaInvalid: "true",
        powerErrorText: "Power must be greater than 0",
      }),
    );

    await expect(driveDcsc(page, 11, "5000", "300")).rejects.toThrow();

    const marker = gateMarks(marks)[0];
    expect(marker).toContain("gate verdict=validation-invalid");
    expect(marker).toContain(
      'powerInvalid=true powerError="Power must be greater than 0"',
    );
    // Rule 4, not rule 5: both values are present, so an empty-value verdict
    // would be the wrong cause even though the verdict string is identical.
    expect(marker).toContain('power="5000" dur="300"');
  });

  // The one artifact Sprint 4 is scoped from must not mislabel either row.
  it("labels the marker with the caller's failureNo, not a hardcoded 11", async () => {
    const { page, marks } = fakePage(failingDom({ powerValue: "100", durationValue: "60" }));

    await expect(driveDcsc(page, 18, "100", "60")).rejects.toThrow();

    expect(gateMarks(marks)[0]).toContain("row=18 gate verdict=");
    expect(gateMarks(marks)[0]).not.toContain("row=11");
  });

  // ADDITIVE (beyond the plan's six) — covers `collapse`, new code in this sprint.
  it("collapses the panel's newlines before slicing it to 120 characters", async () => {
    const panelText = `Recommendation\n\n${"word ".repeat(40)}`;
    const { page, marks } = fakePage(failingDom({ panelText }));

    await expect(driveDcsc(page, 11, "5000", "300")).rejects.toThrow();

    const panel = /panel="([^"]*)"/.exec(gateMarks(marks)[0])?.[1];
    expect(panel).toBeDefined();
    expect(panel).toHaveLength(120);
    // Collapsed BEFORE the slice, so the 120 characters buy panel text rather
    // than the panel's own indentation and blank lines.
    expect(panel).not.toContain("\n");
    expect(panel).toBe(`Recommendation ${"word ".repeat(40)}`.slice(0, 120));
  });
});
