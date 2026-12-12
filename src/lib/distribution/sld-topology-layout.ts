/**
 * DISTSWMODEL (EBATT-627): the N-string/N-bus single-line diagram of a distribution topology, laid out in model
 * mm as sheet-model primitives. Pure: types-only imports from ../drawings/sheet-model, no `@/` alias, no
 * `server-only`, so the drawing composer can pull it into client and Worker bundles alike.
 */
import type { Label, Point2, Polyline, Rect } from "../drawings/sheet-model";
import { DEVICE_KIND_LABELS, type DistributionTopology } from "./topology-schema";

/** Model mm (judgement, tuned for 6 pt renderer labels; the sheet is NTS). */
export const SLD_PITCH_MM = 250;
/** Model mm: the side of a device or string box. */
export const SLD_BOX_MM = 80;
/** Model mm, bottom to top. Changeover input rails use rail .. rail + 7 × 20 (≤ 4 changeovers × 2 inputs). */
export const SLD_LEVEL_Y = {
  string: 0, protection: 160, isolator: 290, bus: 420, tie: 460, rail: 480,
  device: 700, loadRail: 790, feeder: 880, load: 980,
} as const;
/** Model mm (judgement): wide enough for a box label to the right of a box. */
const MARGIN_MM = 150;

/** The SLD of one topology: model-space primitives the drawing composer places on a sheet. */
export interface TopologySldLayout {
  /** Model-space bbox with a label margin; the composer's fitToSheet frames it. */
  extentsMm: Rect;
  rects: Rect[];
  polylines: Polyline[];
  labels: Label[];
}

type Span = { x0: number; x1: number };

/** Step 1, columns. A source owns [x0, x1); its i-th string or feeder is centred at x0 + (i + 0.5) P. A bus spans
 *  max(1, its strings, LVD column + its feeders) plus one empty column (room for the bus-tie); then each
 *  changeover spans max(1, its feeders). */
function columnSpans(t: DistributionTopology): Map<string, Span> {
  const P = SLD_PITCH_MM;
  const feederCount = (id: string): number => t.feeders.filter((f) => f.from === id).length;
  const span = new Map<string, Span>();
  let col = 0;
  for (const b of t.buses) {
    const lvd = t.lvd?.bus === b.id ? 1 : 0;
    const n = Math.max(1, t.strings.filter((s) => s.bus === b.id).length, lvd + feederCount(b.id));
    span.set(b.id, { x0: col * P, x1: (col + n) * P });
    col += n + 1;
  }
  for (const c of t.changeovers) {
    const n = Math.max(1, feederCount(c.id));
    span.set(c.id, { x0: col * P, x1: (col + n) * P });
    col += n;
  }
  return span;
}

/** Step 6, extents: every corner, vertex and label anchor, plus a margin wide enough for a box label. */
function extentsOf(rects: Rect[], polylines: Polyline[], labels: Label[]): Rect {
  const xs = [...rects.flatMap((r) => [r.x, r.x + r.w]), ...polylines.flatMap((p) => p.points.map((q) => q.x)), ...labels.map((l) => l.at.x)];
  const ys = [...rects.flatMap((r) => [r.y, r.y + r.h]), ...polylines.flatMap((p) => p.points.map((q) => q.y)), ...labels.map((l) => l.at.y)];
  const x = Math.min(...xs) - MARGIN_MM, y = Math.min(...ys) - MARGIN_MM;
  return { x, y, w: Math.max(...xs) + MARGIN_MM - x, h: Math.max(...ys) + MARGIN_MM - y };
}

/**
 * Lays out a schema-valid topology as an SLD: strings hang below their bus bars, feeders rise above to their
 * load labels (through the LVD or a changeover where one feeds them), and the bus-tie bridges two bars.
 * Pure and deterministic: the same input yields deep-equal output, and the input is not mutated. Line
 * crossings carry no junction mark: connections are T-junctions, and rails that cross a riser are not connected.
 */
export function layoutTopologySld(t: DistributionTopology): TopologySldLayout {
  const Y = SLD_LEVEL_Y, H = SLD_BOX_MM / 2;
  const rects: Rect[] = [], polylines: Polyline[] = [], labels: Label[] = [];
  const wire = (...points: Point2[]): void => { polylines.push({ points }); };
  const box = (x: number, y: number, text: string): void => {
    rects.push({ x: x - H, y: y - H, w: 2 * H, h: 2 * H });
    labels.push({ at: { x: x + H + 20, y }, text });
  };
  const feedersOf = (id: string): DistributionTopology["feeders"] => t.feeders.filter((f) => f.from === id);
  const span = columnSpans(t);
  const centre = (id: string, i: number): number => span.get(id)!.x0 + (i + 0.5) * SLD_PITCH_MM;
  // 2. Feeders of one source rise from `fromY` to their load label.
  const feeders = (id: string, first: number, fromY: number): void => {
    feedersOf(id).forEach((f, i) => {
      const x = centre(id, first + i);
      wire({ x, y: fromY }, { x, y: Y.load - H });
      if (f.device) box(x, Y.feeder, `${f.id} ${DEVICE_KIND_LABELS[f.device.kind]}`);
      labels.push({ at: { x, y: Y.load }, text: `${f.id} ${f.load}`, anchor: "middle" });
    });
  };
  // A switching device (LVD or changeover) at (x, Y.device) feeds its feeders through a load rail.
  const switched = (id: string, x: number, first: number, text: string): void => {
    box(x, Y.device, text);
    const n = feedersOf(id).length;
    if (n === 0) return;
    wire({ x, y: Y.device + H }, { x, y: Y.loadRail }, { x: Math.max(x, centre(id, first + n - 1)), y: Y.loadRail });
    feeders(id, first, Y.loadRail);
  };
  // 3. Bus bars; strings hang below (string, protection, isolator in series up to the bar); feeders rise above,
  //    through the LVD when it is on this bus.
  for (const b of t.buses) {
    const { x0, x1 } = span.get(b.id)!;
    polylines.push({ points: [{ x: x0, y: Y.bus }, { x: x1, y: Y.bus }], style: { weight: "thick" } });
    labels.push({ at: { x: x0 + 10, y: Y.bus + 30 }, text: b.id });
    t.strings.filter((s) => s.bus === b.id).forEach((s, i) => {
      const x = centre(b.id, i);
      rects.push({ x: x - H, y: Y.string - H, w: 2 * H, h: 2 * H, style: { weight: "medium" } });
      labels.push({ at: { x, y: Y.string - H - 50 }, text: `${s.id} battery string`, anchor: "middle" });
      wire({ x, y: Y.string + H }, { x, y: Y.bus });
      if (s.protection) box(x, Y.protection, `${s.id} ${DEVICE_KIND_LABELS[s.protection.kind]}`);
      if (s.isolator) box(x, Y.isolator, `${s.id} ${DEVICE_KIND_LABELS.isolator}`);
    });
    if (t.lvd?.bus === b.id) {
      const x = centre(b.id, 0);
      wire({ x, y: Y.bus }, { x, y: Y.device - H });
      switched(b.id, x, 1, `${t.lvd.id} ${DEVICE_KIND_LABELS.lvd}`);
    } else feeders(b.id, 0, Y.bus);
  }
  // 4. Bus-tie between the facing ends of its two buses, on the tie rail; its label below the box.
  if (t.busTie) {
    const [a, b] = t.busTie.buses.map((id) => span.get(id)!).sort((p, q) => p.x0 - q.x0);
    const mid = (a.x1 + b.x0) / 2;
    wire({ x: a.x1, y: Y.bus }, { x: a.x1, y: Y.tie }, { x: b.x0, y: Y.tie }, { x: b.x0, y: Y.bus });
    rects.push({ x: mid - H, y: Y.tie - H, w: 2 * H, h: 2 * H });
    labels.push({ at: { x: mid, y: Y.tie - H - 20 }, text: `${t.busTie.id} ${DEVICE_KIND_LABELS.bus_tie}`, anchor: "middle" });
  }
  // 5. Changeovers: input k leaves its source bus 20 (j + 1) mm inside the bar's right end, runs on its own
  //    rail (the higher rail to the left input, so a changeover's two inputs never cross) and enters the box.
  t.changeovers.forEach((c, j) => {
    const x = centre(c.id, 0);
    c.sources.forEach((busId, k) => {
      const from = span.get(busId)!.x1 - 20 * (j + 1);
      const rail = Y.rail + 20 * (2 * j + (1 - k));
      const to = x + (k === 0 ? -H / 2 : H / 2);
      wire({ x: from, y: Y.bus }, { x: from, y: rail }, { x: to, y: rail }, { x: to, y: Y.device - H });
    });
    switched(c.id, x, 0, `${c.id} ${DEVICE_KIND_LABELS.changeover}`);
  });
  return { extentsMm: extentsOf(rects, polylines, labels), rects, polylines, labels };
}
