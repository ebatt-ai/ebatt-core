// project-room-plan.ts — EBATT-252 Sprint 3
// Pure GA (general-arrangement) plan composer: projects room dimensions +
// cabinet/charger placements + vent ports into a single geometry-only
// `DrawingView` (model space = mm, y-up, datum = front-left corner) plus an
// equipment schedule. `viewport`/`scaleDenominator` are left ABSENT — the
// Sprint-5 composer applies `fitToSheet`. No `Date.now()` / `Math.random()`.
// EBATT-632: a cabinet keyed enclosedFront hatches its front working space only.
// EBATT-749: vent labels placed clear of their symbols; DOOR label inside the swing (plan-labels.ts).
// EBATT-750: vent symbols carry their wall's inward normal; vent-symbol.ts draws the triangle from it.
// EBATT-751: the bbox holds every vent triangle (chains stack from it, DF-1).
// EBATT-761: vent labels clear equipment, tags, labels and vent symbols; a VENT leader when displaced (vent-label-clear.ts).
// EBATT-BUGFIX-2373: input y runs north → south; cabinets, tags, hatches and y ticks are mirrored into the drawing frame (+y north).
// EBATT-767: the open-rule working space follows PlanCabinet.front (clearance-region.ts).
// EBATT-780 (OD-4): a hatch is the zone clipped to the room less every footprint (clearance-region.ts, rect-difference.ts); the bbox grows by what is emitted.
// EBATT-800 (OD-2, S4-3): no invented door; one leaf, swing and DOOR label per door the project carries (door-geometry.ts).
import { clearanceHatchRects, footprintMm } from './clearance-region';
import { buildDimensionChains, type DimAxisSpec } from './dimensioning';
import { doorGeometryMm, type PlanDoor } from './door-geometry';
import { clearVentLabel, ventLabelObstacles } from './vent-label-clear';
import { ventTriangleMm, WALL_INWARD_NORMAL } from './vent-symbol';
import { ventPortDrawingText } from '@/lib/ventilation/vent-port-labels';
import { ventDimensionMarks } from './vent-dimension-marks';
import type {
  DimLine,
  DrawingSymbol,
  DrawingView,
  Hatch,
  Label,
  Point2,
  Polyline,
  Rect,
  SheetTableRow,
} from './sheet-model';

// --- Input types (spec §4; defined here as the single source of truth — the
// Sprint-5 sheet-composer imports them from this module rather than redefining).
export interface PlanCabinet {
  rackId: string;
  /** EBATT-599: `equipment` = an equipment rack unit (tag `EQ<n>`, sorted after batteries). */
  role: 'battery' | 'charger' | 'equipment';
  /** Footprint corner nearest the west and north walls, in the input frame (see `RoomPlanInputs`). */
  xM: number;
  yM: number;
  widthM: number;
  depthM: number;
  /** EBATT-632 (C3): present iff the unit was placed under the enclosed cabinet rule (ADR-043): its front faces +y or +x
   *  and depthM is its front working-space depth (m). The hatch is then the front working space only. Omit-never-null.
   *  `+y` is the input frame's +y: towards the south wall, the 3D +z front (EBATT-BUGFIX-2373). */
  enclosedFront?: { facing: '+y' | '+x'; depthM: number };
  /** EBATT-767 (OD-3): the unit's front in the input frame: '+y' (rotation 0, towards the south wall) or '+x' (a
   *  quarter turn). Absent ⇒ '+y' (requests built before EBATT-767). Omit-never-null. When enclosedFront is present
   *  the two agree (roomSchema refuses a mismatch). The open-rule hatch puts its working space on this side. */
  front?: '+y' | '+x';
}
export interface PlanVentPort {
  id: string;
  wall: 'north' | 'south' | 'east' | 'west';
  offsetM: number;
  type: 'inlet' | 'outlet';
  heightM?: number;
  /** EBATT-818: fan or natural opening. Absent on every stored port; absent ⇒ today's label text. */
  airflow?: 'natural' | 'fan';
}
/**
 * GA-plan input, in metres, corner origin: x from the west wall eastwards, y from the **north** wall southwards
 * (the frame of `sceneToRoomPlan`, `floor-tint.ts` and `frontBand`). `projectRoomPlan` draws it mirrored in y,
 * north up: the south wall is drawn at y = 0 and the north wall at y = W, the frame `portPoint` uses
 * (EBATT-BUGFIX-2373).
 */
export interface RoomPlanInputs {
  roomLengthM: number;
  roomWidthM: number;
  cabinets: PlanCabinet[];
  ports: PlanVentPort[];
  /** EBATT-800 (PRD S4-3, OD-2): the project's doors. Absent or empty ⇒ no door is drawn (the invented 900 mm
   *  corner door is gone). Omit-never-null: an empty list is omitted by sceneToRoomPlan, so an absent-key request
   *  keeps its drawing hash. */
  doors?: PlanDoor[];
  /** EBATT-818: the stored corrected ventilation flow (m³/h). Absent ⇒ no flow label/dimension (hash unchanged). */
  ventilationFlowM3h?: number;
}

export type { PlanDoor };

/** DXF/exporter layer names for the GA plan view (EBATT-312). */
export const ROOM_PLAN_LAYERS = {
  room: 'ROOM',
  equipment: 'EQUIPMENT',
  clearance: 'CLEARANCE',
  dim: 'DIM',
  vent: 'VENT',
} as const;
export type RoomPlanLayer = (typeof ROOM_PLAN_LAYERS)[keyof typeof ROOM_PLAN_LAYERS];

const M_TO_MM = 1000;
const HATCH_SPACING_MM = 50;

/** Sort rank, schedule tag prefix and schedule Type label per cabinet role (EBATT-599). */
const ROLE_ORDER: Readonly<Record<PlanCabinet['role'], number>> = { charger: 0, battery: 1, equipment: 2 };
const ROLE_TAG: Readonly<Record<PlanCabinet['role'], string>> = { charger: 'CH', battery: 'C', equipment: 'EQ' };
const ROLE_LABEL: Readonly<Record<PlanCabinet['role'], string>> = {
  charger: 'Charger',
  battery: 'Battery',
  equipment: 'Equipment rack',
};

interface TaggedCabinet extends PlanCabinet {
  tag: string;
}

/** Determinism-pinned ordering: charger, then battery, then equipment (EBATT-599); rackId within a role.
 *  For charger/battery-only input this is the previous comparator exactly (byte-identity pinned by
 *  `PRE_CHANGE_COMPOSE_SHA256` in sheet-composer.test.ts): sort consumes only the comparator's sign. */
function tagCabinets(cabinets: PlanCabinet[]): TaggedCabinet[] {
  const ordered = [...cabinets].sort(
    (a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.rackId.localeCompare(b.rackId)
  );
  const counts: Record<PlanCabinet['role'], number> = { charger: 0, battery: 0, equipment: 0 };
  return ordered.map((cab) => ({ ...cab, tag: `${ROLE_TAG[cab.role]}${++counts[cab.role]}` }));
}

/** Wall point for a vent port: N/S walls run along X, E/W walls run along Y. */
function portPoint(port: PlanVentPort, roomLenMm: number, roomWidMm: number): Point2 {
  const off = port.offsetM * M_TO_MM;
  switch (port.wall) {
    case 'south':
      return { x: off, y: 0 };
    case 'north':
      return { x: off, y: roomWidMm };
    case 'west':
      return { x: 0, y: off };
    case 'east':
      return { x: roomLenMm, y: off };
  }
}

export function projectRoomPlan(input: RoomPlanInputs): {
  view: DrawingView;
  schedule: SheetTableRow[];
} {
  const roomLenMm = input.roomLengthM * M_TO_MM;
  const roomWidMm = input.roomWidthM * M_TO_MM;

  const rects: Rect[] = [{ x: 0, y: 0, w: roomLenMm, h: roomWidMm, layer: ROOM_PLAN_LAYERS.room }];
  const hatches: Hatch[] = [];
  const labels: Label[] = [];
  const symbols: DrawingSymbol[] = [];
  const polylines: Polyline[] = [];

  // Datum corner mark (front-left).
  symbols.push({ at: { x: 0, y: 0 }, kind: 'datum', layer: ROOM_PLAN_LAYERS.room });

  const tagged = tagCabinets(input.cabinets);

  // bbox accumulator seeded with the room outline.
  let minX = 0;
  let minY = 0;
  let maxX = roomLenMm;
  let maxY = roomWidMm;

  // Input y runs north → south (sceneToRoomPlan); the sheet draws +y north, so mirror cabinet geometry (#2373).
  const mirrorY = (r: Rect): Rect => ({ ...r, y: roomWidMm - r.y - r.h });
  const footprints = tagged.map(footprintMm); // input frame, tag order (EBATT-780)
  for (const cab of tagged) {
    const x = cab.xM * M_TO_MM;
    const w = cab.widthM * M_TO_MM;
    const d = cab.depthM * M_TO_MM;
    const y = roomWidMm - cab.yM * M_TO_MM - d; // footprint + tag centre in the drawing frame

    // Footprint + centre tag label.
    rects.push({ x, y, w, h: d, layer: ROOM_PLAN_LAYERS.equipment });
    labels.push({ at: { x: x + w / 2, y: y + d / 2 }, text: cab.tag, anchor: 'middle', layer: ROOM_PLAN_LAYERS.equipment });

    // Clearance hatches (EBATT-780, OD-4): the zone clipped to the room, less every footprint (clearance-region.ts),
    // one Hatch per remaining rectangle, mirrored into the drawing frame (#2373). The bbox grows by what is emitted.
    for (const piece of clearanceHatchRects(input, cab, footprints)) {
      const region: Rect = mirrorY(piece);
      hatches.push({ region, pattern: 'diagonal', spacingMm: HATCH_SPACING_MM, layer: ROOM_PLAN_LAYERS.clearance });
      minX = Math.min(minX, region.x);
      minY = Math.min(minY, region.y);
      maxX = Math.max(maxX, region.x + region.w);
      maxY = Math.max(maxY, region.y + region.h);
    }
  }

  // Setting-out + aisle/wall-clearance dimension chains. Ticks are the datum edge, each footprint near
  // edge, and the room extent; startTier:1 appends an overall span one tier above the highest feature
  // tier (2 or 3) when the axis has ≥ 2 feature spans: an axis with no cabinet off the datum has one
  // span and no overall (EBATT-756). buildDimensionChains sorts + dedups via promotion.
  // EBATT-BUGFIX-2373: a y tick is each footprint's input-frame near edge reflected into the drawing frame (the face
  // nearest the north wall), so a chain keeps its span values in reverse order and a wall offset stays dimensioned.
  const xTicks = uniqSorted([0, roomLenMm, ...tagged.map((c) => c.xM * M_TO_MM)]);
  const yTicks = uniqSorted([0, roomWidMm, ...tagged.map((c) => roomWidMm - c.yM * M_TO_MM)]);
  const specs: DimAxisSpec[] = [];
  if (xTicks.length >= 2) {
    specs.push({
      axis: 'horizontal',
      baselineMm: 0,
      alongMm: 0,
      ticks: xTicks.map((posMm) => ({ posMm })),
      startTier: 1,
    });
  }
  if (yTicks.length >= 2) {
    specs.push({
      axis: 'vertical',
      baselineMm: 0,
      alongMm: 0,
      ticks: yTicks.map((posMm) => ({ posMm })),
      startTier: 1,
    });
  }
  // Layer mapped at the call site — buildDimensionChains stays exporter-agnostic.
  const dimLines: DimLine[] = buildDimensionChains(specs).map((d) => ({ ...d, layer: ROOM_PLAN_LAYERS.dim }));

  // Door symbols (EBATT-800, PRD S4-3, OD-2): one leaf, swing and DOOR label per door the project carries, on its
  // wall and hinged inside the room (door-geometry.ts). A door that does not fit its wall is not drawn. No doors ⇒
  // no door entity; the invented corner door is gone.
  for (const door of input.doors ?? []) {
    const g = doorGeometryMm(door, roomLenMm, roomWidMm);
    if (!g) continue;
    polylines.push({ points: g.leaf, style: { weight: 'medium' }, layer: ROOM_PLAN_LAYERS.room });
    polylines.push({ points: g.swing, style: { weight: 'thin', dash: 'dashed' }, layer: ROOM_PLAN_LAYERS.room });
    labels.push({ at: g.labelAt, text: 'DOOR', anchor: 'middle', layer: ROOM_PLAN_LAYERS.room });
  }

  // Vent glyphs V1..Vn — one DrawingSymbol per port + a paired Label placed clear of its symbol (EBATT-749) and of
  // equipment, tags and other labels, with a thin VENT leader when it ends far from its vent (EBATT-761).
  const roomSize = { lengthMm: roomLenMm, widthMm: roomWidMm };
  const ventPoints: Point2[] = [];
  input.ports.forEach((port, i) => {
    const at = portPoint(port, roomLenMm, roomWidMm);
    ventPoints.push(at);
    const symbol: DrawingSymbol = { at, kind: port.type, layer: ROOM_PLAN_LAYERS.vent, inwardNormal: { ...WALL_INWARD_NORMAL[port.wall] } };
    symbols.push(symbol);
    // EBATT-751: the triangle overhangs its wall (an outlet's apex 150 mm out, an inlet's base 75 mm out);
    // the bbox holds all three vertices, so chains stacked from it clear the symbol (operator ruling 2026-11-20).
    for (const v of ventTriangleMm(symbol)) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
    }
    const flow = ventPortDrawingText(port, input.ports, input.ventilationFlowM3h ?? null);
    const base = `V${i + 1} (${port.type}, ${Math.round(port.offsetM * M_TO_MM)}mm)`;
    const text = flow === null ? base : `${base.slice(0, -1)}; ${flow})`;
    const equipment = rects.filter((r) => r.layer === ROOM_PLAN_LAYERS.equipment);
    const placed = clearVentLabel(port.wall, at, text, roomSize, ventLabelObstacles(equipment, labels, symbols));
    labels.push({ at: placed.at, text, anchor: placed.anchor, layer: ROOM_PLAN_LAYERS.vent });
    if (placed.leader) polylines.push({ points: placed.leader, style: { weight: 'thin' }, layer: ROOM_PLAN_LAYERS.vent });
  });

  // EBATT-818: the inlet-to-outlet separation, only when the request carries the stored flow, so every
  // pre-EBATT-818 request keeps its drawing hash. The line joins the wall points the loop already emitted
  // (300 mm inside a shared wall) and never grows the bbox.
  if (input.ventilationFlowM3h !== undefined) {
    const marks = ventDimensionMarks(input.ports, ventPoints, ROOM_PLAN_LAYERS.vent);
    polylines.push(...marks.polylines);
    labels.push(...marks.labels);
  }

  const extentsMm: Rect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };

  // Geometry-only view: viewport + scaleDenominator deliberately ABSENT.
  const view: DrawingView = {
    id: 'ga-plan',
    extentsMm,
    polylines,
    rects,
    hatches,
    dimLines,
    labels,
    symbols,
  };

  const schedule: SheetTableRow[] = [
    { cells: ['Tag', 'Type', 'Footprint (mm)', 'Role'] },
    ...tagged.map((c) => ({
      cells: [
        c.tag,
        ROLE_LABEL[c.role],
        `${Math.round(c.widthM * M_TO_MM)}×${Math.round(c.depthM * M_TO_MM)}`,
        c.role,
      ],
    })),
  ];

  return { view, schedule };
}

function uniqSorted(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}
