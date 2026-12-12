/**
 * EBATT-766 (#725, owner ruling J1 + answer 5): the sizing premises an RFQ from a sizing tool
 * must carry, typed. Applies to the two sizing source types only; every other source type is
 * unaffected (X5). Client-safe: zod and a client-safe shared schema, nothing else.
 * Imports ./schemas for a TYPE only, so schemas.ts can import the premise shape without a cycle.
 */
import { z } from "zod";
import { dcLoadSchema } from "@/lib/calculations/shared/dc-system-schemas";
import type { QuoteSourceType } from "./schemas";

/** One IEEE 485 load step, the calculator's `LoadStep` (src/lib/calculations/shared/types.ts:63).
 *  `power` is kW for a DC load and kVA for an AC load, as on the calculate route. */
export const rfqLoadStepSchema = z.object({
  id: z.number(),
  type: z.enum(["dc", "ac"]),
  power: z.number().positive(),
  current: z.number().nonnegative().optional(),
  startTime: z.number().nonnegative(),
  endTime: z.number().positive(),
  duration: z.number().positive(),
  powerFactor: z.number().min(0).max(1).optional(),
  inverterEfficiency: z.number().min(0.1).max(1).optional(),
  description: z.string().optional(),
});
export type RfqLoadStep = z.infer<typeof rfqLoadStepSchema>;

/** The four required premises of the `ieee485` branch; sourceDataSchema spreads this shape. */
export const IEEE485_PREMISE_SHAPE = {
  loadProfile: z.array(rfqLoadStepSchema).min(1),
  durationMinutes: z.number().positive(),
  endVoltagePerCell: z.number().positive(),
  temperatureC: z.number(),
};

const ieee485PremisesSchema = z.object({
  calculationType: z.literal("ieee485"),
  ...IEEE485_PREMISE_SHAPE,
});

/** The DCSC engine takes no end voltage (dc-system-types.ts:24-32); its depth of discharge is
 *  the discharge premise it does use. */
export const dcscPremisesSchema = z.object({
  calculationType: z.literal("dcsc_configurator"),
  loadProfile: z.array(dcLoadSchema).min(1),
  durationMinutes: z.number().positive(),
  temperatureC: z.number(),
  depthOfDischargePercent: z.number().min(1).max(100),
});
export type DcscSizingPremises = Omit<z.infer<typeof dcscPremisesSchema>, "calculationType">;

/** The sizing source types (owner answer 5); `satisfies` keeps the literals in QUOTE_SOURCE_TYPES. */
export const SIZING_SOURCE_TYPES = [
  "ieee485_calculator",
  "dcsc_configurator",
] as const satisfies readonly QuoteSourceType[];

/** Route and AI-tool refusal prefix; the missing premise names follow a colon. */
export const SIZING_PREMISES_REFUSAL = "Sizing premises missing or invalid";
/** Source-card line for a stored sizing RFQ that lacks its premises. */
export const PREMISES_NOT_RECORDED = "Sizing premises not recorded";

export interface PremiseIssue {
  path: string;
  message: string;
}
export type PremiseCheck = { ok: true } | { ok: false; fields: string[]; issues: PremiseIssue[] };

function premiseSchemaFor(sourceType: string): z.ZodType | null {
  if (sourceType === "ieee485_calculator") return ieee485PremisesSchema;
  if (sourceType === "dcsc_configurator") return dcscPremisesSchema;
  return null;
}

/** True for the source types whose RFQs must carry premises. */
export function isSizingSourceType(sourceType: string): boolean {
  return premiseSchemaFor(sourceType) !== null;
}

/** Checks parsed source data against its source type's premises; non-sizing types pass. */
export function checkSizingPremises(sourceType: string, sourceData: unknown): PremiseCheck {
  const schema = premiseSchemaFor(sourceType);
  if (schema === null) return { ok: true };
  const parsed = schema.safeParse(sourceData);
  if (parsed.success) return { ok: true };
  const issues = parsed.error.issues.map((i) => ({
    path: i.path.length > 0 ? i.path.join(".") : "sourceDataJson",
    message: i.message,
  }));
  return { ok: false, fields: [...new Set(issues.map((i) => i.path.split(".")[0]))], issues };
}

/** The same check on the wire/stored JSON text; absent or unparseable text has no premises. */
export function checkSizingPremisesJson(
  sourceType: string,
  json: string | null | undefined,
): PremiseCheck {
  if (!isSizingSourceType(sourceType)) return { ok: true };
  return checkSizingPremises(sourceType, parseOrNull(json));
}

function parseOrNull(json: string | null | undefined): unknown {
  if (!json) return null;
  try {
    return JSON.parse(json) as unknown;
  } catch (error: unknown) {
    if (error instanceof SyntaxError) return null; // unparseable text carries no premises
    throw error;
  }
}
