/**
 * Presentation-only class strings shared by the respondent interview steps (EBATT-831).
 *
 * No React, no DOM, no imports: pure string constants. Tokens come from the site kit
 * (`tailwind.config.ts`) and the class helpers come from `src/components/ui/control-classes.ts`
 * (EBATT-827). Nothing here is a user-facing string.
 *
 * `ink-3` is never used for text: it is 3.97:1 on `surface-raised`, below WCAG AA. Muted body text
 * uses `ink-2` (6.95:1), and failure text stays on an inner `surface` panel where `fault` is 4.93:1.
 */

/** The raised panel every step screen sits in. */
export const CARD_CLASS =
  "rounded-sm border border-rim-hair bg-surface-raised p-5 sm:p-8";

/** An inner panel for a form, a log or an alert: darker than the card so `text-fault` stays AA. */
export const INSET_CLASS =
  "rounded-sm border border-rim-hair bg-surface p-4 sm:p-5";

/** Focus ring on a whole choice row, so the 20 px box is not the only focus target. */
export const CHOICE_ROW_CLASS = "rounded-sm px-2 focus-within:ring-2 focus-within:ring-rim";

/** Muted body text; `ink-2` is 6.95:1 on `surface-raised`. Never `ink-3` (3.97:1). */
export const MUTED_CLASS = "text-ink-2";

/** A failure/refusal line: `fault` on `surface` is 4.93:1; never on `surface-raised` (4.38:1). */
export const ALERT_CLASS = "mt-3 rounded-sm bg-surface px-3 py-2 text-sm text-fault";
