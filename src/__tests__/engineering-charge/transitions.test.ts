/**
 * EBATT-894 Sprint 2: the pure engineering-charge state table. Table-driven, no D1, no mock.
 * The legal set is the 17 triples of the plan §6 table; every other combination must fail.
 */
import { describe, expect, it } from "vitest";
import {
  CHARGE_TRANSITIONS,
  allowedActions,
  checkTransition,
} from "@/lib/engineering-charge/transitions";
import {
  ENGINEERING_CHARGE_ACTIONS,
  ENGINEERING_CHARGE_STATUSES,
  TERMINAL_CHARGE_STATUSES,
  type ChargeSide,
  type EngineeringChargeAction,
  type EngineeringChargeStatus,
} from "@/lib/engineering-charge/types";

type FromStatus = EngineeringChargeStatus | null;
type Triple = readonly [EngineeringChargeAction, FromStatus, ChargeSide];

const LEGAL_TRIPLES: readonly Triple[] = [
  ["request", null, "buyer"],
  ["offer", "requested", "vendor"],
  ["offer", "offered", "vendor"],
  ["waive", "requested", "vendor"],
  ["waive", "offered", "vendor"],
  ["accept", "offered", "buyer"],
  ["decline", "offered", "buyer"],
  ["withdraw", "requested", "buyer"],
  ["withdraw", "waived", "buyer"],
  ["receive", "accepted", "vendor"],
  ["deliver", "waived", "vendor"],
  ["deliver", "received", "vendor"],
  ["close", "requested", "vendor"],
  ["close", "offered", "vendor"],
  ["close", "waived", "vendor"],
  ["close", "accepted", "vendor"],
  ["close", "received", "vendor"],
];

const key = (action: string, from: FromStatus, side: ChargeSide): string =>
  `${action}|${from === null ? "null" : from}|${side}`;
const LEGAL_KEYS = new Set(LEGAL_TRIPLES.map(([action, from, side]) => key(action, from, side)));

const FROM_VALUES: readonly FromStatus[] = [...ENGINEERING_CHARGE_STATUSES, null];
const SIDES: readonly ChargeSide[] = ["buyer", "vendor"];

describe("engineering-charge transitions (EBATT-894)", () => {
  it("1: accepts exactly the 17 legal triples and refuses every other combination", () => {
    expect(LEGAL_TRIPLES).toHaveLength(17);
    for (const [action, from, side] of LEGAL_TRIPLES) {
      expect(checkTransition(action, from, side).ok, key(action, from, side)).toBe(true);
    }

    let checked = 0;
    for (const action of ENGINEERING_CHARGE_ACTIONS) {
      for (const from of FROM_VALUES) {
        for (const side of SIDES) {
          checked += 1;
          const result = checkTransition(action, from, side);
          if (LEGAL_KEYS.has(key(action, from, side))) {
            expect(result.ok, key(action, from, side)).toBe(true);
          } else {
            expect(result.ok, key(action, from, side)).toBe(false);
          }
        }
      }
    }
    expect(checked).toBe(ENGINEERING_CHARGE_ACTIONS.length * FROM_VALUES.length * SIDES.length);
    expect(checked).toBe(180);
  });

  it("2: a wrong side reports wrong_side; an illegal status reports illegal_from", () => {
    expect(checkTransition("accept", "offered", "vendor")).toEqual({
      ok: false,
      reason: "wrong_side",
    });
    expect(checkTransition("request", "requested", "vendor")).toEqual({
      ok: false,
      reason: "wrong_side",
    });
    expect(checkTransition("accept", "requested", "buyer")).toEqual({
      ok: false,
      reason: "illegal_from",
    });
    expect(checkTransition("offer", "waived", "vendor")).toEqual({
      ok: false,
      reason: "illegal_from",
    });
  });

  it("3: a vendor cannot waive or deliver an accepted charge; no action starts from terminal", () => {
    expect(checkTransition("waive", "accepted", "vendor").ok).toBe(false);
    expect(checkTransition("deliver", "accepted", "vendor").ok).toBe(false);
    for (const action of ENGINEERING_CHARGE_ACTIONS) {
      for (const from of CHARGE_TRANSITIONS[action].from) {
        expect(TERMINAL_CHARGE_STATUSES).not.toContain(from);
      }
    }
  });

  it("4: allowedActions returns table order", () => {
    expect(allowedActions(null, "buyer")).toEqual(["request"]);
    expect(allowedActions("offered", "buyer")).toEqual(["accept", "decline"]);
    expect(allowedActions("accepted", "vendor")).toEqual(["receive", "close"]);
  });

  it("5: the table is frozen and every target is a known status", () => {
    expect(Object.isFrozen(CHARGE_TRANSITIONS)).toBe(true);
    for (const action of ENGINEERING_CHARGE_ACTIONS) {
      expect(ENGINEERING_CHARGE_STATUSES).toContain(CHARGE_TRANSITIONS[action].to);
    }
  });
});
