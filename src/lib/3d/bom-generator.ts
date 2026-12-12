/**
 * BOM (Bill of Materials) generator — extracts material quantities
 * from 3D scene data for procurement workflows.
 *
 * Pure functions, no side effects, no API calls.
 */
import type {
  PositionedCabinet,
  SceneData,
} from "./spatial-bridge";
import {
  isChargerCabinet,
  selectRepresentativeCabinet,
} from "./representative-cabinet";
import { withBatteryBomLines } from "./bom-battery-in-cabinet";
import {
  bomBatteryModel,
  chargerProvenance,
  equipmentBom,
  formatDimsMm,
  type BomLineItem,
  type BomSummary,
} from "./bom-lines";

export { bomToCsv } from "./bom-lines";
export type { BomLineItem, BomSummary } from "./bom-lines";

/**
 * Extracts a BOM summary from SceneData.
 *
 * Groups identical cabinet models and aggregates battery/shelf counts.
 *
 * `weightPerBatteryKg` is the per-unit battery weight from the frozen
 * snapshot; cabinet/shelf weights have no data source and stay null.
 */
export function generateBom(
  scene: SceneData,
  weightPerBatteryKg?: number | null,
): BomSummary {
  const unitWeight = weightPerBatteryKg ?? null;
  if (scene.cabinets.length === 0) {
    return {
      lineItems: [],
      totalCabinets: 0,
      totalBatteries: 0,
      totalShelves: 0,
      totalFootprintM2: 0,
      totalWeightKg: null,
    };
  }

  // EBATT-306: DC scenes (dc-scene-bridge) get system-level line items — a
  // dc-system summary line (price on request when the bridge withheld it, A2)
  // plus one line per enclosure. Early return reads only the summary, never
  // cabinet data, keeping the cabinet/rack paths below byte-identical.
  const dc = scene.dcSystem;
  if (dc) {
    const price = dc.estimatedLandedCost === null || dc.landedCostCurrency === null
      ? null
      : `${dc.estimatedLandedCost.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${dc.landedCostCurrency} landed (INDICATIVE · ${dc.dataVintage}, ${dc.reviewStatus})`;
    const lineItems: BomLineItem[] = [
      {
        category: "dc-system",
        model: dc.genericSystemId,
        description: price === null
          ? `${dc.vendorDescription} DC system — price on request (${dc.dataVintage}, ${dc.reviewStatus})`
          : `${dc.vendorDescription} DC system — ${price}`,
        quantity: 1,
        dimensions: null,
        weightKg: null,
      },
      ...dc.enclosures.map((e): BomLineItem => ({
        category: e.role === "charger" ? "dc-charger" : "dc-battery-enclosure",
        model: dc.genericSystemId,
        description: e.description || (e.role === "charger" ? "Charger enclosure" : "Battery enclosure"),
        quantity: 1,
        dimensions: `${e.widthMm} × ${e.depthMm} × ${e.heightMm} mm`, // formatDimsMm W×D×H order
        weightKg: null, // dc_systems has no weight columns — never guess (§2.8)
      })),
    ];
    return {
      lineItems,
      totalCabinets: scene.cabinets.length,
      totalBatteries: 0,
      totalShelves: 0,
      totalFootprintM2: dc.enclosures.reduce((s, e) => s + (e.widthMm * e.depthMm) / 1_000_000, 0),
      totalWeightKg: null,
    };
  }

  // EBATT-597: an equipment scene carries a FOURTH summary, never `dcSystem` (ADR-014), so the
  // early return above is not taken. Its unit's `data` is a panel-seam pseudo-cabinet: the
  // cabinet/battery/shelf lines below would be fiction for it.
  const equipment = equipmentBom(scene);
  if (equipment) return withBatteryBomLines(equipment, scene); // EBATT-606: identity without batteries

  const cabinetCount = scene.cabinets.length;
  // EBATT-405: the representative BATTERY cabinet, not `cabinets[0]`. Since
  // `applyChargerEnvelope` slot 0 carries the vendor charger enclosure's dims
  // and an empty battery layout, reading it here would have the BOM assert a
  // cabinet size and battery module the design does not use. Falls back to
  // cabinets[0] only for a charger-only scene (which the envelope never
  // rewrites — see `applyChargerEnvelope`'s `< 2` guard).
  const ref = (selectRepresentativeCabinet(scene.cabinets) ?? scene.cabinets[0])
    .data;
  // Per-cabinet quantities describe battery cabinets, so they must exclude the
  // charger slot — but ONLY when that slot is a distinct vendor enclosure that
  // holds no batteries. The charger ROLE alone is not that signal:
  // `applyChargerRole` tags slot 0 on every cabinet-mode scene with the toggle
  // on, while `applyChargerEnvelope` is identity when no DC system resolves.
  // In that role-only scene slot 0 is still a byte-identical battery cabinet
  // holding ≈ placed/(N+1) batteries, and the optimizer was asked for that
  // extra rack (`chargerInclusiveCount`), so excluding it would under-order one
  // cabinet and its shelves. `scene.chargerEnvelope` is written by, and only
  // by, the same call that empties slot 0 (`applyChargerEnvelope`), so it — not
  // the role — is the honest gate. Contributes nothing for every scene without
  // an envelope, keeping today's output byte-identical.
  const isChargerEnclosure = (c: PositionedCabinet): boolean =>
    scene.chargerEnvelope != null && isChargerCabinet(c) && c.batteryCount === 0;
  const batteryCabinets = scene.cabinets.filter((c) => !isChargerEnclosure(c));
  const batteryCabinetCount =
    batteryCabinets.length > 0 ? batteryCabinets.length : cabinetCount;
  // Empty whenever the fallback above counted the charger as the battery
  // cabinet, so its floor area is never added twice.
  const chargerCabinets =
    batteryCabinets.length > 0 ? scene.cabinets.filter(isChargerEnclosure) : [];

  const cabinetType = ref.cabinet.cabinet_type || "Standard";
  const cabinetDims = formatDimsMm(
    ref.cabinet.width,
    ref.cabinet.depth,
    ref.cabinet.height,
  );

  const batteryName = bomBatteryModel(scene, ref.battery.name);
  const batteryDims = formatDimsMm(
    ref.battery.width,
    ref.battery.depth,
    ref.battery.height,
  );

  const totalBatteries = scene.cabinets.reduce(
    (sum, c) => sum + c.batteryCount,
    0,
  );

  const shelvesPerCabinet =
    ref.charger_cabinet.charger_cabinet_actual_battery_shelves;
  const totalShelves = shelvesPerCabinet * batteryCabinetCount;

  const footprintPerCabinet = ref.cabinet.width * ref.cabinet.depth;
  // Battery cabinets at the representative footprint, plus each charger slot's
  // own footprint — a charger enclosure still occupies floor, and after
  // EBATT-405 it occupies a different amount of it. The reduce contributes
  // exactly 0 when no cabinet carries the charger role, so a charger-free
  // scene keeps today's value bit-for-bit.
  const totalFootprintM2 =
    footprintPerCabinet * batteryCabinetCount +
    chargerCabinets.reduce(
      (sum, c) => sum + c.data.cabinet.width * c.data.cabinet.depth,
      0,
    );

  // EBATT-302: open-rack scenes (EBATT-301 bridge) get rack line items —
  // frame, battery, tier decks, seismic kit — with frame-inclusive totals.
  // Early return keeps the cabinet path below byte-identical.
  const rackUnit = scene.cabinets[0].rack;
  const rackCfg = scene.rackConfig;
  if (rackCfg && rackUnit) {
    const rackCount = scene.cabinets.length;
    const tierDecks = rackCfg.tierCount * rackCount;
    const frameWeight = rackCfg.frameWeightKg;
    const lineItems: BomLineItem[] = [
      {
        category: "frame",
        model: rackCfg.frameName,
        description: `Open-frame rack, ${rackCfg.tierCount}-tier`,
        quantity: rackCount,
        // Pseudo-template dims === frame outer dims (rack-scene-bridge.ts
        // L100–107), so the shared cabinetDims string is the frame's.
        dimensions: cabinetDims,
        weightKg: frameWeight,
      },
      {
        category: "battery",
        model: batteryName,
        description: "Battery module",
        quantity: totalBatteries,
        dimensions: batteryDims,
        weightKg: unitWeight,
      },
      {
        category: "shelf",
        model: "—",
        description: `Rack tier deck (${rackCfg.tierCount} per rack)`,
        quantity: tierDecks,
        dimensions: null,
        weightKg: null,
      },
      {
        category: "seismic-kit",
        model: rackCfg.seismicRating ?? "—",
        description: "Seismic anchor kit — anchorage design by others",
        quantity: rackCount,
        dimensions: null,
        weightKg: null,
      },
    ];
    const batteriesKg = unitWeight != null ? unitWeight * totalBatteries : null;
    const framesKg = frameWeight != null ? frameWeight * rackCount : null;
    return {
      lineItems,
      totalCabinets: rackCount,
      totalBatteries,
      totalShelves: tierDecks,
      totalFootprintM2,
      totalWeightKg:
        batteriesKg != null && framesKg != null
          ? batteriesKg + framesKg
          : (batteriesKg ?? framesKg),
    };
  }

  const lineItems: BomLineItem[] = [
    {
      category: "cabinet",
      model: cabinetType,
      description: "Battery cabinet/rack",
      // Battery cabinets only: this line carries the battery cabinet's model
      // and dims, so counting a distinct charger ENCLOSURE in it would order
      // one more battery cabinet than the design has. Equals `cabinetCount`
      // whenever the charger slot is still a battery-cabinet clone. The
      // enclosure gets its own additive line in Sprint 4; `totalCabinets`
      // below still reports every enclosure either way.
      quantity: batteryCabinetCount,
      dimensions: cabinetDims,
      weightKg: null,
    },
    {
      category: "battery",
      model: batteryName,
      description: "Battery module",
      quantity: totalBatteries,
      dimensions: batteryDims,
      weightKg: unitWeight,
    },
    {
      category: "shelf",
      model: "—",
      description: `Mounting shelf (${shelvesPerCabinet} per cabinet)`,
      quantity: totalShelves,
      dimensions: null,
      weightKg: null,
    },
  ];

  // EBATT-405 Sprint 4: the charger enclosure's own line, emitted ADDITIVELY —
  // the `scene.dcSystem` branch above is an early return that would delete every
  // battery/cabinet/shelf line, which is exactly why `applyChargerEnvelope`
  // writes the distinct `chargerEnvelope` summary instead (sector-wiring.ts).
  // Gated on a placed enclosure, not on the summary alone, so the quantity is
  // what the scene actually contains and never a claim the render does not make.
  const env = scene.chargerEnvelope;
  if (env && chargerCabinets.length > 0) {
    lineItems.push({
      category: "dc-charger",
      model: env.genericSystemId,
      description: `${env.description || "Charger enclosure"} — ${chargerProvenance(env)}`,
      quantity: chargerCabinets.length,
      // W × D × H, matching the DC branch's enclosure lines above.
      dimensions: `${env.widthMm} × ${env.depthMm} × ${env.heightMm} mm`,
      weightKg: null, // dc_systems has no weight columns — never guess (§2.8)
    });
  }

  return {
    lineItems,
    totalCabinets: cabinetCount,
    totalBatteries,
    totalShelves,
    totalFootprintM2,
    totalWeightKg: unitWeight != null ? unitWeight * totalBatteries : null,
  };
}
