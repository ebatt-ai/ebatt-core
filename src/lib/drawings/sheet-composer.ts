// sheet-composer.ts — EBATT-252 Sprint 5; rack branch EBATT-302 Sprint 4; equipment branch EBATT-599 Sprint 2
// Pure composer: assembles the P06 drawing primitives (cabinet or open-rack
// projections, GA room plan, BOM/electrical rows) into the three register
// documents (FLOOR / ELEVATION_2D / FLOOR3D) as `SheetDraft`s, placing every view on its A3 sheet via
// `placeViews` in `./sheet-layout` (the sole writer of `viewport`/`scaleDenominator` — the
// `makeViewTransform` precondition), which reserves each view's dimension margins and, on a draft with
// schedule rows, the schedules column (EBATT-751). `assembleDocument` (EBATT-808) numbers the drafts and
// builds their title blocks. `hashDrawingInputs` exposes the idempotency key. No `Date.now()` /
// `Math.random()`; `issueDate` is an explicit parameter.
import type { BatterySystemData } from '../3d/battery-system-schema';
import { projectCabinet } from './project-cabinet';
import { projectRack } from './project-rack';
import type { RackDrawingInputs } from './project-rack';
import { projectEquipmentRack, equipmentSheetNotes } from './project-equipment-rack';
import type { EquipmentDrawingInputs } from './project-equipment-rack';
import { projectRoomPlan } from './project-room-plan';
import { buildBomRows, buildElectricalRows } from './bom-rows';
import { drawableRect, placeViews } from './sheet-layout';
import { distributionSheetParts, notToScale, type DistributionTopology } from './project-distribution-sld';
import { assembleDocument, type SheetDraft, type TitleContext } from './sheet-assembly';
import type { DrawingSheet, DrawingView, RevisionEntry, SheetTableRow } from './sheet-model';
import type { ElectricalInputs } from './bom-rows';
import type { RoomPlanInputs } from './project-room-plan';
import { catalogueReviewNotes } from './review-notes';
import type { BatteryReviewState } from '../batteries/review-caveat';

// Re-export the four upstream input types so the §4 public surface holds
// without redefining them (redefining would force casts at every builder call
// site — see plan CRITICAL DESIGN DECISION / R-A).
export type { ElectricalInputs } from './bom-rows';
export type { RoomPlanInputs, PlanCabinet, PlanVentPort } from './project-room-plan';
export type { RackDrawingInputs } from './project-rack';
export type { EquipmentDrawingInputs } from './project-equipment-rack';

export interface ComposeDrawingSetInput {
  systemData: BatterySystemData;
  room: RoomPlanInputs;
  electrical: ElectricalInputs;
  /** explicit ISO date — never Date.now() in the lib. */
  issueDate: string;
  projectName: string;
  projectCode: string | null;
  /** doc numbers are unknown at compose time; route fills the title block. */
  revisions: RevisionEntry[];
  /** PNG data URL of the studio 3D snapshot; absent → no FLOOR3D document (EBATT-758, OD-2). */
  snapshotImageDataUrl?: string | null;
  /** Present iff the design is an open-rack layout (EBATT-302). OMIT the key
   *  in cabinet mode — never send null (hash invariant §4.6). */
  rack?: RackDrawingInputs;
  /** Present iff the design is an equipment-rack scene (EBATT-599). OMIT the key otherwise;
   *  never send null (hash invariant §4.6). Takes precedence over `rack`: the studio never sends both. */
  equipment?: EquipmentDrawingInputs;
  /** EBATT-627: present iff the studio has a distribution topology; adds FLOOR sheet S-03. OMIT, never null (§4.6). */
  distribution?: DistributionTopology;
  /** EBATT-719: the catalogue battery's review status, set by the route from D1 after the body
   *  parse (requestSchema strips a client-sent value). OMIT without a catalogue battery — never null. */
  batteryReviewStatus?: BatteryReviewState;
}

export interface ComposedDrawingSet {
  floor: DrawingSheet[]; // S-01 plan, S-02 schedules/notes (+ S-03 SLD) → DocType FLOOR
  elevation: DrawingSheet[]; // section + cabinet elevations → ELEVATION_2D
  floor3d: DrawingSheet[]; // framed snapshot sheet, or [] without a snapshot → FLOOR3D (EBATT-758)
}

/** EBATT-758 (DL-7): true when the compose input carries the studio's 3D snapshot PNG (a non-empty data URL). */
export function hasSnapshotImage(input: Pick<ComposeDrawingSetInput, 'snapshotImageDataUrl'>): boolean {
  return typeof input.snapshotImageDataUrl === 'string' && input.snapshotImageDataUrl.length > 0;
}

const STANDARDS_NOTES = [
  'Standards: IEEE 484 (working space), IEEE 485 (sizing), EN 50272-2 (ventilation), NEC 480.',
  'All dimensions in mm unless noted.',
  'Generated design — verify site conditions; structural/seismic by others.',
];

/** S-01's table is the room's equipment schedule (Tag, Type, Footprint, Role), not a bill of materials (EBATT-759, DL-8). */
export const EQUIPMENT_SCHEDULE_TITLE = 'Equipment schedule';

interface SheetExtras {
  bom?: SheetTableRow[];
  bomTitle?: string;
  electrical?: SheetTableRow[];
  notes?: string[];
  image?: { dataUrl: string; caption?: string };
}

function makeDraft(
  input: ComposeDrawingSetInput,
  title: string,
  views: DrawingView[],
  extras: SheetExtras = {},
): SheetDraft {
  // The schedules column is reserved on every sheet (EBATT-808 A1): there is no unscheduled drawable any more.
  const { anyOverflow, denominators } = placeViews(views, drawableRect());
  const uniform = denominators.length > 0 && denominators.every((d) => d === denominators[0]);
  const scaleNotation =
    denominators.length === 0 ? 'NTS' : uniform ? `1:${denominators[0]} @ A3` : 'As noted';
  const notes = [...(extras.notes ?? [])];
  if (anyOverflow) {
    notes.push('One or more views exceed 1:100 at A3 — verify scale or split the sheet.');
  }
  return {
    title,
    views,
    scaleDenominator: denominators[0] ?? 0,
    scaleNotation,
    bom: extras.bom,
    bomTitle: extras.bomTitle,
    electrical: extras.electrical,
    notes,
    image: extras.image,
  };
}

/** The one title-block context a composed set's documents share (docNumber/drawnBy are stamped later). */
function titleContext(input: ComposeDrawingSetInput): TitleContext {
  const lastRev = input.revisions[input.revisions.length - 1];
  return {
    projectName: input.projectName,
    projectCode: input.projectCode,
    revisionLetter: lastRev?.letter ?? '-',
    issueDate: input.issueDate,
    docNumber: null,
    drawnBy: null,
    revisions: input.revisions,
  };
}

/** Cabinet / open-rack ELEVATION_2D drafts (E-01 front & side, E-02 top); moved verbatim from composeDrawingSet. */
function cabinetElevationDrafts(input: ComposeDrawingSetInput, reviewNote: string[]): SheetDraft[] {
  const projection = input.rack ? projectRack(input.rack) : projectCabinet(input.systemData);
  // ELEVATION_2D — front/side on one draft, top on the next (deterministic
  // grouping; never an unreadable single-sheet pack).
  return [
    makeDraft(
      input,
      input.rack ? 'Rack Elevations — Front & Side' : 'Cabinet Elevations — Front & Side',
      [projection.front, projection.side],
      { notes: reviewNote },
    ),
    makeDraft(
      input,
      input.rack ? 'Rack Plan — Top' : 'Cabinet Plan — Top',
      [projection.top],
    ),
  ];
}

export function composeDrawingSet(input: ComposeDrawingSetInput): ComposedDrawingSet {
  const { view: planView, schedule } = projectRoomPlan(input.room);
  const bom = buildBomRows(input.systemData, input.electrical, input.rack);
  const electrical = buildElectricalRows(input.electrical);

  // Liability gate (PRD §5/§10): a deliverable from unreviewed catalog data says so on E-01 and S-02.
  // EBATT-719: review-notes.ts owns both sentences, battery caveat after the rack note (D36).
  const reviewNote = catalogueReviewNotes(input.rack, input.batteryReviewStatus);

  // FLOOR — S-01 GA plan, S-02 schedules & notes.
  const ventNotes =
    input.room.ports.length > 0
      ? [`Ventilation: ${input.room.ports.length} port(s) on S-01; sizing to EN 50272-2 by others.`]
      : [];
  const ctx = titleContext(input);
  const dist = input.distribution && distributionSheetParts(input.distribution);
  // S-03 is pushed as a draft; assembleDocument numbers all three and paginates each one's schedule.
  const floor = assembleDocument([
    makeDraft(input, 'Battery Room Layout Plan', [planView], { bom: schedule, bomTitle: EQUIPMENT_SCHEDULE_TITLE }),
    makeDraft(input, 'Schedules & Notes', [], {
      bom, electrical, notes: [...ventNotes, ...STANDARDS_NOTES, ...reviewNote],
    }),
    ...(dist ? [notToScale(makeDraft(input, dist.title, [dist.view], dist.extras))] : []),
  ], 'S', ctx);

  // ELEVATION_2D — EBATT-599: an equipment design gets ONE front-elevation draft INSTEAD of the cabinet
  // projection. Its systemData is panel-seam pseudo-data (enclosureToCabinetData) whose layout carries
  // a 100 mm placeholder battery, so projecting it would draw a cabinet section that is not this rack.
  const elevation = assembleDocument(
    input.equipment
      ? [makeDraft(input, 'Equipment Rack — Front Elevation',
          [projectEquipmentRack(input.equipment)], { notes: equipmentSheetNotes(input.equipment) })]
      : cabinetElevationDrafts(input, reviewNote),
    'E', ctx,
  );

  // FLOOR3D — EBATT-758 (DL-7, OD-2): one framed sheet embedding the studio's 3D snapshot, and only when the
  // compose input carries one. Without it there is no document: an empty group, which prepare and the save
  // route read as "not issued" (issuedDocOrder).
  const floor3d = assembleDocument(
    hasSnapshotImage(input)
      ? [makeDraft(input, '3D Snapshot', [], {
          image: { dataUrl: input.snapshotImageDataUrl as string, caption: '3D Snapshot' },
        })]
      : [],
    '3D', ctx,
  );

  return { floor, elevation, floor3d };
}

/** Recursive key-sort so the canonical JSON is stable regardless of insertion
 *  order (JSON.stringify does not sort object keys). */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Stable SHA-256 over the canonical (sorted-key) JSON of the drawing inputs,
 * EXCLUDING `issueDate`, `revisions`, and `systemData.project` (the latter
 * carries wall-clock `created`/`edited` strings the drawing model never reads
 * — spec §2 determinism contract). Feeds `DrawingSetRef.inputsHash`. Uses the
 * global `crypto.subtle` present in both the Workers runtime and Node ≥ 20.
 */
export async function hashDrawingInputs(input: ComposeDrawingSetInput): Promise<string> {
  const { issueDate: _issueDate, revisions: _revisions, systemData, ...rest } = input;
  const { project: _project, ...systemRest } = systemData;
  const json = JSON.stringify(canonicalize({ ...rest, systemData: systemRest }));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
