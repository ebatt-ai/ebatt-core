/**
 * EBATT-371 Sprint 2 — shared "was the IEEE 485 compute accepted?" assertion.
 *
 * Registry rows 15/16/26 and the off-registry `ebatt-363 [§8.A #4]` stray each
 * burn a full 60 s locator timeout and then report only `element(s) not found`
 * on a DOWNSTREAM affordance. The real cause is upstream and is already on
 * screen: the POST was refused 400, the hook early-returns without ever calling
 * `setIeee485Result` (`useIEEE485CalculatorState.ts:641-650`), and everything
 * inside `{ieee485Result && (` (`CosmicIEEE485SizingCalculator.tsx:741`) stays
 * unmounted. SPEC §2.5 names the harness defect precisely: *none of the four
 * tests awaits the compute response.* This helper is that await.
 *
 * WHY A STATUS READ AND NOT A BANNER READ. SPEC §5.2 proposed asserting
 * `getByText("Input validation failed")` is hidden immediately after the click.
 * That cannot fail on the defect it was written for: `.click()` resolves before
 * the fetch returns, `toBeHidden()` polls until the condition is TRUE and
 * returns at the first pass, and "hidden" is satisfied by an element that does
 * not exist — so it passes at t≈0 whatever the server later answers. Awaiting
 * the response is deterministic AND strictly more informative: the 400 body
 * carries both the message and the offending issue path (`loads.1.power`),
 * whereas the banner carries only the message. Recorded as a deviation in the
 * EBATT-371 attempt-02 plan §3.1.
 *
 * A `waitForResponse` TIMEOUT here is a DIFFERENT finding from a refused POST:
 * it means no request was issued at all — a client-side gate blocked it (Sprint
 * 3 adds exactly such a gate for zero-power rows). Do not read that message as
 * a server refusal.
 *
 * The only `@playwright/test` import is `import type`, which erases at compile
 * time. A VALUE import would break vitest collection for anything that
 * transitively imports this file, so the driver throws a plain `Error` instead
 * of using `expect` — the `auth-redirect.ts` / `dcsc-auth-probe.ts` house
 * pattern, which also splits a pure classifier from the thin Playwright driver
 * so the verdict logic is unit-testable without a browser
 * (`src/__tests__/e2e/ieee485-add-load-fill-guard.test.ts`).
 */
import type { Page } from "@playwright/test"; // type-only ⇒ erased; safe to import under vitest (node)

export const IEEE485_CALC_PATH = "/api/v1/calculate/ieee485";

/** The submit control — `CosmicIEEE485SizingCalculator.tsx:1436`. */
const CALCULATE_BUTTON = "Calculate Battery Capacity";

/** Bounded, and only elapses on failure: a served compute resolves in ms. */
const COMPUTE_TIMEOUT_MS = 30_000;

/** Enough of a 400 body to carry `error.details.issues[].path`. */
const BODY_SLICE = 400;

export interface ComputeVerdict {
  accepted: boolean;
  reason: string;
}

/**
 * Pure classifier — no Playwright/runtime value imports, so vitest can
 * unit-test it directly against a real recorded body.
 *
 * Only 200 is acceptance: `apiSuccess` is the sole shape the hook turns into
 * `ieee485Result`. Every other status (400 validation_error, 401, 429 quota,
 * 5xx) leaves the result block unmounted, so they get one message that names
 * the consequence as well as the status.
 */
export function classifyComputeResponse(
  status: number,
  bodyText: string,
): ComputeVerdict {
  if (status === 200) {
    return { accepted: true, reason: `POST ${IEEE485_CALC_PATH} → 200` };
  }
  return {
    accepted: false,
    reason:
      `EBATT-371 §2.3: POST ${IEEE485_CALC_PATH} was REFUSED with ${status}, ` +
      "so the hook never called setIeee485Result and NOTHING inside the result " +
      "block can render (SaveChip, the H₂ bridge button, Download PDF, Request " +
      `quote). Server body: ${bodyText.slice(0, BODY_SLICE)}`,
  };
}

/**
 * Click "Calculate Battery Capacity", AWAIT the compute POST, and throw a named
 * error unless the server accepted it.
 *
 * The listener is registered before the click (`Promise.all` evaluates
 * `waitForResponse` first), so the response cannot be missed — the
 * `ebatt-306-dc-send.runtime.spec.ts:128-132` predicate idiom.
 */
export async function clickCalculateAndAssertAccepted(
  page: Page,
): Promise<void> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        new URL(resp.url()).pathname === IEEE485_CALC_PATH,
      { timeout: COMPUTE_TIMEOUT_MS },
    ),
    page.getByRole("button", { name: CALCULATE_BUTTON }).click(),
  ]);

  const status = response.status();
  // Read the body ONLY on refusal: a 200 result body is large and irrelevant.
  const bodyText =
    status === 200
      ? ""
      : await response.text().catch(() => "<body unreadable>");

  const verdict = classifyComputeResponse(status, bodyText);
  if (!verdict.accepted) {
    throw new Error(verdict.reason);
  }
}
