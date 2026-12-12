import { describe, it, expect } from "vitest";

import {
  isChargerCabinet,
  selectRepresentativeCabinetId,
} from "../representative-cabinet";
import { assertNever } from "../assert-never";
import type { PositionedCabinet, RackUnitSceneData } from "../scene-types";

/** ADR-024 discriminant part; a spread of this union compiles under §4.2. */
type KindFields =
  | { kind: "cabinet" }
  | { kind: "chargerCabinet" }
  | { kind: "dcEnclosure"; role: "charger" | "battery" }
  | { kind: "openRack"; rack: RackUnitSceneData };

// The helper reads only `rackId` and the unit kind/role. Build minimal
// PositionedCabinet-shaped fixtures via a typed factory rather than fully
// populating data/violations.
function makeCabinet(
  rackId: string,
  fields: KindFields = { kind: "cabinet" },
): PositionedCabinet {
  return {
    rackId,
    position: { x: 0, y: 0, z: 0 },
    rotation: 0,
    data: {} as PositionedCabinet["data"],
    isCompliant: true,
    violations: [],
    batteryCount: 4,
    ...fields,
  };
}

describe("selectRepresentativeCabinetId (#224 de-clutter)", () => {
  it("case 1: empty scene -> null", () => {
    expect(selectRepresentativeCabinetId([])).toBeNull();
  });

  it("case 2: single cabinet -> its rackId", () => {
    expect(selectRepresentativeCabinetId([makeCabinet("rack-a")])).toBe(
      "rack-a",
    );
  });

  it("case 3: three battery cabinets -> first cabinet's rackId (exactly one match)", () => {
    const cabinets = [
      makeCabinet("rack-a", { kind: "cabinet" }),
      makeCabinet("rack-b", { kind: "cabinet" }),
      makeCabinet("rack-c", { kind: "cabinet" }),
    ];
    const selected = selectRepresentativeCabinetId(cabinets);
    expect(selected).toBe("rack-a");
    expect(cabinets.filter((c) => c.rackId === selected)).toHaveLength(1);
  });

  it("case 4: charger first + rest battery -> first battery cabinet's rackId (not the charger)", () => {
    const cabinets = [
      makeCabinet("rack-charger", { kind: "chargerCabinet" }),
      makeCabinet("rack-b", { kind: "cabinet" }),
      makeCabinet("rack-c", { kind: "cabinet" }),
    ];
    expect(selectRepresentativeCabinetId(cabinets)).toBe("rack-b");
  });

  it("case 5: all-charger array -> cabinets[0].rackId (fallback)", () => {
    const cabinets = [
      makeCabinet("rack-a", { kind: "chargerCabinet" }),
      makeCabinet("rack-b", { kind: "chargerCabinet" }),
    ];
    expect(selectRepresentativeCabinetId(cabinets)).toBe("rack-a");
  });

  it("treats a plain cabinet as a battery cabinet (default)", () => {
    const cabinets = [makeCabinet("rack-a"), makeCabinet("rack-b")];
    expect(selectRepresentativeCabinetId(cabinets)).toBe("rack-a");
  });

  it("I2: skips a DC charger enclosure and selects the DC battery enclosure", () => {
    const cabinets = [
      makeCabinet("dc-charger", { kind: "dcEnclosure", role: "charger" }),
      makeCabinet("dc-battery", { kind: "dcEnclosure", role: "battery" }),
    ];
    expect(selectRepresentativeCabinetId(cabinets)).toBe("dc-battery");
  });
});

describe("isChargerCabinet (ADR-024 exhaustive over UnitKind)", () => {
  it("I1: true for chargerCabinet and dcEnclosure+charger; false for cabinet, openRack, dcEnclosure+battery", () => {
    const rack = {} as RackUnitSceneData;
    const charger = (f: KindFields): boolean => isChargerCabinet(makeCabinet("u", f));
    expect(charger({ kind: "chargerCabinet" })).toBe(true);
    expect(charger({ kind: "dcEnclosure", role: "charger" })).toBe(true);
    expect(charger({ kind: "cabinet" })).toBe(false);
    expect(charger({ kind: "openRack", rack })).toBe(false);
    expect(charger({ kind: "dcEnclosure", role: "battery" })).toBe(false);
  });
});

describe("assertNever", () => {
  it("I3: throws on an unhandled discriminant and rejects a non-never argument at compile time", () => {
    expect(() => assertNever("x" as never)).toThrow(
      /assertNever: unhandled discriminant "x"/,
    );
    expect(() =>
      // @ts-expect-error -- "equipmentRack" is not a UnitKind until DSC-P4 (ADR-024)
      assertNever("equipmentRack"),
    ).toThrow();
  });
});
