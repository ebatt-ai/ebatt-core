/**
 * EBATT-783 (walkthrough Q3): the POST /api/v1/quotes body a calculator's "Request quote" sends,
 * built in one place so the §8.A probe posts exactly what useRequestQuote posts.
 *
 * createQuoteRequest stores chemistry, system_voltage and min_capacity_ah from the top-level
 * fields only (queries.ts), and the manual form prefills from those columns. Before EBATT-783 a
 * calculator RFQ sent none of them. They are derived here from the source data the RFQ already
 * carries. createQuoteRequestSchema refuses the whole POST on one bad value (chemistry enum,
 * integer voltage, positive capacity), so a field is present only when it passes.
 *
 * No React, Next or runtime import (the schemas import is type-only):
 * scripts/verify-ebatt-783-calculator-rfq-sizing.ts imports this module under `tsx`.
 */
import type { QuoteChemistry } from "./schemas";

/** The three top-level routing facts. A key is present only when its value is valid. */
export interface QuoteSizingFields {
  chemistry?: QuoteChemistry;
  systemVoltage?: number;
  minCapacityAh?: number;
}

/** The hook's inputs after per-click overrides are applied. */
export interface CalculatorQuoteInput {
  sourceType: string;
  sourceDataJson: string;
  title: string;
  /** UUID, null or undefined; never "" (the server schema is uuid().nullable().optional()). */
  projectId?: string | null;
  standardSystemId?: number;
}

/** What useRequestQuote posts. Undefined keys are dropped by JSON.stringify. */
export interface CalculatorQuoteBody extends CalculatorQuoteInput, QuoteSizingFields {}

/** Calculator battery-type codes, lower-cased, to the RFQ chemistry. "any" is never derived. */
const CHEMISTRY_BY_CODE: ReadonlyMap<string, QuoteChemistry> = new Map<string, QuoteChemistry>([
  ["vrla", "VRLA"],
  ["vla", "VLA"],
  ["lifepo4", "LiFePO4"],
  ["lithium", "LiFePO4"],
  ["nicd", "NiCd"],
  ["nicad", "NiCd"],
]);

function toChemistry(raw: unknown): QuoteChemistry | undefined {
  return typeof raw === "string" ? CHEMISTRY_BY_CODE.get(raw.toLowerCase()) : undefined;
}

function toSystemVoltage(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : undefined;
}

function toCapacityAh(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : undefined;
}

/** The parsed source object, or null for "", unparseable text or a non-object. */
function parseSource(json: string): Record<string, unknown> | null {
  if (!json) return null;
  try {
    const value: unknown = JSON.parse(json);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch (error: unknown) {
    if (error instanceof SyntaxError) return null; // unparseable text carries no sizing
    throw error;
  }
}

function definedOnly(fields: QuoteSizingFields): QuoteSizingFields {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as QuoteSizingFields;
}

/**
 * The top-level chemistry, systemVoltage and minCapacityAh a source supports. Reads only fields the
 * source already carries; computes nothing. Unknown or invalid values leave the key out.
 */
export function deriveQuoteSizingFields(sourceDataJson: string): QuoteSizingFields {
  const src = parseSource(sourceDataJson);
  switch (src?.calculationType) {
    case "ieee485":
      return definedOnly({
        chemistry: toChemistry(src.chemistry),
        systemVoltage: toSystemVoltage(src.systemVoltage),
        minCapacityAh: toCapacityAh(src.requiredCapacityAh),
      });
    case "h2_venting":
      // Chemistry only: numCells is not a system voltage, and batteryCapacity describes the battery
      // being ventilated, not a capacity requested from a vendor (EBATT-783 amendment 2).
      return definedOnly({ chemistry: toChemistry(src.batteryType) });
    case "dcsc_configurator":
      // ADR-017 (e.4): optimumBatteryCapacityAh is a design aid, never a bare min_capacity_ah.
      return definedOnly({ systemVoltage: toSystemVoltage(src.nominalBatteryVoltage) });
    case "hybrid_calculator":
      // systemVoltage is the DC bus voltage (engine BatteryParams.vDc); kWh is not Ah.
      return definedOnly({ systemVoltage: toSystemVoltage(src.systemVoltage) });
    default:
      return {};
  }
}

/** The create body: the hook's five fields in today's order, then the derived ones. */
export function buildCalculatorQuoteBody(input: CalculatorQuoteInput): CalculatorQuoteBody {
  return {
    sourceType: input.sourceType,
    sourceDataJson: input.sourceDataJson,
    title: input.title,
    projectId: input.projectId,
    standardSystemId: input.standardSystemId,
    ...deriveQuoteSizingFields(input.sourceDataJson),
  };
}
