import { z } from "zod";

/**
 * UPS-1 request (EBATT-943). `batteryId` is the CATALOGUE id; the server reads the
 * product and its CP table itself, never a client-supplied model name or class.
 */
export const upsSizingInputSchema = z.object({
  batteryId: z.number().int().positive(),
  loadKw: z.number().positive().describe(
    "UPS load in KILOWATTS (kW), never watts. A 6 kW load is 6, not 6000.",
  ),
  durationMinutes: z.number().positive().describe(
    "Required backup duration in MINUTES (2 h is 120).",
  ),
  endVoltageV: z.number().positive().describe(
    "DC bus end voltage in VOLTS (V) that the load must be supported to.",
  ),
  temperature: z.number().min(-40).max(60).default(25).describe(
    "Design (battery room) temperature in °C. The table is 25 °C; 20–30 °C uses it plainly.",
  ),
  designMargin: z.number().min(1.0).max(2.0).optional().describe(
    "Design margin multiplier; omitted = 1.10 (ADR-077 gives 10 %).",
  ),
  endOfLifeFraction: z.number().gt(0).lte(1).optional().describe(
    "Fraction of the beginning-of-life table used for end of life; omitted = 0.80 (ADR-077).",
  ),
});

export type UpsSizingInput = z.infer<typeof upsSizingInputSchema>;
