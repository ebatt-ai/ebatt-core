/**
 * Tests for H2 visualization Zod schemas (EBATT-016 Sprint 1).
 * Covers: valid inputs, invalid inputs, boundary conditions, type coercion.
 */
import { describe, it, expect } from "vitest";
import {
  h2VisualizationInputSchema,
  ventilationPortSchema,
  batteryZoneSchema,
  h2RoomSchema,
} from "@/lib/h2-visualization/schemas";

describe("h2RoomSchema", () => {
  it("should accept valid room dimensions", () => {
    const result = h2RoomSchema.safeParse({
      length: 6,
      width: 4,
      height: 3,
    });
    expect(result.success).toBe(true);
  });

  it("should reject zero length", () => {
    const result = h2RoomSchema.safeParse({
      length: 0,
      width: 4,
      height: 3,
    });
    expect(result.success).toBe(false);
  });

  it("should reject negative dimensions", () => {
    const result = h2RoomSchema.safeParse({
      length: -1,
      width: 4,
      height: 3,
    });
    expect(result.success).toBe(false);
  });

  it("should reject dimensions exceeding max", () => {
    const result = h2RoomSchema.safeParse({
      length: 101,
      width: 4,
      height: 3,
    });
    expect(result.success).toBe(false);
  });

  it("should reject height exceeding max", () => {
    const result = h2RoomSchema.safeParse({
      length: 6,
      width: 4,
      height: 21,
    });
    expect(result.success).toBe(false);
  });

  it("should reject missing fields", () => {
    const result = h2RoomSchema.safeParse({ length: 6, width: 4 });
    expect(result.success).toBe(false);
  });
});

describe("batteryZoneSchema", () => {
  it("should accept valid battery zone", () => {
    const result = batteryZoneSchema.safeParse({
      x: 2,
      y: 1.5,
      width: 2,
      depth: 1,
    });
    expect(result.success).toBe(true);
  });

  it("should accept zone at origin", () => {
    const result = batteryZoneSchema.safeParse({
      x: 0,
      y: 0,
      width: 1,
      depth: 1,
    });
    expect(result.success).toBe(true);
  });

  it("should reject negative x position", () => {
    const result = batteryZoneSchema.safeParse({
      x: -1,
      y: 0,
      width: 1,
      depth: 1,
    });
    expect(result.success).toBe(false);
  });

  it("should reject zero width", () => {
    const result = batteryZoneSchema.safeParse({
      x: 0,
      y: 0,
      width: 0,
      depth: 1,
    });
    expect(result.success).toBe(false);
  });

  it("should reject width exceeding max", () => {
    const result = batteryZoneSchema.safeParse({
      x: 0,
      y: 0,
      width: 51,
      depth: 1,
    });
    expect(result.success).toBe(false);
  });
});

describe("ventilationPortSchema", () => {
  it("should accept valid outlet port", () => {
    const result = ventilationPortSchema.safeParse({
      id: "port-1",
      wall: "north",
      offset: 3,
      type: "outlet",
    });
    expect(result.success).toBe(true);
  });

  it("should accept valid inlet port", () => {
    const result = ventilationPortSchema.safeParse({
      id: "port-2",
      wall: "south",
      offset: 1.5,
      type: "inlet",
    });
    expect(result.success).toBe(true);
  });

  it("should accept all wall positions", () => {
    for (const wall of ["north", "south", "east", "west"]) {
      const result = ventilationPortSchema.safeParse({
        id: `port-${wall}`,
        wall,
        offset: 2,
        type: "outlet",
      });
      expect(result.success).toBe(true);
    }
  });

  it("should reject invalid wall position", () => {
    const result = ventilationPortSchema.safeParse({
      id: "port-1",
      wall: "ceiling",
      offset: 2,
      type: "outlet",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid port type", () => {
    const result = ventilationPortSchema.safeParse({
      id: "port-1",
      wall: "north",
      offset: 2,
      type: "exhaust",
    });
    expect(result.success).toBe(false);
  });

  it("should reject negative offset", () => {
    const result = ventilationPortSchema.safeParse({
      id: "port-1",
      wall: "north",
      offset: -1,
      type: "outlet",
    });
    expect(result.success).toBe(false);
  });

  it("should reject empty id", () => {
    const result = ventilationPortSchema.safeParse({
      id: "",
      wall: "north",
      offset: 2,
      type: "outlet",
    });
    expect(result.success).toBe(false);
  });
});

describe("h2VisualizationInputSchema", () => {
  const validInput = {
    room: { length: 6, width: 4, height: 3 },
    batteryZone: { x: 2, y: 1.5, width: 2, depth: 1 },
    ventilationPorts: [
      { id: "port-1", wall: "north", offset: 3, type: "outlet" },
    ],
    hydrogenProductionRate: 0.005,
    airChangesPerHour: 5,
  };

  it("should accept valid complete input", () => {
    const result = h2VisualizationInputSchema.safeParse(validInput);
    expect(result.success).toBe(true);
  });

  it("should accept multiple ventilation ports", () => {
    const result = h2VisualizationInputSchema.safeParse({
      ...validInput,
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 2, type: "outlet" },
        { id: "port-2", wall: "south", offset: 2, type: "inlet" },
        { id: "port-3", wall: "east", offset: 1, type: "outlet" },
        { id: "port-4", wall: "west", offset: 1, type: "inlet" },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("should reject empty ventilation ports array", () => {
    const result = h2VisualizationInputSchema.safeParse({
      ...validInput,
      ventilationPorts: [],
    });
    expect(result.success).toBe(false);
  });

  it("should reject more than 4 ventilation ports", () => {
    const result = h2VisualizationInputSchema.safeParse({
      ...validInput,
      ventilationPorts: [
        { id: "p1", wall: "north", offset: 1, type: "outlet" },
        { id: "p2", wall: "north", offset: 2, type: "outlet" },
        { id: "p3", wall: "south", offset: 1, type: "inlet" },
        { id: "p4", wall: "south", offset: 2, type: "inlet" },
        { id: "p5", wall: "east", offset: 1, type: "outlet" },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("should reject negative hydrogen production rate", () => {
    const result = h2VisualizationInputSchema.safeParse({
      ...validInput,
      hydrogenProductionRate: -0.01,
    });
    expect(result.success).toBe(false);
  });

  it("should accept zero hydrogen production rate", () => {
    const result = h2VisualizationInputSchema.safeParse({
      ...validInput,
      hydrogenProductionRate: 0,
    });
    expect(result.success).toBe(true);
  });

  it("should reject negative air changes per hour", () => {
    const result = h2VisualizationInputSchema.safeParse({
      ...validInput,
      airChangesPerHour: -1,
    });
    expect(result.success).toBe(false);
  });

  it("should accept zero air changes per hour", () => {
    const result = h2VisualizationInputSchema.safeParse({
      ...validInput,
      airChangesPerHour: 0,
    });
    expect(result.success).toBe(true);
  });

  it("should reject missing room field", () => {
    const { room, ...rest } = validInput;
    const result = h2VisualizationInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("should reject missing batteryZone field", () => {
    const { batteryZone, ...rest } = validInput;
    const result = h2VisualizationInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});
