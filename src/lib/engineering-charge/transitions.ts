/**
 * The engineering-charge state machine (EBATT-894; plan §6) as one pure table. Writers (NR_S2,
 * NR_S3, NR_S4) guard their UPDATE on `CHARGE_TRANSITIONS[action].from` and the caller's side on
 * `.side`; nothing here touches D1. A vendor may not move `accepted` to `waived`.
 */
import {
  ENGINEERING_CHARGE_ACTIONS,
  type ChargeSide,
  type EngineeringChargeAction,
  type EngineeringChargeStatus,
} from "./types";

export interface ChargeTransition {
  /** Statuses the action may start from; empty only for `request`, which creates the row. */
  readonly from: readonly EngineeringChargeStatus[];
  readonly side: ChargeSide;
  readonly to: EngineeringChargeStatus;
}

export const CHARGE_TRANSITIONS: Readonly<Record<EngineeringChargeAction, ChargeTransition>> =
  Object.freeze({
    request: { from: [], side: "buyer", to: "requested" },
    offer: { from: ["requested", "offered"], side: "vendor", to: "offered" },
    waive: { from: ["requested", "offered"], side: "vendor", to: "waived" },
    accept: { from: ["offered"], side: "buyer", to: "accepted" },
    decline: { from: ["offered"], side: "buyer", to: "declined" },
    withdraw: { from: ["requested", "waived"], side: "buyer", to: "withdrawn" },
    receive: { from: ["accepted"], side: "vendor", to: "received" },
    deliver: { from: ["waived", "received"], side: "vendor", to: "delivered" },
    close: {
      from: ["requested", "offered", "waived", "accepted", "received"],
      side: "vendor",
      to: "vendor_closed",
    },
  });

export type TransitionCheck =
  | { ok: true; to: EngineeringChargeStatus }
  | { ok: false; reason: "wrong_side" | "illegal_from" };

/** `from` is null when no charge row exists yet (only `request` is legal then). */
export function checkTransition(
  action: EngineeringChargeAction,
  from: EngineeringChargeStatus | null,
  side: ChargeSide,
): TransitionCheck {
  const rule = CHARGE_TRANSITIONS[action];
  if (rule.side !== side) return { ok: false, reason: "wrong_side" };
  const legal = from === null ? rule.from.length === 0 : rule.from.includes(from);
  return legal ? { ok: true, to: rule.to } : { ok: false, reason: "illegal_from" };
}

/** Every action `side` may take on a charge in `from`, in table order (the NR_S2/NR_S3 panels). */
export function allowedActions(
  from: EngineeringChargeStatus | null,
  side: ChargeSide,
): EngineeringChargeAction[] {
  return ENGINEERING_CHARGE_ACTIONS.filter((action) => checkTransition(action, from, side).ok);
}
