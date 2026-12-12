/**
 * EBATT-870 — the owner-managed Letter of Intent switch (SPEC §2, plan D8, OD-B4).
 *
 * The switch stays off unless the variable is exactly the string "true". It is read at request
 * time and has no committed default. The owner sets it as a Worker secret (`wrangler secret
 * put`), because `wrangler deploy` can remove plain variables that are not in the config; no
 * agent sets it (SPEC amendment 5).
 */

/** The owner-managed Worker secret; absent means off (SPEC §2, amendment 5, plan D8, OD-B4). */
export const LETTER_OF_INTENT_ENABLED_ENV = "LETTER_OF_INTENT_ENABLED";

/**
 * Read at request time. True only for the exact string "true". Server-side only:
 * never a NEXT_PUBLIC_* variable, and no committed default is written to wrangler.jsonc.
 */
export function isLetterOfIntentEnabled(): boolean {
  return process.env[LETTER_OF_INTENT_ENABLED_ENV] === "true";
}
