/**
 * Tests for IEEE 485 → Ventilation bridge (EBATT-028 Phase 1).
 * Covers: battery type mapping, H2 production derivation, bridge schema
 * validation, room volume calculation, and lithium skip behavior.
 */
import { describe, it, expect, vi } from "vitest";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

import {
  mapBatteryTypeForH2,
  extractVentilationFromIEEE485,
  ieee485VentilationBridgeSchema,
} from "@/lib/ventilation/ieee485-bridge";
import type { IEEE485ResultSubset } from "@/lib/ventilation/ieee485-bridge";

// --- Battery Type Mapping ---

describe("mapBatteryTypeForH2", () => {
  it("should map vrla to VRLA", () => {
    expect(mapBatteryTypeForH2("vrla")).toBe("VRLA");
  });

  it("should map vla to VLA", () => {
    expect(mapBatteryTypeForH2("vla")).toBe("VLA");
  });

  it("should map nicad to NiCad", () => {
    expect(mapBatteryTypeForH2("nicad")).toBe("NiCad");
  });

  it("should return null for lithium", () => {
    expect(mapBatteryTypeForH2("lithium")).toBeNull();
  });

  it("should return null for unknown battery types", () => {
    expect(mapBatteryTypeForH2("unknown")).toBeNull();
    expect(mapBatteryTypeForH2("")).toBeNull();
  });
});

// --- Bridge Schema Validation ---

describe("ieee485VentilationBridgeSchema", () => {
  const validInput = {
    roomHeight: 3,
    roomLength: 10,
    roomWidth: 5,
  };

  it("should accept valid minimal input with defaults", () => {
    const result = ieee485VentilationBridgeSchema.parse(validInput);
    expect(result.roomHeight).toBe(3);
    expect(result.roomLength).toBe(10);
    expect(result.roomWidth).toBe(5);
    expect(result.temperatureCelsius).toBe(25);
    expect(result.altitudeMeters).toBe(0);
    expect(result.chargingMethod).toBe("Float");
  });

  it("should accept valid full input", () => {
    const result = ieee485VentilationBridgeSchema.parse({
      ...validInput,
      heightDifference: 2.5,
      temperatureCelsius: 30,
      altitudeMeters: 500,
      chargingMethod: "Boost",
    });
    expect(result.heightDifference).toBe(2.5);
    expect(result.temperatureCelsius).toBe(30);
    expect(result.altitudeMeters).toBe(500);
    expect(result.chargingMethod).toBe("Boost");
  });

  it("should reject room height below 1 m", () => {
    const result = ieee485VentilationBridgeSchema.safeParse({
      ...validInput,
      roomHeight: 0.5,
    });
    expect(result.success).toBe(false);
  });

  it("should reject room height above 20 m", () => {
    const result = ieee485VentilationBridgeSchema.safeParse({
      ...validInput,
      roomHeight: 25,
    });
    expect(result.success).toBe(false);
  });

  it("should reject room length below 1 m", () => {
    const result = ieee485VentilationBridgeSchema.safeParse({
      ...validInput,
      roomLength: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject room width above 100 m", () => {
    const result = ieee485VentilationBridgeSchema.safeParse({
      ...validInput,
      roomWidth: 150,
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid charging method", () => {
    const result = ieee485VentilationBridgeSchema.safeParse({
      ...validInput,
      chargingMethod: "Trickle",
    });
    expect(result.success).toBe(false);
  });

  it("should reject temperature below -40 C", () => {
    const result = ieee485VentilationBridgeSchema.safeParse({
      ...validInput,
      temperatureCelsius: -50,
    });
    expect(result.success).toBe(false);
  });

  it("should reject altitude above 3000 m", () => {
    const result = ieee485VentilationBridgeSchema.safeParse({
      ...validInput,
      altitudeMeters: 4000,
    });
    expect(result.success).toBe(false);
  });
});

// --- Bridge Function ---

describe("extractVentilationFromIEEE485", () => {
  const ieee485Result: IEEE485ResultSubset = {
    cellsInSeries: 60,
    requiredCellCapacity: 100,
  };

  const roomParams = {
    roomHeight: 3,
    roomLength: 10,
    roomWidth: 5,
    temperatureCelsius: 25,
    altitudeMeters: 0,
    chargingMethod: "Float" as const,
  };

  it("should return null for lithium battery type", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "lithium",
    );
    expect(result).toBeNull();
  });

  it("should calculate H2 production for VRLA battery", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    // hydrogenProductionRate is the true H2 generation Qh2 (display-only).
    // VRLA Float: Igas = 1 mA/Ah
    // Qh2 = 0.42e-3 * 60 * 1 * 100 / 1000 = 0.00252 m3/h
    expect(result!.bridgeData.hydrogenProductionRate).toBeCloseTo(0.00252, 6);
    expect(result!.bridgeData.batteryType).toBe("VRLA");
    expect(result!.bridgeData.chargingMethod).toBe("Float");
  });

  it("should calculate higher H2 production for VLA battery", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "vla",
    );
    expect(result).not.toBeNull();
    // VLA Float: Igas = 5 mA/Ah
    // Qh2 = 0.42e-3 * 60 * 5 * 100 / 1000 = 0.0126 m3/h
    expect(result!.bridgeData.hydrogenProductionRate).toBeCloseTo(0.0126, 6);
    expect(result!.bridgeData.batteryType).toBe("VLA");
  });

  it("should calculate H2 production for NiCad battery", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "nicad",
    );
    expect(result).not.toBeNull();
    // NiCad Float: Igas = 5 mA/Ah (same as VLA)
    // Qh2 = 0.42e-3 * 60 * 5 * 100 / 1000 = 0.0126 m3/h
    expect(result!.bridgeData.hydrogenProductionRate).toBeCloseTo(0.0126, 6);
    expect(result!.bridgeData.batteryType).toBe("NiCad");
  });

  it("should use Boost charging method when specified", () => {
    const boostParams = { ...roomParams, chargingMethod: "Boost" as const };
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      boostParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    // VRLA Boost: Igas = 8 mA/Ah
    // Qh2 = 0.42e-3 * 60 * 8 * 100 / 1000 = 0.02016 m3/h
    expect(result!.bridgeData.hydrogenProductionRate).toBeCloseTo(0.02016, 6);
    expect(result!.bridgeData.chargingMethod).toBe("Boost");
  });

  it("should calculate correct room volume", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    // 10 * 5 * 3 = 150 m3
    expect(result!.bridgeData.roomVolume).toBe(150);
  });

  it("should populate ventilationInput with correct fields", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    const { ventilationInput } = result!;
    expect(ventilationInput.hydrogenProductionRate).toBeGreaterThan(0);
    expect(ventilationInput.ventilationFlow).toBeGreaterThan(0);
    expect(ventilationInput.roomHeight).toBe(3);
    expect(ventilationInput.temperatureCelsius).toBe(25);
    expect(ventilationInput.altitudeMeters).toBe(0);
    expect(ventilationInput.heightDifference).toBeUndefined();
  });

  it("should pass heightDifference to ventilationInput when provided", () => {
    const paramsWithHeight = { ...roomParams, heightDifference: 2.5 };
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      paramsWithHeight,
      "vrla",
    );
    expect(result).not.toBeNull();
    expect(result!.ventilationInput.heightDifference).toBe(2.5);
  });

  it("should set ventilationFlow to the EN 50272-2 compliance flow Q (no second dilution)", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    // ventilationFlow is now Q itself (0.05 already embeds dilution + safety),
    // NOT (100 / target) * Qh2. VRLA Float, n=60, Igas=1, C10=100:
    // Q = 0.05 * 60 * 1 * 100 / 1000 = 0.3 m3/h
    expect(result!.bridgeData.ventilationFlow).toBeCloseTo(0.3, 6);
    expect(result!.ventilationInput.ventilationFlow).toBeCloseTo(0.3, 6);
    // and it is NOT the old double-diluted value (100/2)*Qh2 = 50*0.00252 = 0.126
    expect(result!.bridgeData.ventilationFlow).not.toBeCloseTo(0.126, 3);
  });

  it("should populate bridgeData with IEEE 485 values", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    expect(result!.bridgeData.numCells).toBe(60);
    expect(result!.bridgeData.capacityAh).toBe(100);
  });

  it("should carry gasEvolutionCurrent and dilutionFactor for VRLA Float", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    // GAS_EVOLUTION_CURRENTS.VRLA.Float = 1
    expect(result!.bridgeData.gasEvolutionCurrent).toBe(1);
    // SAFETY_FACTORS.TARGET_HYDROGEN_CONCENTRATION = 2.0
    expect(result!.bridgeData.dilutionFactor).toBe(2);
  });

  it("should carry gasEvolutionCurrent for VRLA Boost", () => {
    const boostParams = { ...roomParams, chargingMethod: "Boost" as const };
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      boostParams,
      "vrla",
    );
    expect(result).not.toBeNull();
    // GAS_EVOLUTION_CURRENTS.VRLA.Boost = 8
    expect(result!.bridgeData.gasEvolutionCurrent).toBe(8);
    expect(result!.bridgeData.dilutionFactor).toBe(2);
  });

  it("should carry gasEvolutionCurrent for VLA and NiCad Float", () => {
    const vla = extractVentilationFromIEEE485(ieee485Result, roomParams, "vla");
    const nicad = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "nicad",
    );
    expect(vla).not.toBeNull();
    expect(nicad).not.toBeNull();
    // GAS_EVOLUTION_CURRENTS.VLA.Float = 5, NiCad.Float = 5
    expect(vla!.bridgeData.gasEvolutionCurrent).toBe(5);
    expect(nicad!.bridgeData.gasEvolutionCurrent).toBe(5);
  });

  it("should return null for unknown battery type", () => {
    const result = extractVentilationFromIEEE485(
      ieee485Result,
      roomParams,
      "unknown",
    );
    expect(result).toBeNull();
  });
});
