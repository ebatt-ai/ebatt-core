/**
 * EBATT-BUGFIX-1530 (#1530): the "Batteries in this cabinet" inputs behind an equipment-mode
 * save (EquipmentFormState.batteriesInCabinet/.batteryChemistry plus the six top-level
 * FormState battery fields inCabinetBatteryInputs reads). Present ⇔ ticked: the block is never
 * stored when unticked, and never as false. A null chemistry or weight means unknown.
 */
import { z } from 'zod';
import { BATTERY_CHEMISTRIES } from '@/lib/batteries/schemas';
import { MAX_DESIGN_BATTERY_COUNT } from '@/lib/spatial/constants';

/** mm. The largest existing battery-dimension bound: rackOptimizeInputSchema battery
 *  widthMm/depthMm .max(2000) (rack-config-schemas.ts) and spatial-tools.ts. */
export const STUDIO_BATTERY_MAX_DIMENSION_MM = 2000;
/** kg. rackOptimizeInputSchema battery weightKg .max(1000) (rack-config-schemas.ts). */
export const STUDIO_BATTERY_MAX_WEIGHT_KG = 1000;
/** V per block. Judgement, no repo precedent: 1500 V DC is the IEC 60364 low-voltage DC ceiling. */
export const STUDIO_BATTERY_MAX_NOMINAL_V = 1500;

const batteryDimensionMm = z.number().positive().max(STUDIO_BATTERY_MAX_DIMENSION_MM);

/** ENCLUI (EBATT-624): present iff "Separate enclosed cabinets" is chosen. Absent ⇒ in this cabinet, so every
 *  earlier save parses and redraws as before. The cabinet itself is the top-level cabinet-mode selection (DP1).
 *  count null ⇒ the fit (DP5). */
export const studioSeparateEnclosuresSchema = z.object({
  count: z.number().int().min(1).max(MAX_DESIGN_BATTERY_COUNT).nullable(),
}).strict();

/** Key order is the stored order (zod output follows the shape); RA-1530a compares bytes.
 *  ENCLRACK (EBATT-626): `separateRacks` is present (true) iff "Separate open racks" is chosen, never false. The family
 *  and seismic class are the top-level rackFrameId / seismicRequirement (DP-R1); the count is the rack engine's (DP-R2).
 *  It excludes `separateEnclosures`: one Battery enclosure choice per save.
 *  BATTID (#1120): `batteryId`/`model`/`manufacturer` last, omitted when unset. */
export const studioBatteriesInCabinetSchema = z.object({
  chemistry: z.enum(BATTERY_CHEMISTRIES).nullable(),
  widthMm: batteryDimensionMm,
  depthMm: batteryDimensionMm,
  heightMm: batteryDimensionMm,
  count: z.number().int().min(1).max(MAX_DESIGN_BATTERY_COUNT),
  nominalVoltageV: z.number().positive().max(STUDIO_BATTERY_MAX_NOMINAL_V),
  weightKg: z.number().positive().max(STUDIO_BATTERY_MAX_WEIGHT_KG).nullable(),
  separateEnclosures: studioSeparateEnclosuresSchema.optional(), // last: zod output follows the shape (RA-1530a bytes)
  separateRacks: z.literal(true).optional(), // ENCLRACK: after separateEnclosures, so earlier saves keep their bytes
  // BATTID (D3, #1120): the battery identity, last and omitted when unset (never null), so earlier saves keep their
  // bytes. Unbounded like batterySnapshotSchema (schemas.ts:84-87): a bound would turn one long name into a null selection.
  batteryId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  manufacturer: z.string().min(1).optional(),
}).strict().refine((b) => !(b.separateEnclosures && b.separateRacks), {
  path: ["separateRacks"], message: "separateRacks and separateEnclosures are exclusive",
});

export type StudioBatteriesInCabinet = z.infer<typeof studioBatteriesInCabinetSchema>;
