import { describe, it, expect } from "vitest";
import { deriveSystemTopology } from "../block-count";

const noSelection = { parallelGroups: null, quantity: null };

describe("deriveSystemTopology", () => {
  it("derives a clean monobloc topology (24 cells / 6-cell blocks × 2 strings)", () => {
    const result = deriveSystemTopology(
      { cellsInSeries: 24 },
      { cellCount: 6, chemistry: "VRLA" },
      { parallelGroups: 2, quantity: null },
    );
    expect(result.unitsInSeries).toBe(4);
    expect(result.parallelGroups).toBe(2);
    expect(result.totalBlocks).toBe(8);
    expect(result.method).toBe("computed");
    expect(result.advisory).toBeNull();
  });

  it("rounds up and surfaces a non-integer-division advisory (25 cells / 6-cell blocks)", () => {
    const result = deriveSystemTopology(
      { cellsInSeries: 25 },
      { cellCount: 6, chemistry: "VRLA" },
      noSelection,
    );
    expect(result.unitsInSeries).toBe(5);
    expect(result.method).toBe("computed");
    expect(result.advisory?.kind).toBe("non-integer-division");
    expect(result.advisory?.recommendations).toHaveLength(3);
  });

  it("defers to the vendor BMS for Li-ion chemistries", () => {
    const result = deriveSystemTopology(
      { cellsInSeries: 24 },
      { cellCount: 1, chemistry: "LiFePO4" },
      { parallelGroups: null, quantity: 10 },
    );
    expect(result.unitsInSeries).toBeNull();
    expect(result.totalBlocks).toBe(10);
    expect(result.method).toBe("per-vendor-bms");
    expect(result.advisory?.kind).toBe("li-ion-bms");
  });

  it("falls back to selectedBattery.quantity when the IEEE 485 result is missing", () => {
    const result = deriveSystemTopology(
      null,
      { cellCount: 6, chemistry: "VRLA" },
      { parallelGroups: null, quantity: 12 },
    );
    expect(result.unitsInSeries).toBeNull();
    expect(result.totalBlocks).toBe(12);
    expect(result.method).toBe("fallback-quantity");
    expect(result.advisory).toBeNull();
  });

  it("defaults parallelGroups to 1 when not persisted", () => {
    const result = deriveSystemTopology(
      { cellsInSeries: 24 },
      { cellCount: 6, chemistry: "VRLA" },
      noSelection,
    );
    expect(result.parallelGroups).toBe(1);
    expect(result.totalBlocks).toBe(4);
  });

  it("handles 2 V cells (cellCount=1) without inflating the count", () => {
    const result = deriveSystemTopology(
      { cellsInSeries: 24 },
      { cellCount: 1, chemistry: "VLA" },
      noSelection,
    );
    expect(result.unitsInSeries).toBe(24);
    expect(result.totalBlocks).toBe(24);
    expect(result.advisory).toBeNull();
  });
});
