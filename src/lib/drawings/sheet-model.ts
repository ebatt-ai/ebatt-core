// sheet-model.ts — types only, no runtime code
export interface Point2 { x: number; y: number } // model-space mm

export interface LineStyle {
  weight?: 'thin' | 'medium' | 'thick';
  dash?: 'solid' | 'dashed' | 'centre';
}

// `layer` on the six entity interfaces below: optional per-concern tag for
// layered exporters (DXF). Renderers may ignore. (EBATT-312)
export interface Polyline { points: Point2[]; style?: LineStyle; layer?: string }
export interface Rect { x: number; y: number; w: number; h: number; style?: LineStyle; layer?: string }
export interface Hatch { region: Rect; pattern: 'diagonal' | 'cross'; spacingMm: number; layer?: string }
export interface Label { at: Point2; text: string; anchor?: 'start' | 'middle' | 'end'; layer?: string }
export interface DrawingSymbol {
  at: Point2;
  kind: 'inlet' | 'outlet' | 'datum' | 'projection-3rd-angle';
  layer?: string;
  /** EBATT-750 (OD-A): unit normal of the vent port's wall, pointing into the room. Set on
   *  inlet/outlet symbols by projectRoomPlan; absent → drawn as if on the south wall (vent-symbol.ts). */
  inwardNormal?: Point2;
}

export interface DimLine {
  from: Point2;          // model mm
  to: Point2;            // model mm
  valueMm: number;       // rounded model distance shown as text
  tier: number;          // stack tier, 1 = nearest the geometry
  axis: 'horizontal' | 'vertical';
  layer?: string;
}

/** Where a view sits on the sheet (points) + the model rect it frames. */
export interface Viewport { sheetX: number; sheetY: number; widthPt: number; heightPt: number }

export interface DrawingView {
  id: string;
  /** Set by P07's sheet composer (fitToSheet); projectCabinet emits views
   *  with these ABSENT — geometry-only views. (Gate review 2026-06-13.) */
  viewport?: Viewport;
  scaleDenominator?: number;      // set by fitToSheet (P07)
  extentsMm: Rect;                // model-space bbox the viewport frames
  polylines: Polyline[];
  rects: Rect[];
  hatches: Hatch[];
  dimLines: DimLine[];
  labels: Label[];
  symbols: DrawingSymbol[];
}

/** One schedule row. `spans[i]` is the number of header columns cell i covers (EBATT-759, DL-8); absent → one
 *  column per cell. A row's column count (Σ spans, else cells.length) equals its table's header cell count. */
export interface SheetTableRow { cells: string[]; spans?: number[] }   // BOM/electrical rows filled by P07
export interface RevisionEntry { letter: string; date: string; description: string; by: string }

export interface TitleBlock {
  projectName: string;
  projectCode: string | null;
  drawingTitle: string;
  docNumber: string | null;       // assigned by P07's doc-register step
  revisionLetter: string;
  scaleNotation: string;          // e.g. "1:50 @ A3"
  sheetIndex: number;
  sheetCount: number;
  issueDate: string;              // explicit ISO string — never Date.now()
  drawnBy: string | null;
}

export interface DrawingSheet {
  sheetNo: string;
  title: string;
  scaleDenominator: number;
  views: DrawingView[];
  titleBlock: TitleBlock;
  bom?: SheetTableRow[];
  /** Title printed over `bom`; absent → "Bill of Materials". S-01 sets "Equipment schedule" (EBATT-759, DL-8). */
  bomTitle?: string;
  electrical?: SheetTableRow[];
  notes: string[];
  revisions: RevisionEntry[];
  /** Optional raster snapshot (data URL) rendered full-frame, e.g. the 3D view. */
  image?: { dataUrl: string; caption?: string };
}
