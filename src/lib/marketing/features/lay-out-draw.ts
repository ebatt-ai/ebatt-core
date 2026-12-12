/** COPY §3 "Lay out and draw" (docs/features-page/COPY.md:79-85); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";

export const LAY_OUT_DRAW: readonly FeatureEntry[] = [
  {
    id: "rack-layout", name: "Rack and room layout", section: "layout",
    what: "Pick a cabinet, rectifier power, voltage and N+1. It chooses the shelf, counts the modules, places them in the rack, and offers ranked candidates.",
    limit: "Three cabinet sizes. Parts at 24 V and 48 V only, every one marked 'unreviewed'. No meters or MCCBs.",
    access: "open", action: "try", tryIt: { href: "/design-studio" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "room-3d", name: "3D room view", section: "layout",
    what: "Shows the room in 3D, with a first-person walk-through and a bill of materials underneath.",
    limit: "Clearances show as warnings against stated sources. The engineer decides.",
    access: "open", action: "try", tryIt: { href: "/design-studio" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "drawings", name: "Drawings and DXF", section: "layout",
    what: "Layout plan, elevations and a 3D snapshot as PDF sheets. The room plan as DXF. A single-line diagram from the sizing page.",
    limit: "DXF is AutoCAD R12, from a signed-in project.",
    access: "account", action: "try", tryIt: { href: "/projects" }, gate: null,
    checkedOn: "2026-12-08",
  },
];
