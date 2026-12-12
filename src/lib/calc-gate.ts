/**
 * Calculator use counter for registration gate.
 *
 * Tracks anonymous calculation attempts in localStorage.
 * After MAX_FREE_USES, returns true to signal redirect to signup.
 */

const STORAGE_KEY = "ebatt_calc_uses";
const MAX_FREE_USES = 3;

/** Increment counter and return true if the user has exceeded free uses. */
export function shouldGateCalculation(): boolean {
  if (typeof window === "undefined") return false;

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const count = raw ? parseInt(raw, 10) : 0;

    if (count >= MAX_FREE_USES) return true;

    localStorage.setItem(STORAGE_KEY, String(count + 1));
    return false;
  } catch {
    // localStorage unavailable (private browsing etc.) — allow through
    return false;
  }
}
