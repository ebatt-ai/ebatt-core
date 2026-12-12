/**
 * ADR-020 ruling (m) — the LONG-END clamp disclosure.
 *
 * The sibling of `kt-floor-lead-acid.ts` at the other end of the same table.
 * The short end CHANGES a value and discloses it; this end changes NOTHING and
 * discloses that fact. `interpolateFromTable` (`utils-math.ts:40-41`) returns
 * the terminal table value for any duration at or past the last key, and `Kt`
 * is a divisor, so the held value OVERSTATES required capacity (ADR-018
 * (k.7.1)). Extrapolating past the last measured key is FORBIDDEN by ADR-020
 * ruling (m) item 2, here and in any successor item.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import { CAPACITY_RATING_FACTORS } from "./kt-factors";
import type { FlooredKt } from "./kt-floor-lead-acid";
import type { IEEE485BatteryType } from "../../shared/types";

/**
 * A fully resolved `Kt`: the floored value and both disclosure flags. Extends
 * `FlooredKt` rather than replacing it so the short-end contract is unchanged.
 */
export interface ResolvedKt extends FlooredKt {
  longEndClamped: boolean;
}

/**
 * The largest duration key in a chemistry's shipped table, in minutes.
 *
 * THROWS on a missing table rather than returning a number, matching
 * `getTableKtFactor`'s discipline (`engine-ieee485.ts:58-73`, EBATT-432 #715):
 * inventing a boundary for an uncatalogued chemistry would be a behaviour
 * change dressed as a guard.
 *
 * Own-property check, NOT `!CAPACITY_RATING_FACTORS[batteryType]`: bracket
 * lookup on an inherited key ("__proto__", "constructor") returns a truthy
 * value that passes a falsy guard and then yields `Math.max()` === -Infinity,
 * which would report EVERY duration as clamped.
 */
export function lastTabulatedKeyMinutes(
  batteryType: IEEE485BatteryType,
): number {
  if (
    !Object.prototype.hasOwnProperty.call(CAPACITY_RATING_FACTORS, batteryType)
  ) {
    throw new Error(
      `IEEE 485: no capacity rating factor table for chemistry "${batteryType}"`,
    );
  }
  const table = CAPACITY_RATING_FACTORS[batteryType];
  return Math.max(...Object.keys(table).map(Number));
}

/**
 * True when `durationMinutes` sits STRICTLY past the table's last measured key.
 *
 * Strictly `>`, not `>=` — SPEC §5.0 D1. At exactly the last key the
 * interpolator returns that key's own measured value, so nothing was
 * substituted and there is nothing to disclose. This mirrors the short end's
 * deliberate strict `<` (`kt-floor-lead-acid.ts:76-88`), chosen for the same
 * reason.
 */
export function isLongEndClamped(
  batteryType: IEEE485BatteryType,
  durationMinutes: number,
): boolean {
  return durationMinutes > lastTabulatedKeyMinutes(batteryType);
}

/**
 * The disclosure appended to `complianceNotes` when, and only when, the clamp
 * governs. Exported so the unit tests assert one shared constant. The §8.A probe
 * canNOT import it (`import "server-only"` above throws in a plain tsx script), so
 * it carries a hand-mirrored duplicate that is NOT yet pinned — SPEC §5 Sprint 6
 * adds that byte-for-byte pin, mirroring `ieee485-floor-notice-surface-guard.test.ts:223`.
 * Until then, any edit to this text must be mirrored by hand into
 * `scripts/verify-ebatt-438-out-of-range-runtime.ts:155`.
 *
 * Claim/effect parity: the code does exactly what this text says. It holds the
 * factor, it does not extrapolate, and it says so only where the hold actually
 * governed the sized number. The text cites no IEEE 485 clause and makes no
 * standards claim.
 *
 * The stated condition is per PERIOD and SECTION-SCOPED, because that is what
 * the engine evaluates (`ieee485-section-walk.ts:80-81`). "Duty cycles longer
 * than eight hours" would be false: a 10-hour cycle whose governing section
 * ends inside its first hour does NOT emit this note.
 */
export const LONG_END_CLAMP_NOTE =
  "Capacity rating factor held at the table's last measured point: this " +
  "battery was sized on a governing section containing at least one duty " +
  "cycle period that runs more than 480 minutes to the end of that section " +
  "(the t-to-section-end column of the duty cycle table, not the end of your " +
  "duty cycle). The capacity rating factor table ends at 480 minutes, the " +
  "8-hour rating basis, and the factor is HELD at that last measured value " +
  "rather than extrapolated beyond it. The capacity rating factor is a " +
  "divisor, so holding it OVERSTATES the required capacity for those periods " +
  "rather than understating it. Extending the table past its last measured " +
  "point is not adjudicated and is deliberately not done here (ADR-020).";
