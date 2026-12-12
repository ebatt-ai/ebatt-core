/**
 * Configurator → Design Studio handoff (EBATT-306, EBATT-684 / ADR-055 decision 2). The Design
 * Studio holds the project's persisted escalation: `dcSendFromProject` derives the held DC system
 * from the project's origin pair and `dcSystemResult` snapshot. The one-shot sessionStorage bridge
 * this module used to own is retired.
 *
 * Client-safe: `zod` plus type-only imports, nothing from the 3D layer — this module ships in the
 * configurator chunk, keeping the wizard route's WebGL-free bundle rule intact (spec §4.1/§7).
 */
import { z } from "zod";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";

export type DcSendChoice = "cheapest" | "smallest";

export interface DcSendToStudioPayload {
  version: 1;
  savedAt: number;
  choice: DcSendChoice;
  recommendation: DcRecommendOptionPayload;
}

/** The project fields the studio derives the held DC system from. */
export interface DcSendProjectSlice {
  dcOrigin?: { standardSystemId: number; version: number } | null;
  dcSystemResult?: unknown;
}

const finite = z.number().finite();

/** The spine the retired bridge reader enforced; every other field is stored DCSC output. */
const enclosureSpine = z.object({
  system: z.object({
    batteryVoltage: finite,
    chargerEnclosureHeightMm: finite,
    chargerEnclosureWidthMm: finite,
    chargerEnclosureDepthMm: finite,
    batteryEnclosureHeightMm: finite,
    batteryEnclosureWidthMm: finite,
    batteryEnclosureDepthMm: finite,
  }).passthrough(),
}).passthrough();

const escalatedSpine = z.object({
  choice: z.enum(["cheapest", "smallest"]),
  escalatedAt: z.string(),
  cheapest: enclosureSpine.nullable().optional(),
  smallest: enclosureSpine.nullable().optional(),
}).passthrough();

/** The held DC system, or null unless the project has an origin pair and its snapshot carries a
 *  choice, a parseable escalatedAt and a chosen pick whose spine holds. */
export function dcSendFromProject(project: DcSendProjectSlice | null): DcSendToStudioPayload | null {
  if (!project?.dcOrigin) return null;
  const parsed = escalatedSpine.safeParse(project.dcSystemResult);
  if (!parsed.success) return null;
  const { choice, escalatedAt } = parsed.data;
  const recommendation = parsed.data[choice];
  const savedAt = Date.parse(escalatedAt);
  if (recommendation == null || !Number.isFinite(savedAt)) return null;
  // The spine is validated; the remaining fields are the stored DCSC output (the same trust the
  // PATCH boundary gives dcSystemResult, project-context/schemas.ts:276).
  return { version: 1, savedAt, choice, recommendation: recommendation as unknown as DcRecommendOptionPayload };
}
