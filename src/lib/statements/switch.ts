/**
 * The owner-managed vendor-statements switch (PRD §3 R8). Off unless the variable is exactly
 * "true". Read at request time; no committed default is written to wrangler.jsonc.
 * The letter-switch pattern (`src/lib/quotes/letter-switch.ts:11-18`).
 */
export const VENDOR_STATEMENTS_ENABLED_ENV = "VENDOR_STATEMENTS_ENABLED";

export function isVendorStatementsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env[VENDOR_STATEMENTS_ENABLED_ENV] === "true";
}
