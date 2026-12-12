/**
 * DISTSWEDIT (EBATT-633): the SVG preview model of a topology's single-line diagram. It maps layoutTopologySld's
 * primitives one to one, with y flipped (the layout is model mm y-up, SVG is y-down), and gives each bus, string
 * and device label its test id. No text is added. Pure; relative imports only, so the S6 probe loads it under
 * `npx tsx` (the topology-schema.ts rule).
 */
import type { LineStyle } from "../drawings/sheet-model";
import { layoutTopologySld, SLD_LEVEL_Y } from "./sld-topology-layout";
import { topologyDevices } from "./topology-bom";
import { DEVICE_KIND_LABELS, distributionTopologySchema, type DistributionTopology } from "./topology-schema";

/** Every DISTSWEDIT test id starts with "dist-" (RA-633a: the SSR page carries none). */
export const SLD_TEST_ID = {
  svg: "dist-sld-preview", bus: "dist-sld-bus-", string: "dist-sld-string-", device: "dist-sld-device-",
} as const;
/** A layout rect in SVG coordinates (y-down), with its stroke width in model mm. */
export interface PreviewRect { x: number; y: number; width: number; height: number; stroke: number }
/** A layout polyline as an SVG `points` string (y-down), with its stroke width in model mm. */
export interface PreviewPolyline { points: string; stroke: number }
/** A layout label in SVG coordinates; `testId` only on a bus, string or device label. */
export interface PreviewLabel { x: number; y: number; text: string; anchor: "start" | "middle" | "end"; testId?: string }
/** The whole preview: viewBox and drawn size in model mm, and the primitives in layout order. */
export interface SldPreviewModel {
  viewBox: string; widthMm: number; heightMm: number;
  rects: PreviewRect[]; polylines: PreviewPolyline[]; labels: PreviewLabel[];
}

/** (judgement J9) SVG stroke width in model mm per sheet-model weight; the layout sets no dash. */
const STROKE_MM: Record<NonNullable<LineStyle["weight"]>, number> = { thin: 3, medium: 6, thick: 12 };

/** The label text the layout prints for each bus, string and device → its test id. */
export function sldElementTestIds(t: DistributionTopology): Map<string, string> {
  const ids = new Map<string, string>();
  for (const b of t.buses) ids.set(b.id, `${SLD_TEST_ID.bus}${b.id}`);                                  // :101
  for (const s of t.strings) ids.set(`${s.id} battery string`, `${SLD_TEST_ID.string}${s.id}`);         // :105
  for (const { ref, device } of topologyDevices(t)) {                                                   // :72-75, :122
    ids.set(`${ref} ${DEVICE_KIND_LABELS[device.kind]}`, `${SLD_TEST_ID.device}${ref}-${device.kind}`);
  }
  return ids;
}

/** null when `t` fails the schema (layoutTopologySld takes a schema-valid topology only). */
export function sldPreviewModel(t: DistributionTopology): SldPreviewModel | null {
  const parsed = distributionTopologySchema.safeParse(t);
  if (!parsed.success) return null;
  const { extentsMm: e, rects, polylines, labels } = layoutTopologySld(parsed.data);
  const ids = sldElementTestIds(parsed.data);
  const stroke = (s?: LineStyle): number => STROKE_MM[s?.weight ?? "thin"];
  return {
    viewBox: `${e.x} ${-(e.y + e.h)} ${e.w} ${e.h}`, widthMm: e.w, heightMm: e.h,          // y-up → y-down
    rects: rects.map((r) => ({ x: r.x, y: -(r.y + r.h), width: r.w, height: r.h, stroke: stroke(r.style) })),
    polylines: polylines.map((p) => ({ points: p.points.map((q) => `${q.x},${-q.y}`).join(" "), stroke: stroke(p.style) })),
    labels: labels.map((l) => {
      // A feeder's load label (at SLD_LEVEL_Y.load, :85) may repeat its device's text: it is not an element.
      const testId = l.at.y === SLD_LEVEL_Y.load ? undefined : ids.get(l.text);
      if (testId) ids.delete(l.text);                                   // each id at most once
      return { x: l.at.x, y: -l.at.y, text: l.text, anchor: l.anchor ?? "start", ...(testId ? { testId } : {}) };
    }),
  };
}
