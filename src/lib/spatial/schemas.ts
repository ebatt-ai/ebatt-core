/**
 * Zod schemas for spatial analysis API inputs and outputs.
 */
import { z } from "zod";
import { MAX_DESIGN_BATTERY_COUNT } from "./constants";

/** Room door position. */
export const doorSchema = z.object({
  wall: z.enum(["north", "south", "east", "west"]).describe("Wall the door is on"),
  offset: z.number().min(0).describe("Distance from left/bottom corner of wall in meters"),
  width: z.number().positive().describe("Door width in meters"),
});

/** Room obstacle (column, equipment, etc.). */
export const obstacleSchema = z.object({
  x: z.number().min(0).describe("X position from room origin in meters"),
  y: z.number().min(0).describe("Y position from room origin in meters"),
  width: z.number().positive().describe("Obstacle width in meters"),
  depth: z.number().positive().describe("Obstacle depth in meters"),
  label: z.string().optional().describe("Human-readable obstacle label"),
});

/** Room dimensions input for analysis. */
export const roomDimensionsSchema = z.object({
  length: z.number().positive().max(100).describe("Room length in meters (X axis)"),
  width: z.number().positive().max(100).describe("Room width in meters (Y axis)"),
  height: z.number().positive().max(20).describe("Room height in meters"),
  doors: z.array(doorSchema).default([]).describe("Door positions"),
  obstacles: z.array(obstacleSchema).default([]).describe("Fixed obstacles in the room"),
});

/** Battery/rack placement for clearance validation. */
export const batteryPlacementSchema = z.object({
  x: z.number().min(0).describe("X position from room origin in meters"),
  y: z.number().min(0).describe("Y position from room origin in meters"),
  width: z.number().positive().describe("Rack width in meters (X extent)"),
  depth: z.number().positive().describe("Rack depth in meters (Y extent)"),
  height: z.number().positive().describe("Rack height in meters"),
  label: z.string().optional().describe("Rack label (e.g. 'Rack A')"),
  z: z.number().min(0).optional()
    .describe("Base elevation in meters (tier bottom); absent = 0 (floor)"),
  tierIndex: z.number().int().min(0).optional()
    .describe("0-based tier index; presence marks the placement as tiered"),
});

/** Clearance validation input. */
export const clearanceValidationSchema = z.object({
  room: roomDimensionsSchema,
  placements: z
    .array(batteryPlacementSchema)
    .min(1)
    .describe("Battery/rack positions to validate"),
  systemVoltage: z
    .number()
    .positive()
    .describe("System DC voltage in volts (affects NEC 480 requirements)"),
  condition: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional()
    .describe("NEC 110.26(A)(1) working-space Condition (1, 2 or 3); default 3"),
});

/** EBATT-614: the first placed unit's mount. Absent ⇒ every unit is a floor footprint under the
 *  battery rules (today's engine, byte-for-byte). */
export const firstUnitSchema = z.object({
  mount: z.literal("wall")
    .describe("Wall-mounted equipment cabinet: rear flush to a wall; front working space and side clearance only"),
}).strict();

/** EBATT-623 (ENCLSRV): separate battery enclosures placed around the equipment cabinet in the same request.
 *  With it, batteryWidth/Depth/Height describe the cabinet and batteryCount must be 1. Absent ⇒ today's engines,
 *  byte for byte. The footprint is the enclosure unturned; the server turns it with the cabinet (DP2). */
export const enclosuresSchema = z.object({
  footprint: z.object({
    width: z.number().positive().describe("Enclosure width in meters (X extent when the cabinet is not turned)"),
    depth: z.number().positive().describe("Enclosure depth in meters (Y extent when the cabinet is not turned)"),
    height: z.number().positive().describe("Enclosure height in meters"),
  }).strict(),
  count: z.number().int().min(1).max(MAX_DESIGN_BATTERY_COUNT).describe("Number of separate enclosures"),
}).strict();

/** EBATT-629 (ENCLCLEAR, C1): the battery units the floor engine places are enclosed, front-serviceable cabinets.
 *  Covers every unit of a plain body, units 1..k with `firstUnit`, and the enclosures with `enclosures`; never the
 *  equipment cabinet. One literal: absent is the only encoding of today's open-rack rule. */
export const batteryUnitsSchema = z.object({
  kind: z.literal("enclosed")
    .describe("Enclosed front-access cabinets: front working space only; no side, rear or in-row maintenance access"),
}).strict();

/** Layout optimization input — room + battery specs. */
export const optimizationInputSchema = z.object({
  room: roomDimensionsSchema,
  batteryWidth: z.number().positive().describe("Battery rack width in meters"),
  batteryDepth: z.number().positive().describe("Battery rack depth in meters"),
  batteryHeight: z.number().positive().describe("Battery rack height in meters"),
  batteryCount: z
    .number()
    .int()
    .positive()
    .max(MAX_DESIGN_BATTERY_COUNT)
    .describe("Number of batteries to place"),
  systemVoltage: z.number().positive().describe("System DC voltage in volts"),
  unitWeightKg: z.number().positive().max(50_000).optional()
    .describe("Weight of one fully loaded placed unit in kg — drives the indicative floor-loading figure"),
  weights: z
    .object({
      spaceUtilization: z.number().min(0).max(1).optional(),
      accessibility: z.number().min(0).max(1).optional(),
      compliance: z.number().min(0).max(1).optional(),
    })
    .optional()
    .describe("Custom scoring weights (default: 0.4/0.3/0.3)"),
  firstUnit: firstUnitSchema.optional()
    .describe("EBATT-614: the first unit is a wall-mounted equipment cabinet; units 1..k stay floor battery units"),
  enclosures: enclosuresSchema.optional()
    .describe("EBATT-623: separate battery enclosures placed around the equipment cabinet (rack-2..count+1)"),
  batteryUnits: batteryUnitsSchema.optional()
    .describe("EBATT-629: the battery units are enclosed front-access cabinets (absent: today's open-rack rule)"),
}).refine((b) => b.enclosures === undefined || b.batteryCount === 1, {
  path: ["batteryCount"],
  message: "batteryCount must be 1 when enclosures is present: the equipment cabinet is the only engine unit",
});

export type RoomDimensionsInput = z.infer<typeof roomDimensionsSchema>;
export type BatteryPlacement = z.infer<typeof batteryPlacementSchema>;
export type ClearanceValidationInput = z.infer<typeof clearanceValidationSchema>;
export type OptimizationInput = z.infer<typeof optimizationInputSchema>;
export type Door = z.infer<typeof doorSchema>;
export type Obstacle = z.infer<typeof obstacleSchema>;
export type FirstUnit = z.infer<typeof firstUnitSchema>;
export type Enclosures = z.infer<typeof enclosuresSchema>;
export type BatteryUnits = z.infer<typeof batteryUnitsSchema>;
