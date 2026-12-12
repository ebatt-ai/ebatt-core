/**
 * DISTSWMODEL (EBATT-627): the topology's devices as schedule rows and studio BOM lines. Ratings are printed
 * exactly as entered, never computed (spec §2.2). Pure; relative imports only, so it runs in client and
 * Worker bundles alike. `BomLineItem` is imported type-only: bom-lines.ts has runtime imports.
 */
import type { BomLineItem } from "../3d/bom-lines";
import { DEVICE_KIND_LABELS, type DistributionDevice, type DistributionTopology } from "./topology-schema";

/** Printed on S-03; DISTSWUI shows it with the BOM lines. It promises no check (Claim ↔ Effect). */
export const RATINGS_AS_ENTERED_NOTE =
  "Device ratings are shown as entered: a design aid. Verify each one against the vendor datasheet and the applicable standard. No rating on this sheet is calculated.";

/** One entered device with its drawing tag and a plain-words location. */
export interface TopologyDevice { ref: string; location: string; device: DistributionDevice }

/** Strings (isolator, then protection), bus-tie, LVD, changeovers, feeders: the SLD's reading order. */
export function topologyDevices(t: DistributionTopology): TopologyDevice[] {
  const out: TopologyDevice[] = [];
  for (const s of t.strings) {
    for (const d of [s.isolator, s.protection]) if (d) out.push({ ref: s.id, location: `String ${s.id} on bus ${s.bus}`, device: d });
  }
  if (t.busTie) out.push({ ref: t.busTie.id, location: `Between bus ${t.busTie.buses[0]} and bus ${t.busTie.buses[1]}`, device: t.busTie.device });
  if (t.lvd) out.push({ ref: t.lvd.id, location: `Load side of bus ${t.lvd.bus}`, device: t.lvd.device });
  for (const c of t.changeovers) out.push({ ref: c.id, location: `Between bus ${c.sources[0]} and bus ${c.sources[1]}`, device: c.device });
  for (const f of t.feeders) if (f.device) out.push({ ref: f.id, location: `Feeder ${f.from} to ${f.load}`, device: f.device });
  return out;
}

/** The ratings exactly as entered; "not entered" when there are none. Never derives one value from another. */
export function ratingsAsEntered(d: DistributionDevice): string {
  const parts = [
    d.current_a !== undefined ? `${d.current_a} A` : null,
    d.voltage_dc !== undefined ? `${d.voltage_dc} V DC` : null,
    d.breaking_capacity_ka !== undefined ? `${d.breaking_capacity_ka} kA breaking capacity` : null,
    d.poles !== undefined ? `${d.poles}-pole` : null,
    d.trip_characteristic ?? null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(" · ") : "not entered";
}

/** "<manufacturer> <model>" when a manufacturer is entered, otherwise the model alone. */
export function deviceModel(d: DistributionDevice): string {
  return d.manufacturer !== undefined ? `${d.manufacturer} ${d.model}` : d.model;
}

/** One studio BOM line per device. "equipment-component" is the existing category whose panel label is
 *  "Equipment" (BomPanel.tsx:28); bom-lines.ts is not edited. No dimensions or weight: none are entered. */
export function distributionBomLines(t: DistributionTopology): BomLineItem[] {
  return topologyDevices(t).map(({ ref, device: d }) => ({
    category: "equipment-component",
    model: deviceModel(d),
    description: `${ref} ${DEVICE_KIND_LABELS[d.kind]}: ${ratingsAsEntered(d)} (as entered; verify)`,
    quantity: 1,
    dimensions: null,
    weightKg: null,
  }));
}
