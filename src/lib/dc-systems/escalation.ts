/**
 * EBATT-684: the persisted escalation contract — a published standard system sent to the
 * Design Studio as the project's DC selection (ADR-055 decisions 1–2).
 *
 * Client-safe: `zod` plus type-only imports. No D1, no `server-only`, no clock.
 */
import { z } from "zod";
import type { DcSystemDisplayOutputs } from "@/lib/calculations/shared/dc-system-types";
import type { DcSystemResultSnapshot } from "@/lib/dc-systems/dc-persistence";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import type { DcSendChoice } from "@/lib/dc-systems/send-to-studio";

/** ADR-055 decision 2: the standard system a design started from. */
export interface DcStandardSystemOrigin {
  standardSystemId: number;
  version: number;
}

/** §2.4: catalogue products resolved by exact model string, exactly one candidate each. */
export interface DcProductRefs {
  charger: { componentId: string; voltageDc: number | null } | null;
  battery: {
    batteryId: string;
    model: string;
    manufacturer: string;
    chemistry: string;
    nominalVoltageV: number;
    capacityAh: number;
    widthMm: number;
    depthMm: number;
    heightMm: number;
  } | null;
}

export const NO_PRODUCT_REFS: DcProductRefs = Object.freeze({ charger: null, battery: null });

/** What the escalation route stores in project_contexts.dc_system_result_json. Only the chosen slot is
 *  set (the other is null), so every snapshot reader — including `resolveChargerEnvelope`, which
 *  resolves the `choice` slot first (charger-envelope.ts:132-145) — sees the escalated system.
 *  `input` is null from the AI card, which holds no form echo. */
export interface DcEscalatedSnapshot extends Omit<DcSystemResultSnapshot, "input"> {
  input: DcSystemResultSnapshot["input"] | null;
  choice: DcSendChoice;
  /** Server clock, ISO-8601; equal to savedAt. */
  escalatedAt: string;
  /** Sprint 4: catalogue refs resolved at escalation time. Optional because rows written by the
   *  Sprint 2/3 deploy (and every DCSC save) do not carry it. */
  productRefs?: DcProductRefs;
}

const pickSlice = z.object({
  system: z.object({ id: z.number().int().positive() }).passthrough(),
  systemVersion: z.number().int().positive().optional(),
}).passthrough();

export const escalateRequestSchema = z.object({
  standardSystemId: z.number().int().positive(),
  version: z.number().int().positive(),
  choice: z.enum(["cheapest", "smallest"]),
  result: z.object({
    requirement: z.record(z.string(), z.unknown()),
    recommendation: z.object({
      cheapest: pickSlice.nullable(),
      smallest: pickSlice.nullable(),
      candidateCount: z.number().int().min(0),
    }).passthrough(),
  }).passthrough(),
  input: z.object({
    nominalBatteryVoltage: z.number(),
    depthOfDischargePercent: z.number(),
    futureGrowthContingencyPercent: z.union([z.number(), z.literal("")]),
    designMarginPercent: z.union([z.number(), z.literal("")]),
    rechargeRatePercent: z.union([z.number(), z.literal("")]),
  }).strict().nullable(),
}).strict();

export type EscalateRequest = z.infer<typeof escalateRequestSchema>;

/** True when the chosen pick IS the requested row: same id, and the same version when the pick states one. */
export function escalationPickMatches(body: EscalateRequest): boolean {
  const pick = body.result.recommendation[body.choice];
  if (pick === null) return false;
  if (pick.system.id !== body.standardSystemId) return false;
  return pick.systemVersion === undefined || pick.systemVersion === body.version;
}

/** The stored snapshot: the chosen pick in its own slot, the other slot null. */
export function buildEscalatedSnapshot(
  body: EscalateRequest,
  escalatedAt: string,
  productRefs: DcProductRefs = NO_PRODUCT_REFS,
): DcEscalatedSnapshot {
  const { recommendation } = body.result;
  // Only the pick's spine is validated; the rest is client-held DCSC output, stored with the
  // same trust the PATCH gives dcSystemResult (z.unknown(), project-context/schemas.ts:276).
  const pick = recommendation[body.choice] as unknown as DcRecommendOptionPayload | null;
  return {
    // Client-held DCSC requirement, same trust as the pick above.
    requirement: body.result.requirement as unknown as DcSystemDisplayOutputs,
    cheapest: body.choice === "cheapest" ? pick : null,
    smallest: body.choice === "smallest" ? pick : null,
    candidateCount: recommendation.candidateCount,
    input: body.input,
    savedAt: escalatedAt,
    choice: body.choice,
    escalatedAt,
    productRefs,
  };
}
