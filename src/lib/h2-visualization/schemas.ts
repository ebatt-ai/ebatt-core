/**
 * Zod validation schemas for H2 visualization API inputs.
 */
import { z } from "zod";

/** Ventilation port schema. */
export const ventilationPortSchema = z.object({
  id: z.string().min(1).describe("Unique port identifier"),
  wall: z
    .enum(["north", "south", "east", "west"])
    .describe("Wall the port is mounted on"),
  offset: z
    .number()
    .min(0)
    .describe("Distance from left/bottom corner of wall in meters"),
  type: z.enum(["inlet", "outlet"]).describe("Port type: inlet or outlet"),
});

/** Battery zone schema — rectangular area within the room. */
export const batteryZoneSchema = z.object({
  x: z.number().min(0).describe("X position from room origin in meters"),
  y: z.number().min(0).describe("Y position from room origin in meters"),
  width: z.number().positive().max(50).describe("Zone width in meters"),
  depth: z.number().positive().max(50).describe("Zone depth in meters"),
});

/** Room dimensions schema (reusable, matches spatial pattern). */
export const h2RoomSchema = z.object({
  length: z
    .number()
    .positive()
    .max(100)
    .describe("Room length in meters (X axis)"),
  width: z
    .number()
    .positive()
    .max(100)
    .describe("Room width in meters (Y axis)"),
  height: z
    .number()
    .positive()
    .max(20)
    .describe("Room height in meters"),
});

/** Complete H2 visualization input schema. */
export const h2VisualizationInputSchema = z.object({
  room: h2RoomSchema,
  batteryZone: batteryZoneSchema,
  ventilationPorts: z
    .array(ventilationPortSchema)
    .min(1)
    .max(4)
    .describe("Ventilation port positions (1-4 ports)"),
  hydrogenProductionRate: z
    .number()
    .min(0)
    .describe("Hydrogen production rate from H2 engine (m3/h)"),
  airChangesPerHour: z
    .number()
    .min(0)
    .describe("Air changes per hour from H2 engine"),
});

export type H2VisualizationInputParsed = z.infer<
  typeof h2VisualizationInputSchema
>;
export type VentilationPortParsed = z.infer<typeof ventilationPortSchema>;
export type BatteryZoneParsed = z.infer<typeof batteryZoneSchema>;
export type H2RoomParsed = z.infer<typeof h2RoomSchema>;
