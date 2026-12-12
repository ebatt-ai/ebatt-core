/**
 * EBATT-368 Sprint 2 — the DCSC "Get recommendations" gate discriminator.
 *
 * Registry rows 11 (`ebatt-305-dc-configurator.runtime.spec.ts [S6-3]`) and 18
 * (`ebatt-330-dcsc-persistence.runtime.spec.ts [§8.A #2]`) both burn their full
 * 120 s budget clicking a button that is rendered `disabled`. The gate is a
 * three-way disjunction (`DcConfiguratorStack.tsx` — the shared recommend
 * gate since the 2026-08-14 flatten, used by both the DCSC page and the Add
 * Charger drawer):
 *
 *     !s.validation.valid || s.auth !== "authenticated" || s.recommendStatus === "loading"
 *
 * The click-timeout message names the symptom but not which disjunct is closed.
 * This module reads the observable DOM and names it, so Sprint 4's corrective
 * edit is selected by a measurement rather than by a guess (spec §5, §7).
 *
 * Three properties this file is built around, each true of the code as written:
 *
 * 1. `classifyGate` is pure — it takes a plain object, touches no DOM, and is
 *    therefore unit-provable without a browser (`src/__tests__/e2e/dcsc-gate-state.test.ts`).
 * 2. The only `@playwright/test` import is `import type`, which erases at
 *    runtime. A VALUE import of `@playwright/test` breaks vitest collection
 *    ("Playwright Test did not expect test() to be called here" — documented at
 *    `runtime-diagnostics.ts:12-18`); the safe precedent this follows is
 *    `auth-redirect.ts:19`.
 * 3. `readDcscGateState` performs no DOM work outside `safeRead()`, and
 *    `classifyGate` is total, so the function does not throw. Sprint 3 calls it
 *    from inside a `catch` that must rethrow the ORIGINAL click error; a read
 *    that threw here would destroy the very evidence this module exists to
 *    capture (spec §5 Sprint 3 test case 2).
 *
 * `"auth-loading"` is retained in `DcscGateVerdict` but is UNREACHABLE from the
 * fields declared below. CosmicDcSystemConfigurator's right-panel chain has no
 * `auth === "loading"` branch: that state falls into the same `else` as
 * authenticated-and-idle and renders byte-identical text, so no
 * observable in `DcscGateState` distinguishes them. Spec §5 Sprint 2 test case 3
 * requires `"indeterminate"` for that observable set, and §7 makes
 * over-claiming the expensive failure — so `indeterminate` (a Sprint 4 STOP)
 * subsumes it. The union member is kept because Sprint 4's branch table and spec
 * §8.A.2's "one of the five values" both reference it; its Sprint 4 branch is
 * dormant, not broken.
 */
import type { Page } from "@playwright/test"; // type-only ⇒ erased; safe under vitest (node)

/** Which disjunct of the DcConfiguratorStack recommend gate is holding it. */
export type DcscGateVerdict =
  | "auth-unauthenticated" // right panel shows the sign-in CTA
  | "auth-loading" // unreachable by construction — see the header note
  | "validation-invalid" // a load field carries aria-invalid / an error message
  | "enabled" // the button is not disabled — gate open
  | "indeterminate"; // none of the above matched; report, never guess

export interface DcscGateState {
  buttonPresent: boolean;
  buttonDisabled: boolean;
  buttonLabel: string;
  /** Verbatim right-panel text (CosmicDcSystemConfigurator's priority chain). */
  rightPanelText: string;
  signInCtaPresent: boolean;
  /** DOM `value` of #dc-load-power-1 / #dc-load-duration-1 after the fills. */
  powerValue: string;
  durationValue: string;
  /** NumberInput renders `#<id>-error` and sets aria-invalid when error is set. */
  powerInvalid: boolean;
  powerErrorText: string | null;
  verdict: DcscGateVerdict;
}

/** Enabled-state button label — DcConfiguratorStack.tsx (shared by the DCSC
 *  page and the Add Charger drawer since the 2026-08-14 flatten). */
const RECOMMEND_BUTTON_LABEL = "Get recommendations";
/** Loading-state label — DcConfiguratorStack.tsx (U+2026 ellipsis, not three dots). */
const RECOMMEND_BUTTON_LOADING_LABEL = "Getting recommendations…";
/** Anonymous right-panel CTA link text — CosmicDcSystemConfigurator.tsx. */
export const SIGN_IN_CTA_TEXT = "Sign in to run the sizing calculation";
/** DcLoadProfileTable.tsx:94 renders `dc-load-power-${row.id}`; configurator-form.ts:52 seeds row id 1. */
const POWER_INPUT_ID = "dc-load-power-1";
/** DcLoadProfileTable.tsx:106 renders `dc-load-duration-${row.id}`. */
const DURATION_INPUT_ID = "dc-load-duration-1";
/** The right panel has no id/testid; CosmicDcSystemConfigurator renders the
 *  page's ONLY <aside> — the flatten keeps that invariant (its render comment
 *  pins it). */
const RIGHT_PANEL_SELECTOR = "aside";
/** Bounded so a failure-path read cannot extend the timeout it is diagnosing. */
const READ_TIMEOUT_MS = 2_000;

/**
 * Runs `read`, returning `fallback` if it rejects.
 *
 * The swallow IS the contract, not an oversight: this is a deliberate exception
 * to the no-bare-catch quality gate. Sprint 3 calls `readDcscGateState` inside a
 * `catch` that must rethrow the original click error (spec §5 Sprint 3 test
 * case 2) — if a diagnostic DOM read threw, it would replace that error and
 * destroy the evidence. Exported so the never-throw property is unit-provable
 * without a browser.
 */
export async function safeRead<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch {
    // Intentional: see the doc comment above. A failed diagnostic read must
    // degrade to a fallback, never mask Sprint 3's original click error.
    return fallback;
  }
}

/**
 * Names the gate disjunct from an observed DOM snapshot. Pure — no browser.
 *
 * Precedence is fixed and ordered:
 *   1. button absent      -> indeterminate  (nothing to classify)
 *   2. button enabled     -> enabled        (gate open; no disjunct is holding it)
 *   3. sign-in CTA shown  -> auth-unauthenticated
 *   4. aria-invalid set   -> validation-invalid
 *   5. a value is ""      -> validation-invalid (the fill never reached React state)
 *   6. otherwise          -> indeterminate  (never guess — spec §7)
 *
 * Rule 2 precedes rule 3 deliberately: an enabled button means no disjunct is
 * closed, so naming a cause would be false. Rule 6 is the anti-confabulation
 * requirement — the idle-panel / no-CTA / no-error / values-present case lands
 * here rather than claiming `"auth-loading"`.
 */
export function classifyGate(s: Omit<DcscGateState, "verdict">): DcscGateVerdict {
  if (!s.buttonPresent) return "indeterminate";
  if (!s.buttonDisabled) return "enabled";
  if (s.signInCtaPresent) return "auth-unauthenticated";
  if (s.powerInvalid) return "validation-invalid";
  if (s.powerValue === "" || s.durationValue === "") return "validation-invalid";
  return "indeterminate";
}

type ButtonFields = Pick<DcscGateState, "buttonPresent" | "buttonDisabled" | "buttonLabel">;

/**
 * Resolves the recommend button in either of its two label states.
 *
 * TWO locators, not one, is what covers the loading state:
 * `"Getting recommendations…"` does not contain `"Get recommendations"` as a
 * substring, so the enabled-label locator can never resolve the loading-label
 * button. The fallback below is the load-bearing part.
 *
 * `exact: true` is house style (EBATT-358 precedent) and is retained for
 * consistency — but here it is DEFENSIVE, not required. Playwright's default
 * name match is `accessibleName.includes(query)`, and no other button on this
 * page has a name containing `"Get recommendations"`: the table buttons are
 * `"Remove load N"` / `"Add load step"` (`DcLoadProfileTable.tsx:122,136`),
 * and the 2026-08-14 flatten removed the section rail entirely (the old
 * short rail label `"Recommendation"` — a substring of the CTA that gave
 * EBATT-358 its 2-match strict-mode failure — no longer renders). So
 * `exact: false` would resolve the same single button.
 *
 * An absent button falls back to `buttonDisabled: false`; `classifyGate` rule 1
 * runs first, so that yields `"indeterminate"` and never `"enabled"`.
 */
async function readButtonFields(page: Page): Promise<ButtonFields> {
  return safeRead<ButtonFields>(
    async () => {
      const enabled = page.getByRole("button", { name: RECOMMEND_BUTTON_LABEL, exact: true });
      const button =
        (await enabled.count()) > 0
          ? enabled
          : page.getByRole("button", { name: RECOMMEND_BUTTON_LOADING_LABEL, exact: true });
      if ((await button.count()) === 0) {
        return { buttonPresent: false, buttonDisabled: false, buttonLabel: "" };
      }
      return {
        buttonPresent: true,
        buttonDisabled: await button.isDisabled({ timeout: READ_TIMEOUT_MS }),
        buttonLabel: (await button.innerText({ timeout: READ_TIMEOUT_MS })).trim(),
      };
    },
    { buttonPresent: false, buttonDisabled: false, buttonLabel: "" },
  );
}

/**
 * Reads the observable gate state and classifies it.
 *
 * Caution for Sprint 3/4 readers: `powerValue`/`durationValue` fall back to `""`
 * on a read failure, and `classifyGate` rule 5 reads `""` as
 * `"validation-invalid"`. That bias is deliberate and conservative — a read
 * failure on the very input the test just filled is itself evidence the field is
 * not where it should be — but a `""` here is NOT proof the field was observed
 * empty. Do not treat it as one.
 */
export async function readDcscGateState(page: Page): Promise<DcscGateState> {
  const fields: Omit<DcscGateState, "verdict"> = {
    ...(await readButtonFields(page)),
    rightPanelText: await safeRead(
      () => page.locator(RIGHT_PANEL_SELECTOR).first().innerText({ timeout: READ_TIMEOUT_MS }),
      "",
    ),
    signInCtaPresent: await safeRead(
      async () =>
        (await page.getByRole("link", { name: SIGN_IN_CTA_TEXT, exact: true }).count()) > 0,
      false,
    ),
    powerValue: await safeRead(
      () => page.locator(`#${POWER_INPUT_ID}`).inputValue({ timeout: READ_TIMEOUT_MS }),
      "",
    ),
    durationValue: await safeRead(
      () => page.locator(`#${DURATION_INPUT_ID}`).inputValue({ timeout: READ_TIMEOUT_MS }),
      "",
    ),
    powerInvalid: await safeRead(
      async () =>
        (await page
          .locator(`#${POWER_INPUT_ID}`)
          .getAttribute("aria-invalid", { timeout: READ_TIMEOUT_MS })) === "true",
      false,
    ),
    powerErrorText: await safeRead<string | null>(async () => {
      const error = page.locator(`#${POWER_INPUT_ID}-error`);
      return (await error.count()) > 0
        ? await error.textContent({ timeout: READ_TIMEOUT_MS })
        : null;
    }, null),
  };

  return { ...fields, verdict: classifyGate(fields) };
}
