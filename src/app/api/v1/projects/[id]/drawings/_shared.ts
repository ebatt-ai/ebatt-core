/**
 * Shared compile-input contract for the Design Studio drawings routes
 * (EBATT-257 Sprint 1). The save route (`./route.ts`) and the side-effect-free
 * prepare route (`./prepare/route.ts`) both parse the SAME request body,
 * stamp doc numbers in the SAME order, and issue exactly the composed groups
 * that have sheets (`issuedDocOrder`, EBATT-758) — keeping this here is the single source
 * of truth for the compile inputs (a Next.js route module may not export
 * non-handler symbols, so this lives in a plain module beside the routes).
 */
import { z } from 'zod';
import { BatterySystemSchema } from '@/lib/3d/battery-system-schema';
import { doorSchema } from '@/lib/spatial/schemas';
import { CABINET_REVIEW_STATUSES } from '@/lib/cabinets/types';
import { COMPONENT_REVIEW_STATUSES, COMPONENT_TYPES } from '@/lib/components/types';
import type { DocType } from '@/lib/doc-register/types';
import type { ComposedDrawingSet } from '@/lib/drawings/sheet-composer';
import { distributionTopologySchema } from '@/lib/distribution/topology-schema';
import { isIssueDate } from '@/lib/drawings/issue-date';
import { clampPlanPortOffsets } from '@/lib/drawings/vent-port-clamp';

// --- Request body schema (mirrors ComposeDrawingSetInput minus `revisions`,
// which the route derives — §4 CompileDrawingsRequest). systemData reuses the
// canonical BatterySystemSchema (schema-first; no redefinition). Electrical
// fields are nullable + defaulted so an absent/narrowed-from-`unknown`
// ieee485Result degrades to "by vendor" downstream rather than 400ing (R3).
const planCabinetSchema = z
  .object({
    rackId: z.string(),
    role: z.enum(['battery', 'charger', 'equipment']),
    xM: z.number(),
    yM: z.number(),
    widthM: z.number(),
    depthM: z.number(),
    enclosedFront: z.object({ facing: z.enum(['+y', '+x']), depthM: z.number().positive().max(5) }).strict().optional(), // EBATT-632 (C3): omit-never-null
    // EBATT-767 (OD-3): the unit's front. Absent ⇒ '+y' downstream; `.optional()`, never `.nullable()`, so an
    // absent key leaves hashDrawingInputs invariant. Without this line the non-strict object STRIPS the key.
    front: z.enum(['+y', '+x']).optional(),
  })
  .refine((c) => c.front === undefined || c.enclosedFront === undefined || c.front === c.enclosedFront.facing, {
    message: 'front must equal enclosedFront.facing',
    path: ['front'],
  });

const planVentPortSchema = z.object({
  id: z.string(),
  wall: z.enum(['north', 'south', 'east', 'west']),
  offsetM: z.number(),
  type: z.enum(['inlet', 'outlet']),
  heightM: z.number().optional(),
  // EBATT-818 (L(b)): fan or natural opening. `.optional()`, never `.nullable()` — an absent key keeps
  // hashDrawingInputs invariant, and the room transform's clamp spread preserves it when present.
  airflow: z.enum(['natural', 'fan']).optional(),
});

export const roomSchema = z
  .object({
    roomLengthM: z.number(),
    roomWidthM: z.number(),
    cabinets: z.array(planCabinetSchema),
    ports: z.array(planVentPortSchema),
    // EBATT-800 (PRD S4-3, OD-2): the project's doors; absent or empty ⇒ none drawn. `.optional()`, never
    // `.nullable()`, and the shared doorSchema shape (wall, offset, width), so an absent key leaves
    // hashDrawingInputs invariant. A door that does not fit its wall is accepted here and skipped by the projection.
    doors: z.array(doorSchema).optional(),
    // EBATT-818 (L(b)): the stored corrected flow (m³/h), transport only. `.optional()`, never `.nullable()`:
    // an absent key leaves hashDrawingInputs invariant and the plan draws no flow label or dimension.
    ventilationFlowM3h: z.number().positive().max(1_000_000).optional(),
  })
  // EBATT-813 (D1): one boundary clamp for prepare, save and DXF. In-range ports keep their bytes,
  // so no drawing hash is re-pinned; an out-of-range offset is brought half a vent symbol inside
  // its wall end. `offsetM` stays `z.number()` — this changes the value, never the stored shape.
  .transform((room) => ({
    ...room,
    ports: clampPlanPortOffsets(room.ports, { length: room.roomLengthM, width: room.roomWidthM }),
  }));

const nullableNumber = z.number().nullable().default(null);
const nullableString = z.string().nullable().default(null);

const electricalSchema = z.object({
  systemVoltageV: nullableNumber,
  cellsInSeries: nullableNumber,
  designMargin: nullableNumber,
  agingFactor: nullableNumber,
  temperatureCorrection: nullableNumber,
  model: nullableString,
  manufacturer: nullableString,
  chemistry: nullableString,
  blockVoltageV: nullableNumber,
  cellCount: nullableNumber,
  capacityAh: nullableNumber,
  weightKg: nullableNumber,
  seriesGroups: nullableNumber,
  parallelGroups: nullableNumber,
  quantity: nullableNumber,
  // EBATT-441. `.optional()` and deliberately NOT `.nullable()`/`.default(null)`:
  // an absent key leaves `hashDrawingInputs` invariant, a present null rotates
  // every existing project's drawing-set hash. Mirrors rackSchema (:67-88).
  // electricalSchema is a plain z.object (no .passthrough()), so without this
  // field the key is SILENTLY STRIPPED at the boundary and the rows stay blank.
  voltageWindow: z
    .object({
      eodvVpc: z.number().positive(),
      equalizeVpc: z.number().positive().nullable(),
      cells: z.number().int().positive(),
    })
    .optional(),
});

// Mirrors RackDrawingInputs (src/lib/drawings/project-rack.ts) — the
// roomSchema/electricalSchema precedent. OPTIONAL on the request: absent in
// cabinet mode, never null (hash invariant, spec EBATT-302 §4.6).
const rackSchema = z.object({
  frameName: z.string().min(1).max(200),
  frameWidthMm: z.number().positive(),
  frameHeightMm: z.number().positive(),
  frameDepthMm: z.number().positive(),
  tierCount: z.number().int().min(1).max(10),
  tierSpacingMm: z.number().positive(),
  tierDeckElevationsMm: z.array(z.number().nonnegative()).max(10),
  tierDepthPositions: z.array(z.number().int().min(1).max(2)).max(10),
  perTierBatteryCounts: z.array(z.number().int().nonnegative()).max(10),
  unitsAlongLength: z.number().int().min(1).max(500),
  batteryMm: z.object({
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
    depthMm: z.number().positive(),
  }),
  rackCount: z.number().int().min(1).max(500),
  seismicRating: z.string().max(100).nullable(),
  frameWeightKg: z.number().positive().nullable(),
  floorLoadingKgM2: z.number().positive().nullable(),
  reviewStatus: z.enum(CABINET_REVIEW_STATUSES),
});

// Mirrors EquipmentDrawingInputs (src/lib/drawings/project-equipment-rack.ts), the rackSchema
// precedent. OPTIONAL, never nullable: absent for every non-equipment design (hash invariant).
// The bounds cap the projection's work on WIRE data: projectEquipmentRack emits
// O(usableRu + Σ moduleSlots) entities on the side-effect-free prepare route.
const equipmentSlotSchema = z.object({
  startRu: z.number().int().min(1).max(60),
  ruHeight: z.number().int().min(1).max(60),
  componentType: z.enum(COMPONENT_TYPES),
  label: z.string().min(1).max(200),
  modelNumber: z.string().min(1).max(120),
  moduleSlots: z.number().int().min(1).max(24).optional(),
  modulesFitted: z.number().int().min(0).max(24).optional(),
  reviewStatus: z.enum(COMPONENT_REVIEW_STATUSES),
});

const equipmentSchema = z.object({
  profileName: z.string().min(1).max(200),
  widthMm: z.number().positive().max(2000),
  heightMm: z.number().positive().max(3000),
  plinthMm: z.number().nonnegative().max(3000),
  wallMounted: z.boolean(),
  usableRu: z.number().int().min(1).max(60),
  freeRu: z.number().int().min(0).max(60),
  slots: z.array(equipmentSlotSchema).max(60),
  reviewStatus: z.enum(COMPONENT_REVIEW_STATUSES),
  // EBATT-606: the projection draws at most 60 × (1 + 20) tier rects from these bounds.
  batteryTiers: z.object({
    blockWidthMm: z.number().positive().max(2000),
    blockHeightMm: z.number().positive().max(2000),
    gapMm: z.number().nonnegative().max(500),
    shelfMm: z.number().nonnegative().max(100),
    tierPitchMm: z.number().positive().max(3000),
    blocksAcross: z.number().int().min(1).max(20),
    perTier: z.array(z.number().int().min(1).max(400)).min(1).max(60),
  }).optional(), // OPTIONAL, not nullable — absent unless batteries sit in the cabinet
});

/** The 400 issue message for an issueDate that is not a calendar date (EBATT-755). */
export const ISSUE_DATE_MESSAGE = 'issueDate must be a calendar date YYYY-MM-DD';

export const requestSchema = z.object({
  systemData: BatterySystemSchema,
  room: roomSchema,
  electrical: electricalSchema,
  // EBATT-755 (DL-3, OD-4): the generating user's calendar date, YYYY-MM-DD. A datetime is a 400 here,
  // never a raw timestamp in the title block.
  issueDate: z.string().refine(isIssueDate, { message: ISSUE_DATE_MESSAGE }),
  rack: rackSchema.optional(), // OPTIONAL, not nullable — absent in cabinet mode
  equipment: equipmentSchema.optional(), // OPTIONAL, not nullable — absent unless an equipment design
  distribution: distributionTopologySchema.optional(), // EBATT-627 DP5: OPTIONAL, not nullable — absent unless a topology
});

/** The three Design Studio register document types. */
export type DrawingDocType = Extract<DocType, 'FLOOR' | 'ELEVATION_2D' | 'FLOOR3D'>;

export interface DocOrderEntry {
  docType: DrawingDocType;
  titleLabel: string;
  /** The ComposedDrawingSet group that holds this document's sheets. */
  group: keyof ComposedDrawingSet;
}

/** The three register documents, in deterministic save order. */
export const DOC_ORDER: ReadonlyArray<DocOrderEntry> = [
  { docType: 'FLOOR', titleLabel: 'Layout Plan', group: 'floor' },
  { docType: 'ELEVATION_2D', titleLabel: 'Elevations', group: 'elevation' },
  { docType: 'FLOOR3D', titleLabel: '3D Snapshot', group: 'floor3d' },
];

/**
 * EBATT-758 (DL-7): the documents this composed set issues, in DOC_ORDER. A group with no sheets is no
 * document: prepare peeks no number for it and the save route files nothing for it.
 */
export function issuedDocOrder(composed: ComposedDrawingSet): ReadonlyArray<DocOrderEntry> {
  return DOC_ORDER.filter(({ group }) => composed[group].length > 0);
}
