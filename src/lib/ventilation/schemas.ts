/**
 * Zod validation schemas for ventilation design API inputs.
 */
import { z } from "zod";

/** Ventilation design input schema. */
export const ventilationDesignInputSchema = z.object({
  hydrogenProductionRate: z
    .number()
    .min(0.0001, "Hydrogen production rate must be at least 0.0001 m3/h")
    .max(10, "Hydrogen production rate must not exceed 10 m3/h")
    .describe("H2 production rate from H2 venting engine (m3/h)"),
  ventilationFlow: z
    .number()
    .min(0.01, "Ventilation flow must be at least 0.01 m3/h")
    .max(10000, "Ventilation flow must not exceed 10000 m3/h")
    .describe("Required ventilation flow from H2 venting engine (m3/h)"),
  roomHeight: z
    .number()
    .min(1, "Room height must be at least 1 m")
    .max(20, "Room height must not exceed 20 m")
    .describe("Room height in meters"),
  heightDifference: z
    .number()
    .min(0.1, "Height difference must be at least 0.1 m")
    .max(10, "Height difference must not exceed 10 m")
    .optional()
    .describe("Height difference between inlet and outlet for stack effect (m)"),
  temperatureCelsius: z
    .number()
    .min(-40, "Temperature must be at least -40 C")
    .max(60, "Temperature must not exceed 60 C")
    .describe("Operating temperature in Celsius"),
  altitudeMeters: z
    .number()
    .min(-200, "Altitude must be at least -200 m")
    .max(3000, "Altitude must not exceed 3000 m")
    .describe("Site altitude above sea level in meters"),
});

export type VentilationDesignInputParsed = z.infer<
  typeof ventilationDesignInputSchema
>;
