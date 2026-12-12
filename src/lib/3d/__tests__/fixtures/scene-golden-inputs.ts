/**
 * EBATT-565 (ADR-024) — the five fixed golden inputs and their canonical
 * `{scene, bom, drawingModel}` serialisation.
 *
 * Vitest-free on purpose: `scripts/verify-dsc-p3-scene-goldens.ts` imports this
 * module under `tsx` (RA-565c) and must reproduce the exact bytes the
 * `scene-golden.test.ts` byte gate compares. Values are copied (never imported —
 * they are module-private) from `scripts/verify-charger-envelope-runtime.ts`,
 * `rack-scene-bridge.test.ts` and `dc-scene-bridge.test.ts`.
 */
import { bridgeCandidateToScene, type SceneData } from "@/lib/3d/spatial-bridge";
import { bridgeRackCandidateToScene } from "@/lib/3d/rack-scene-bridge";
import { bridgeDcCandidateToScene } from "@/lib/3d/dc-scene-bridge";
import { generateBom, type BomSummary } from "@/lib/3d/bom-generator";
import { sceneToRoomPlan } from "@/lib/3d/scene-to-room-plan";
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { rackDrawingInputsFromScene, type RackDrawingInputs } from "@/lib/drawings/project-rack";
import type { RoomPlanInputs } from "@/lib/drawings/project-room-plan";
import { applyChargerEnvelope, applyChargerRole } from "@/app/room-layout-3d/sector-wiring";
import type { ChargerEnvelope } from "@/app/room-layout-3d/charger-envelope";
import { regenerateProfileWithCabinet, validateProfileAgainstRoom } from "@/lib/mechanical/room-handshake";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { MechanicalProfile } from "@/lib/mechanical/types";
import type { RoomAnalysis } from "../../../../../generated/types";

export const GOLDEN_INPUT_IDS = [
  "cabinet-charger-envelope",
  "cabinet-charger-clone",
  "rack",
  "dc",
  "mechanical-handshake",
] as const;
export type GoldenInputId = (typeof GOLDEN_INPUT_IDS)[number];

export interface GoldenEntry {
  scene: SceneData;
  bom: BomSummary;
  drawingModel: { roomPlan: RoomPlanInputs; rack: RackDrawingInputs | null };
}

/** Fixed BOM weight — exercises the weight lines deterministically. */
export const GOLDEN_WEIGHT_PER_BATTERY_KG = 25;
export const GOLDEN_CABINET: CabinetTemplate = {
  name: "Floor Standing Test", type: "floor_standing",
  width: 1000, height: 2000, depth: 600, wall_thickness: 2,
};
export const GOLDEN_BATTERY_MM = { width: 200, height: 200, depth: 200 };

export const ROOM = { length: 8, width: 6, height: 3 };
export const ROOM_ANALYSIS: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 200,
};
/** `resolveChargerEnvelope` output for the verify-charger-envelope-runtime.ts snapshot. */
export const ENVELOPE: ChargerEnvelope = {
  systemId: 12956, genericSystemId: "GEN-108V-750AH", heightMm: 2000, widthMm: 800, depthMm: 600,
  description: "Floor-standing - IP 42-44", vendorDescription: "Eaton", reviewStatus: "unreviewed",
  dataVintage: "2019-2020", estimatedLandedCost: 40425, landedCostCurrency: "AUD",
  pick: { slot: "cheapest", chosen: false },
};
/** EnerSys 3T2R open-frame seed shape (rack-scene-bridge.test.ts `frame`). */
export const RACK_FRAME: CabinetRow = {
  id: "cab-sub-enersys-rack-3t2r-seismic", name: "EnerSys 3-Tier 2-Row Seismic Battery Rack",
  category: "substation", width_mm: 2440, height_mm: 1600, depth_mm: 860, wall_thickness_mm: 0,
  door_type: "front_access", nema_rating: null, description: null, sort_order: 48,
  created_at: "2026-07-01T00:00:00Z", compartments: 1, divider_thickness_mm: 0, manufacturer_id: null,
  ip_rating: null, weight_capacity_per_shelf_kg: null, max_total_load_kg: 7500,
  internal_width_mm: null, internal_depth_mm: null, internal_height_mm: null, plinth_height_mm: 0,
  top_vent_height_mm: 0, electronics_height_mm: 0, door_config: "front_access",
  mounting_type: "floor_standing", is_open_frame: 1, tier_count: 3, tier_spacing_mm: 470,
  tier_depth_positions: "[2,2,2]", seismic_rating: "IEEE 693 Moderate", max_load_per_tier_kg: 1250,
  frame_material: "powder_coated_steel", frame_weight_kg: 178, review_status: "unreviewed",
};
/** perTierCapacity [10,10,10], racksNeeded 4 — the J1 fixture (110 × 25 kg batteries). */
export const RACK_CONFIG: RackConfigCandidate = {
  id: "rack-config-1", frameId: RACK_FRAME.id, frameName: RACK_FRAME.name, tierCount: 3,
  tierSpacingMm: 470, tierDepthPositions: [2, 2, 2], unitsAlongLength: 5, perTierCapacity: [10, 10, 10],
  rackCapacity: 30, racksNeeded: 4, totalCapacity: 120, unusedPositions: 10, perTierLoadKg: 250,
  totalWeightKg: 110 * 25 + 4 * 178, footprint: { rackWidthM: 2.44, rackDepthM: 0.86, totalAreaM2: 8.3936 },
  floorLoadingKgM2: 442.2, seismicRating: "IEEE 693 Moderate", reviewStatus: "unreviewed",
  scores: { footprint: 0.8, accessibility: 0.7, compliance: 1.0, seismic: 1.0, composite: 0.85 },
};
export const RACK_BATTERY_MM = { width: 210, height: 220, depth: 175 };
/** Row-12956 payload (dc-scene-bridge.test.ts `rec12956`, migration 0064). */
export const DC_REC: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198, batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44",
    chargerInputSupply: 3, chargerInputMcbPolesCount: 3, chargerInputMcbPolesRating: 40,
    vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037, totalPrice: 38500, currencyType: "AUD",
  },
  surplusChargingCapacity: 0.12, surplusBatteryCapacity: 0.08, typicalHeatLoadW: 1234,
  footprintSqMm: 1_800_000, genericSystemId: "GEN-108V-750AH", landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1.05, estimatedLandedCost: 40425, landedCostCurrency: "AUD",
  reviewStatus: "unreviewed", dataVintage: "2019-2020", priceIndicative: true,
};

export function candidate(
  id: string, count: number, widthM: number, depthM: number, pitchM = 1.5, perRow = count,
): LayoutCandidate {
  return {
    id, arrangement: "LINEAR",
    positions: Array.from({ length: count }, (_, i) => ({
      x: pitchM * ((i % perRow) + 1), y: 1.0 + 1.5 * Math.floor(i / perRow), z: 0,
      rackId: `rack-${i}`, rackIndex: i, rowIndex: Math.floor(i / perRow),
    })),
    rackCount: count, requestedCount: count, batteriesPerRow: count,
    scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
    effectiveRackWidth: widthM, effectiveRackDepth: depthM, violations: [], isValid: true,
  };
}

function project(scene: SceneData): GoldenEntry {
  return {
    scene,
    bom: generateBom(scene, GOLDEN_WEIGHT_PER_BATTERY_KG),
    drawingModel: { roomPlan: sceneToRoomPlan(scene), rack: rackDrawingInputsFromScene(scene) },
  };
}

/** Builds the five golden entries from the real producers (no mocks). */
export function buildSceneGoldens(): Record<GoldenInputId, GoldenEntry> {
  const inputs = { cabinetTemplate: GOLDEN_CABINET, battery: GOLDEN_BATTERY_MM };
  const tagged = applyChargerRole(
    bridgeCandidateToScene(candidate("golden-cabinet", 4, 1.0, 0.6), ROOM, GOLDEN_BATTERY_MM, 40, ROOM_ANALYSIS, GOLDEN_CABINET),
    true,
  );
  return {
    "cabinet-charger-envelope": project(applyChargerEnvelope(tagged, ENVELOPE, inputs)),
    "cabinet-charger-clone": project(applyChargerEnvelope(tagged, null, inputs)), // ADR-014 fallback: identity
    // EBATT-593 D13: two rows of two; the single 1.5 m-pitch row interpenetrated 0.94 m (spec §2.5).
    rack: project(bridgeRackCandidateToScene(candidate("golden-rack", 4, 2.44, 0.86, 2.6, 2), ROOM, RACK_BATTERY_MM, 110, ROOM_ANALYSIS, RACK_CONFIG, RACK_FRAME)),
    dc: project(bridgeDcCandidateToScene(candidate("golden-dc", 2, 1.8, 0.6), ROOM, DC_REC, ROOM_ANALYSIS)),
    "mechanical-handshake": project(mechanicalProfile().sceneData),
  };
}

/** The validated mechanical-handshake profile; its `sceneData` is the golden scene. */
export function mechanicalProfile(): MechanicalProfile & { sceneData: SceneData } {
  const profile = regenerateProfileWithCabinet("optimal", GOLDEN_CABINET, GOLDEN_BATTERY_MM, 40);
  validateProfileAgainstRoom(profile, {
    battery: GOLDEN_BATTERY_MM, room: { length: 12, width: 8, height: 3 },
    totalBatteryCount: 40, systemVoltage: 48,
  });
  if (profile.sceneData === null) {
    throw new Error("mechanical-handshake golden input is not room-compliant — widen the room");
  }
  return { ...profile, sceneData: profile.sceneData };
}

/** EBATT-619: each golden's source candidate (never serialised; scene-goldens.json is unchanged). */
export function goldenSourceCandidates(): Record<GoldenInputId, LayoutCandidate> {
  const cabinet = candidate("golden-cabinet", 4, 1.0, 0.6);
  const mech = mechanicalProfile().roomLayoutCandidate;
  if (!mech) throw new Error("mechanical-handshake golden has no candidate");
  return {
    "cabinet-charger-envelope": cabinet, "cabinet-charger-clone": cabinet,
    rack: candidate("golden-rack", 4, 2.44, 0.86, 2.6, 2), dc: candidate("golden-dc", 2, 1.8, 0.6),
    "mechanical-handshake": mech,
  };
}

/** layout-calculator.ts:198–199 stamps wall-clock time into every unit's
 *  `data.project`. It is the only volatile value on the golden path, so it is
 *  pinned here (and only here) to keep the byte gate deterministic. */
export const GOLDEN_VOLATILE_TIMESTAMP = "1970-01-01T00:00:00.000Z";
const VOLATILE_PROJECT_KEYS = new Set(["created", "edited"]);

/** Canonical golden serialisation: keys sorted recursively (spec D3). */
export function canonicalJson(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

function sortKeys(value: unknown, parentKey?: string): unknown {
  if (Array.isArray(value)) return value.map((v) => sortKeys(v));
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(obj).sort().map((k) => [
        k,
        parentKey === "project" && VOLATILE_PROJECT_KEYS.has(k) && typeof obj[k] === "string"
          ? GOLDEN_VOLATILE_TIMESTAMP
          : sortKeys(obj[k], k),
      ]),
    );
  }
  return value;
}
