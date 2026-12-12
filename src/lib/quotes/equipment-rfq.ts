// Version-1 `equipment_rack` RFQ source contract (EBATT-666; ADR-048, ADR-052). The contract is
// the shape of quote_requests.source_data_json when source_type = 'equipment_rack'. It is declared
// here, re-exported by generated/types.ts (#646) and pinned in schema/definitions.json.
//
// A10: importing `equipment-rack-geometry` pulls in `battery-in-cabinet`, which reaches
// `layout-calculator` and `spatial-bridge` at runtime. That is Workers-safe (no Node builtins) but
// this module is not dependency-free.
import {
  COMPONENT_REVIEW_STATUSES,
  COMPONENT_TYPES,
  type ComponentReviewStatus,
  type ComponentType,
} from "@/lib/components/types";
import { EQUIPMENT_SCENE } from "@/lib/3d/equipment-rack-geometry";
import type {
  EquipmentRackSceneSummary,
  EquipmentSlotSceneData,
  SceneData,
} from "@/lib/3d/scene-types";

export const EQUIPMENT_SOURCE_TYPE = "equipment_rack" as const;
export const EQUIPMENT_SOURCE_VERSION = 1 as const;
export const EQUIPMENT_PROVENANCES = ["catalog", "owner-estimate"] as const;
export type EquipmentProvenance = (typeof EQUIPMENT_PROVENANCES)[number];

export interface EquipmentLineEnvelope {
  ruHeight: number | null;
  widthMm: number | null;
  depthMm: number | null;
  weightKg: number | null;
}

export interface EquipmentLineIndicative {
  /** ADR-052: integer minor units. Null: the scene carries no price. */
  unitPriceMinor: number | null;
  currency: string | null;
}

export interface EquipmentRfqLine {
  lineNo: number;
  componentId: string;
  componentType: ComponentType;
  modelNumber: string;
  label: string | null;
  quantity: number;
  envelope: EquipmentLineEnvelope;
  indicative: EquipmentLineIndicative;
  /** Verbatim from the catalogue row; never upgraded. */
  reviewStatus: ComponentReviewStatus;
  provenance: EquipmentProvenance;
}

export interface EquipmentRfqSourceData {
  version: typeof EQUIPMENT_SOURCE_VERSION;
  projectId: string | null;
  sceneRackId: string;
  profileId: string;
  lines: EquipmentRfqLine[];
}

/** Metres → millimetres; profile widths and depths are stored in metres. */
const MM_PER_M = 1000;

/** The scene carries no weight per slot (`equipmentBom` treats it as a data gap). */
const NULL_ENVELOPE: Readonly<EquipmentLineEnvelope> = Object.freeze({
  ruHeight: null,
  widthMm: null,
  depthMm: null,
  weightKg: null,
});

/** ADR-052: the scene carries no price, so the builder writes nulls; never a REAL. */
const NO_PRICE: Readonly<EquipmentLineIndicative> = Object.freeze({
  unitPriceMinor: null,
  currency: null,
});

const SOURCE_KEYS = ["version", "projectId", "sceneRackId", "profileId", "lines"] as const;
const LINE_KEYS = [
  "lineNo", "componentId", "componentType", "modelNumber", "label", "quantity",
  "envelope", "indicative", "reviewStatus", "provenance",
] as const;
const ENVELOPE_KEYS = ["ruHeight", "widthMm", "depthMm", "weightKg"] as const;
const INDICATIVE_KEYS = ["unitPriceMinor", "currency"] as const;

type DraftLine = Omit<EquipmentRfqLine, "lineNo">;

/** One line per stored RU slot, mirroring `equipmentBom`'s order. */
function slotLine(slot: EquipmentSlotSceneData): DraftLine {
  return {
    componentId: slot.componentId,
    componentType: slot.componentType,
    modelNumber: slot.modelNumber,
    label: slot.label,
    quantity: 1,
    envelope: {
      ruHeight: slot.ruHeight,
      widthMm: Math.round(EQUIPMENT_SCENE.FACEPLATE_WIDTH_M * MM_PER_M),
      depthMm: slot.depthM === null ? null : Math.round(slot.depthM * MM_PER_M),
      weightKg: null,
    },
    indicative: { ...NO_PRICE },
    reviewStatus: slot.reviewStatus,
    provenance: "catalog",
  };
}

/** The derived rectifier module, then the controller unless the shelf brings its own. */
function extraLines(summary: EquipmentRackSceneSummary): DraftLine[] {
  const lines: DraftLine[] = [];
  if (summary.rectifierModule !== undefined) {
    const module = summary.rectifierModule;
    lines.push({
      componentId: module.componentId,
      componentType: "rectifier_module",
      modelNumber: module.modelNumber,
      label: module.name,
      quantity: summary.moduleCount,
      envelope: { ...NULL_ENVELOPE },
      indicative: { ...NO_PRICE },
      reviewStatus: module.reviewStatus,
      provenance: "catalog",
    });
  }
  const controller = summary.controller;
  if (controller !== undefined && controller.provision !== "integrated") {
    lines.push({
      componentId: controller.componentId,
      componentType: "controller",
      modelNumber: controller.modelNumber,
      label: controller.name,
      quantity: 1,
      envelope: { ...NULL_ENVELOPE },
      indicative: { ...NO_PRICE },
      reviewStatus: controller.reviewStatus,
      provenance: "catalog",
    });
  }
  return lines;
}

/** Null for every scene without an equipment-rack summary and its cabinet. */
export function buildEquipmentRfqSourceData(
  scene: SceneData,
  projectId: string | null,
): EquipmentRfqSourceData | null {
  const summary = scene.equipmentRack;
  const unit = scene.cabinets.find((cabinet) => cabinet.kind === "equipmentRack");
  if (summary === undefined || unit?.kind !== "equipmentRack") return null;
  const lines: EquipmentRfqLine[] = [
    ...unit.elevation.slots.map(slotLine),
    ...extraLines(summary),
  ].map((line, index) => ({ ...line, lineNo: index + 1 }));
  return {
    version: EQUIPMENT_SOURCE_VERSION,
    projectId,
    sceneRackId: summary.elevationId,
    profileId: summary.profileId,
    lines,
  };
}

export function serializeEquipmentRfqSourceData(source: EquipmentRfqSourceData): string {
  return JSON.stringify(source);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isIntegerOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value));
}

function isOneOf<T extends string>(vocab: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (vocab as readonly string[]).includes(value);
}

/** A positive integer, exactly; a numeric string is not coerced. */
function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** `JSON.parse` only; a SyntaxError is the "not JSON" sentinel, every other error is rethrown. */
function parseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function parseEnvelope(value: unknown): EquipmentLineEnvelope | null {
  if (!isRecord(value) || !hasExactKeys(value, ENVELOPE_KEYS)) return null;
  for (const key of ENVELOPE_KEYS) {
    if (!isNumberOrNull(value[key])) return null;
  }
  return {
    ruHeight: value.ruHeight as number | null,
    widthMm: value.widthMm as number | null,
    depthMm: value.depthMm as number | null,
    weightKg: value.weightKg as number | null,
  };
}

function parseIndicative(value: unknown): EquipmentLineIndicative | null {
  if (!isRecord(value) || !hasExactKeys(value, INDICATIVE_KEYS)) return null;
  if (!isIntegerOrNull(value.unitPriceMinor) || !isStringOrNull(value.currency)) return null;
  return {
    unitPriceMinor: value.unitPriceMinor as number | null,
    currency: value.currency as string | null,
  };
}

function parseLine(value: unknown): EquipmentRfqLine | null {
  if (!isRecord(value) || !hasExactKeys(value, LINE_KEYS)) return null;
  const envelope = parseEnvelope(value.envelope);
  const indicative = parseIndicative(value.indicative);
  if (envelope === null || indicative === null) return null;
  if (!isPositiveInteger(value.lineNo) || !isPositiveInteger(value.quantity)) return null;
  if (typeof value.componentId !== "string" || typeof value.modelNumber !== "string") return null;
  if (!isStringOrNull(value.label)) return null;
  if (!isOneOf(COMPONENT_TYPES, value.componentType)) return null;
  if (!isOneOf(COMPONENT_REVIEW_STATUSES, value.reviewStatus)) return null;
  if (!isOneOf(EQUIPMENT_PROVENANCES, value.provenance)) return null;
  return {
    lineNo: value.lineNo,
    componentId: value.componentId,
    componentType: value.componentType,
    modelNumber: value.modelNumber,
    label: value.label,
    quantity: value.quantity,
    envelope,
    indicative,
    reviewStatus: value.reviewStatus,
    provenance: value.provenance,
  };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** Null on null input, non-JSON, a wrong version, or any field outside the closed shape. */
export function parseEquipmentRfqSourceData(json: string | null): EquipmentRfqSourceData | null {
  if (json === null) return null;
  const parsed = parseJson(json);
  if (!isRecord(parsed) || !hasExactKeys(parsed, SOURCE_KEYS)) return null;
  if (parsed.version !== EQUIPMENT_SOURCE_VERSION) return null;
  if (!isStringOrNull(parsed.projectId)) return null;
  if (!isNonEmptyString(parsed.sceneRackId) || !isNonEmptyString(parsed.profileId)) return null;
  if (!Array.isArray(parsed.lines)) return null;
  const lines: EquipmentRfqLine[] = [];
  const seen = new Set<number>();
  for (const rawLine of parsed.lines) {
    const line = parseLine(rawLine);
    if (line === null || seen.has(line.lineNo)) return null;
    seen.add(line.lineNo);
    lines.push(line);
  }
  return {
    version: EQUIPMENT_SOURCE_VERSION,
    projectId: parsed.projectId,
    sceneRackId: parsed.sceneRackId,
    profileId: parsed.profileId,
    lines,
  };
}
