import type { Locator } from "@playwright/test";

/**
 * Waits for every animation and transition running on the element to finish, so the caller reads
 * computed styles from the settled state. EBATT-BUGFIX-2669 gives every kit button a distinct
 * `disabled:bg-surface-deep` fill and `BUTTON_BASE` keeps `transition-colors`, so enabling a button
 * animates its background and label from the disabled values to its variant over ~150 ms. The
 * console probes fill a field, assert `toBeEnabled()`, then measure; without this wait the read
 * lands mid-transition. Only the timing is coordinated here: every colour assertion is unchanged.
 */
export async function waitForSettledStyles(locator: Locator): Promise<void> {
  await locator.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
  });
}
