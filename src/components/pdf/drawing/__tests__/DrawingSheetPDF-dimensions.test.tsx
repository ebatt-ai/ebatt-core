/**
 * EBATT-751 (DF-1) Sprint 4: the PDF renderer draws each view's dimensions through
 * `layoutViewDimensions` (tiers stacked from the view's bbox in paper space), turns vertical figures
 * with `translate(x, y) rotate(-90)` (OA-1: react-pdf ignores rotate()'s origin arguments, so the
 * `rotate(a, cx, cy)` form draws nothing), and keeps the title strip inside the frame at 190 pt.
 *
 * Positions are read back from the real `renderToBuffer` output with unpdf's pdf.js
 * (`getTextContent().items[].transform`, origin = the glyph run's baseline start, PDF y up).
 * Why an origin falls inside its figureBox (widened 1 pt): a middle-anchored horizontal figure starts at
 * figureAt.x − w/2 with Helvetica digits at 0.556 em < the box's 0.6 em, on the box's bottom edge; a
 * turned figure starts at (figureAt.x, figureAt.y + w/2), on the box's right edge.
 *
 * EBATT-760 (DL-4, OD-3): on the live project room's S-01 the turned "100" is drawn past its 100 mm span, not
 * across it (spec §5 Sprint 1 case 14, the rendered-artefact proof).
 *
 * EBATT-761 (DL-5, amendment A1 item 4): on the live room's S-01 the V3 VENT leader ends under the first characters
 * of its 6 pt label, not short of it. EBATT-BUGFIX-2366: at 1:25 the leader ends within LABEL_LANDING_MM of the
 * label's origin on paper; the two-character bound is kept on the plan placed at 1:50.
 * EBATT-BUGFIX-2373: drawn north-up, the live room's V3 label is no longer displaced, so both cases run on the live
 * room reflected (LIVE_ROOM_SOUTH_WALL: its cabinets drawn beside V3, as the pre-#2373 sheet drew them). That room
 * composed at 1:40 before EBATT-780 (its rear hatches overhung the south wall), so the 1:25 case places a clone of its
 * plan at 1:25. EBATT-808 Sprint 4: the live-room S-01 composes at 1:20 on the full view height; the 1:25 clones use
 * absolute drawable heights (600 pt) measured on the built tree.
 * EBATT-780: the hatches are clipped to the room, so the reflected room's extents are 5150 × 4150 mm; the 1:40 pin is
 * kept on revertE780Sheet. EBATT-808 Sprint 4 measured absolute heights replace the old factors: a 350 pt drawable
 * puts the reverted plan at 1:50 and a 285 pt one puts the live plan at 1:100 (pre-806 1:50).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToBuffer, Line, Text } from '@react-pdf/renderer';
import { getDocumentProxy } from 'unpdf';
import { DrawingSheetPDF, projectionSymbol, renderView } from '../DrawingSheetPDF';
import { TITLE_BLOCK_PAD_PT } from '../TitleBlock';
import { composeDrawingSet } from '@/lib/drawings/sheet-composer';
import type { ComposeDrawingSetInput, ElectricalInputs, RoomPlanInputs } from '@/lib/drawings/sheet-composer';
import type { DrawingSheet, DrawingView, Label } from '@/lib/drawings/sheet-model';
import { makeViewTransform } from '@/lib/drawings/scale';
import { DIM_FIGURE_FONT_PT, layoutViewDimensions, type PaperDim, type PtRect } from '@/lib/drawings/dimension-layout';
import { DIM_TICK_REACH_PT } from '@/lib/drawings/dimension-terminators';
import {
  A3_HEIGHT_PT, FRAME_INSET_PT, MM_TO_PT, SCHEDULE_COLUMN_INSET_PT, SCHEDULE_COLUMN_LEFT_PT,
  TITLE_BLOCK_CONTENT_HEIGHT_PT, TITLE_BLOCK_HEIGHT_PT, TITLE_BLOCK_TOP_PT, drawableRect, placeViews,
} from '@/lib/drawings/sheet-layout';
import { LABEL_LANDING_MM } from '@/lib/drawings/vent-label-clear';
import { sheetZonesPt } from '@/lib/drawings/__tests__/fixtures/df1-paper-acceptance';
import { revertE780Sheet } from '@/lib/drawings/__tests__/fixtures/e780-hatch-clip-revert';
import { placeViewsPre806 } from '@/lib/drawings/__tests__/fixtures/e806-figure-size-revert';
import { LIVE_ROOM } from '@/lib/drawings/__tests__/fixtures/dl4-live-room';
import { TWO_STRING_TWO_BUS } from '@/lib/distribution/fixtures/two-string-two-bus';
import type { RackDrawingInputs } from '@/lib/drawings/sheet-composer';
import { LIVE_ROOM_SOUTH_WALL, reflectCabinets } from '@/lib/drawings/__tests__/fixtures/bf2373-south-wall-rooms';
import { data as optimal } from '@/lib/3d/fixtures/optimal';
import { RENDER_TIMEOUT_MS } from '@/__tests__/reports/pdf-render-harness';
import { DOC_STATUS_LABELS } from '@/lib/doc-register/types';

// Copied from src/lib/drawings/__tests__/sheet-composer.test.ts:15-55 (a test module is never imported).
const room: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'R2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: 'INV1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
  ],
  ports: [
    { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
  ],
};
const electrical: ElectricalInputs = {
  systemVoltageV: 48, cellsInSeries: 24, designMargin: 1.1, agingFactor: 1.25, temperatureCorrection: 1.0,
  model: 'ST-1255', manufacturer: 'Acme', chemistry: 'VRLA', blockVoltageV: 12, cellCount: 6, capacityAh: 55,
  weightKg: 17.5, seriesGroups: 4, parallelGroups: 1, quantity: 4,
};
const baseInput: ComposeDrawingSetInput = {
  systemData: optimal, room, electrical, issueDate: '2026-06-13', projectName: 'Optimal', projectCode: 'EB-001',
  revisions: [{ letter: 'A', date: '2026-06-13', description: 'Issued for review', by: 'EB' }],
};

/** One pdf.js text item: string, origin in sheet pt (y down), the matrix's a/b (rotation), its advance (pt) and the
 *  device-space font size (the length of the text matrix's x axis; equal to the font size for level and turned runs). */
interface Item { str: string; x: number; y: number; a: number; b: number; w: number; emPt: number }

async function textItems(sheet: DrawingSheet): Promise<Item[]> {
  const buf = await renderToBuffer(<DrawingSheetPDF sheets={[sheet]} status="S3" /> as never);
  const page = await (await getDocumentProxy(new Uint8Array(buf))).getPage(1);
  const { items } = await page.getTextContent();
  return items.flatMap((it) => ('str' in it && it.str.trim() !== ''
    ? [{
      str: it.str, x: it.transform[4], y: A3_HEIGHT_PT - it.transform[5],
      a: it.transform[0], b: it.transform[1], w: it.width,
      emPt: Math.hypot(it.transform[0], it.transform[1]),
    }]
    : []));
}

/** The rendered V3 label's origin x and full advance, its VENT leader's end x and one 6 pt character's advance
 *  (read from the same sheet with V3 cut to its first character), all in sheet pt. */
async function v3Landing(
  sheet: DrawingSheet, plan: DrawingView,
): Promise<{ origin: number; endX: number; charPt: number; advancePt: number }> {
  const label = plan.labels.find((l) => l.text === 'V3 (outlet, 2061mm)') as Label;
  const leaders = plan.polylines.filter((p) => p.layer === 'VENT');
  expect(label).toBeDefined();
  expect(leaders).toHaveLength(1);
  const v3 = (await textItems(sheet)).filter((it) => it.str.trim() === label.text);
  expect(v3).toHaveLength(1);
  const first: Label = { ...label, text: label.text.slice(0, 1) };
  const cut: DrawingView = { ...plan, labels: plan.labels.map((l) => (l === label ? first : l)) };
  const cutItems = await textItems({ ...sheet, views: sheet.views.map((v) => (v === plan ? cut : v)) });
  const advance = cutItems.filter((it) => it.str === first.text && Math.abs(it.y - v3[0].y) < 0.01);
  expect(advance).toHaveLength(1);
  return {
    origin: v3[0].x, endX: makeViewTransform(plan)(leaders[0].points[1]).x, charPt: advance[0].w, advancePt: v3[0].w,
  };
}

/** EBATT-808 Sprint 4: the absolute drawable height that places LIVE_ROOM_SOUTH_WALL's plan at 1:25 (measured;
 *  the old K25 = 1.05 × the 566.85 pt height moved with the full-height drawable). */
const K25_HEIGHT_PT = 600;

const within = (it: Item, r: PtRect, tol: number): boolean =>
  it.x >= r.x - tol && it.x <= r.x + r.w + tol && it.y >= r.y - tol && it.y <= r.y + r.h + tol;
const dimsOf = (sheet: DrawingSheet): PaperDim[] => sheet.views.flatMap((v) => layoutViewDimensions(v));

/** Match every PaperDim to a distinct item with its text whose origin lies in its figureBox + 1 pt. */
function matchFigures(sheet: DrawingSheet, items: Item[]): { missing: string[]; matched: Array<{ pd: PaperDim; it: Item }> } {
  const used = new Set<Item>();
  const missing: string[] = [];
  const matched: Array<{ pd: PaperDim; it: Item }> = [];
  for (const pd of dimsOf(sheet)) {
    const it = items.find((c) => !used.has(c) && c.str.trim() === pd.text && within(c, pd.figureBox, 1));
    if (it) { used.add(it); matched.push({ pd, it }); } else missing.push(`${sheet.sheetNo} ${pd.axis} tier ${pd.tier} "${pd.text}"`);
  }
  return { missing, matched };
}

const rackFixture: RackDrawingInputs = {
  frameName: 'RK-3T', frameWidthMm: 1900, frameHeightMm: 1600, frameDepthMm: 600, tierCount: 3,
  tierSpacingMm: 350, tierDeckElevationsMm: [100, 450, 800], tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4], unitsAlongLength: 8, batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2, seismicRating: 'UBC Zone 4', frameWeightKg: 85, floorLoadingKgM2: 640, reviewStatus: 'unreviewed',
};
/** EBATT-808 A5: the rack's FLOOR schedule continues, so its last FLOOR sheet is a continuation. */
const rackSet = composeDrawingSet({ ...baseInput, rack: rackFixture });
/** EBATT-808 A5/R3: the distribution SLD's notes continue, so S-04 carries the SLD continuation title. */
const distributionSet = composeDrawingSet({ ...baseInput, distribution: TWO_STRING_TWO_BUS });
/** A user project name long enough to wrap to two lines in the project name's column, beside the project code
 *  (EBATT-808 review finding 1). */
const LONG_PROJECT_NAME = 'Bavaria Municipal Emergency Power Station North Wing Annex';
/** The schema-maximum project line (EBATT-808 review 2026-11-24 finding 1): a 200-character name
 *  (`project-context/schemas.ts:231`) and the 20-character `PROJECT_CODE_REGEX` maximum (`:227`). The name wraps
 *  in the 218 pt block, so it exercises the project line's line bound. */
const MAX_PROJECT_NAME = 'Emergency Battery Room North Wing Annex Substation '.repeat(5).slice(0, 200);
const MAX_PROJECT_CODE = 'ABCDEFGHIJ-KLMNOPQRS';
/** Gap (pt) from the `Checked / Sealed` baseline to the `PE SEAL` baseline: the 144 pt box plus its fixed 16 pt
 *  margin. It falls if Yoga shrinks the seal box (EBATT-808 review 2026-11-24, finding 1). */
const SEAL_GAP_PT = 91.1;
/** The frame's foot line (pt): the title block's bottom. */
const FRAME_FOOT_PT = A3_HEIGHT_PT - FRAME_INSET_PT;

/** Every string the title block draws, lower-cased, so a schedule string can be told apart from a block string. */
function titleBlockStrings(sheet: DrawingSheet): Set<string> {
  const b = sheet.titleBlock;
  const strings = [
    b.projectName,
    b.projectCode ? ` (${b.projectCode})` : '',
    b.projectCode ? `(${b.projectCode})` : '',
    b.drawingTitle, 'All dimensions in mm unless noted.',
    'Generated design — verify site conditions; structural/seismic by others.',
    'Project', 'Drawing No.', 'Scale', 'Sheet', 'Issue date', 'Drawn by', 'Status', 'Checked / Sealed', 'PE SEAL',
    `${b.docNumber ?? '—'} Rev ${b.revisionLetter}`, b.scaleNotation, `${b.sheetIndex}/${b.sheetCount}`,
    b.issueDate, b.drawnBy ?? '—', `S3 — ${DOC_STATUS_LABELS.S3}`,
  ];
  return new Set(strings.map((s) => s.toLowerCase()));
}

const set = composeDrawingSet(baseInput);
const sheets = (): DrawingSheet[] => [set.floor[0], set.elevation[0]];
const rendered = new Map<DrawingSheet, Promise<Item[]>>();
const itemsOf = (s: DrawingSheet): Promise<Item[]> => {
  if (!rendered.has(s)) rendered.set(s, textItems(s));
  return rendered.get(s) as Promise<Item[]>;
};

function handView(): DrawingView {
  return {
    id: 'plan',
    viewport: { sheetX: 80, sheetY: 60, widthPt: 400, heightPt: 300 },
    scaleDenominator: 50,
    extentsMm: { x: 0, y: 0, w: 4000, h: 3000 },
    polylines: [], rects: [], hatches: [], labels: [], symbols: [],
    dimLines: [
      { from: { x: 0, y: 0 }, to: { x: 1500, y: 0 }, valueMm: 1500, tier: 1, axis: 'horizontal' },
      { from: { x: 0, y: 0 }, to: { x: 4000, y: 0 }, valueMm: 4000, tier: 2, axis: 'horizontal' },
      { from: { x: 0, y: 0 }, to: { x: 0, y: 3000 }, valueMm: 3000, tier: 1, axis: 'vertical' },
    ],
  };
}

type Props = Record<string, unknown>;
const propsOf = (el: React.ReactElement): Props => el.props as Props;

describe('DrawingSheetPDF dimensions (EBATT-751)', () => {
  it('should draw each line at its PaperDim and turn the vertical figure with translate() rotate(-90)', () => {
    const view = handView();
    const els = renderView(view);
    const byKey = (k: string): React.ReactElement | undefined => els.find((e) => e.key === k);
    layoutViewDimensions(view).forEach((pd, i) => {
      const line = byKey(`plan-d-${i}`) as React.ReactElement;
      expect(line.type).toBe(Line);
      expect(propsOf(line)).toMatchObject({ x1: pd.a.x, y1: pd.a.y, x2: pd.b.x, y2: pd.b.y });
      const fig = propsOf(byKey(`plan-dt-${i}`) as React.ReactElement).children as React.ReactElement;
      expect(fig.type).toBe(Text);
      const p = propsOf(fig);
      expect(p.fontSize).toBe(DIM_FIGURE_FONT_PT);
      expect(p.children).toBe(pd.text);
      if (pd.rotateDeg === -90) {
        expect(p).toMatchObject({ x: 0, y: 0, transform: `translate(${pd.figureAt.x}, ${pd.figureAt.y}) rotate(-90)` });
      } else {
        expect(p.transform).toBeUndefined();
        expect(p).toMatchObject({ x: pd.figureAt.x, y: pd.figureAt.y });
      }
    });
  });

  it('should draw every dimension figure inside its figureBox on S-01 and E-01', async () => {
    for (const sheet of sheets()) {
      expect(dimsOf(sheet).length).toBeGreaterThan(0);
      const { missing } = matchFigures(sheet, await itemsOf(sheet));
      expect(missing).toEqual([]);
    }
  }, RENDER_TIMEOUT_MS);

  it('should draw every dimension figure at the derived 2.5 mm capital height (EBATT-806)', async () => {
    // The constant is the ISO 3098-1 2.5 mm capital, not the pre-806 5 pt (1.27 mm).
    expect(DIM_FIGURE_FONT_PT).toBeGreaterThan(9.8);
    expect(Math.abs(DIM_FIGURE_FONT_PT - 9.86993617441274)).toBeLessThan(0.001);
    for (const sheet of sheets()) {
      const dims = dimsOf(sheet);
      expect(dims.length).toBeGreaterThan(0);
      const { missing, matched } = matchFigures(sheet, await itemsOf(sheet));
      expect(missing, sheet.sheetNo).toEqual([]);
      expect(matched, sheet.sheetNo).toHaveLength(dims.length);
      for (const { pd, it } of matched) {
        const at = `${sheet.sheetNo} ${pd.axis} t${pd.tier} "${pd.text}" drawn ${it.emPt} pt`;
        expect(Math.abs(it.emPt - DIM_FIGURE_FONT_PT) / DIM_FIGURE_FONT_PT, at).toBeLessThanOrEqual(0.01);
        expect(it.emPt, at).toBeGreaterThan(9); // not the old 5 pt figure
      }
    }
  }, RENDER_TIMEOUT_MS);

  it('should turn vertical figures (|a| < 0.01, b > 0) and leave horizontal ones level', async () => {
    for (const sheet of sheets()) {
      const { matched } = matchFigures(sheet, await itemsOf(sheet));
      const vertical = matched.filter((m) => m.pd.axis === 'vertical');
      // Positive count: without it the rotation check could pass with no turned figure drawn at all.
      expect(dimsOf(sheet).some((pd) => pd.axis === 'vertical')).toBe(true);
      expect(vertical.length).toBe(dimsOf(sheet).filter((pd) => pd.axis === 'vertical').length);
      for (const { it } of vertical) {
        expect(Math.abs(it.a)).toBeLessThan(0.01);
        expect(it.b).toBeGreaterThan(0);
      }
      for (const { it } of matched.filter((m) => m.pd.axis === 'horizontal')) expect(Math.abs(it.b)).toBeLessThan(0.01);
    }
  }, RENDER_TIMEOUT_MS);

  it('should draw the live-room S-01 "100" outside its 100 mm span, every figure in its figureBox (EBATT-760 case 14)', async () => {
    const s01 = composeDrawingSet({ ...baseInput, room: LIVE_ROOM }).floor[0];
    expect(s01.sheetNo).toBe('S-01');
    const { missing, matched } = matchFigures(s01, await textItems(s01));
    expect(missing).toEqual([]);
    const hundred = matched.filter((m) => m.pd.axis === 'vertical' && m.pd.text === '100');
    expect(hundred).toHaveLength(1);
    const [{ pd, it: item }] = hundred;
    const at = `"100" origin y ${item.y} vs span ${pd.a.y}..${pd.b.y}`;
    expect(item.y < Math.min(pd.a.y, pd.b.y) || item.y > Math.max(pd.a.y, pd.b.y), at).toBe(true);
    // The composed sheet is 1:20 since EBATT-808 Sprint 4 (1:25 at EBATT-BUGFIX-2366): the span cannot hold the 9 pt
    // turned run clear of both ticks, so the figure is seated past its far tick and its origin (the run's lower end)
    // lies above the span. The run reads upward from its origin: the far seat puts the whole run above the 100 mm tick's reach.
    expect(item.y, at).toBeLessThan(Math.min(pd.a.y, pd.b.y) - DIM_TICK_REACH_PT);
  }, RENDER_TIMEOUT_MS);

  it('should land the live-room S-01 V3 leader within LABEL_LANDING_MM of its label at 1:25 (EBATT-761 A1 item 4)', async () => {
    expect(LIVE_ROOM_SOUTH_WALL).toEqual(reflectCabinets(LIVE_ROOM));
    const composed = composeDrawingSet({ ...baseInput, room: LIVE_ROOM_SOUTH_WALL }).floor[0];
    const planAsComposed = composed.views.find((v) => v.id === 'ga-plan') as DrawingView;
    // Pre-EBATT-780 (revertE780Sheet): extents 5150 × 4814 mm, composed at 1:40. EBATT-780: 5150 × 4150 mm, 1:20
    // since EBATT-808 Sprint 4 (full view height; 1:25 before it).
    const legacy = revertE780Sheet(composed, LIVE_ROOM_SOUTH_WALL).views.find((v) => v.id === 'ga-plan') as DrawingView;
    expect(legacy.scaleDenominator).toBe(40);
    expect(planAsComposed.scaleDenominator).toBe(20);
    // A 600 pt drawable (measured) holds the reflected room's plan at 1:25 and not at 1:20.
    const plan = structuredClone(planAsComposed);
    placeViews([plan], { ...drawableRect(), heightPt: K25_HEIGHT_PT });
    expect(plan.scaleDenominator).toBe(25);
    const s01: DrawingSheet = { ...composed, views: composed.views.map((v) => (v === planAsComposed ? plan : v)) };
    const { origin, endX, charPt, advancePt } = await v3Landing(s01, plan);
    const at = `V3 origin x ${origin}, leader end x ${endX}, char advance ${charPt}`;
    expect(origin, at).toBeLessThanOrEqual(endX);
    // Amendment A1's model-space rule on paper: LABEL_LANDING_MM at the sheet's own scale.
    const landingPt = (LABEL_LANDING_MM * MM_TO_PT) / (plan.scaleDenominator as number);
    expect(endX - origin, at).toBeLessThanOrEqual(landingPt + 1e-6);
    expect(endX, at).toBeLessThanOrEqual(origin + advancePt); // under the label's full text advance
  }, RENDER_TIMEOUT_MS);

  it('should land the live-room S-01 V3 leader within two characters of its label at 1:50 pre-806 and at 1:100 live (EBATT-761 A1 item 4)', async () => {
    const s01 = composeDrawingSet({ ...baseInput, room: LIVE_ROOM_SOUTH_WALL }).floor[0];
    const plan = s01.views.find((v) => v.id === 'ga-plan') as DrawingView;
    // Pre-EBATT-780 (revertE780Sheet): a 350 pt drawable (EBATT-808 Sprint 4 measured; the old 0.6 × factor moved)
    // holds the plan at 1:50 but not at 1:40 or 1:25 (sheet-acceptance.test.ts; EBATT-BUGFIX-2370), on
    // LIVE_ROOM_SOUTH_WALL as on the live room before #2373.
    const legacy = structuredClone(revertE780Sheet(s01, LIVE_ROOM_SOUTH_WALL).views.find((v) => v.id === 'ga-plan') as DrawingView);
    placeViews([legacy], { ...drawableRect(), heightPt: 350 });
    expect(legacy.scaleDenominator).toBe(50);
    // EBATT-806 A3: in the 285 pt drawable (EBATT-808 Sprint 4 measured) the pre-806 placement keeps the old 1:50
    // two-character pin...
    const plan50 = structuredClone(plan);
    placeViewsPre806([plan50], { ...drawableRect(), heightPt: 285 });
    expect(plan50.scaleDenominator).toBe(50);
    const s01at50: DrawingSheet = { ...s01, views: s01.views.map((v) => (v === plan ? plan50 : v)) };
    const at50 = await v3Landing(s01at50, plan50);
    const at = `V3 origin x ${at50.origin}, leader end x ${at50.endX}, char advance ${at50.charPt}`;
    expect(at50.origin, at).toBeLessThanOrEqual(at50.endX);
    expect(at50.endX, at).toBeLessThanOrEqual(at50.origin + 2 * at50.charPt);
    // ...and the live placement lands one step out at 1:100 in the same 285 pt drawable, where the leader still
    // lands under the label.
    const plan100 = structuredClone(plan);
    placeViews([plan100], { ...drawableRect(), heightPt: 285 });
    expect(plan100.scaleDenominator).toBe(100);
    const s01at100: DrawingSheet = { ...s01, views: s01.views.map((v) => (v === plan ? plan100 : v)) };
    const at100 = await v3Landing(s01at100, plan100);
    const atLive = `V3 origin x ${at100.origin}, leader end x ${at100.endX}, char advance ${at100.charPt}`;
    expect(at100.origin, atLive).toBeLessThanOrEqual(at100.endX);
    expect(at100.endX, atLive).toBeLessThanOrEqual(at100.origin + 2 * at100.charPt);
  }, RENDER_TIMEOUT_MS);

  it('should draw the measured content-height title block inside the column at the frame foot', async () => {
    const s01 = set.floor[0];
    const { titleBlock } = sheetZonesPt(s01);
    // The block's foot sits on the frame line.
    expect(titleBlock.y + titleBlock.h).toBeCloseTo(FRAME_FOOT_PT, 9);
    const items = await itemsOf(s01);
    const wanted = ['Optimal', '(EB-001)', s01.titleBlock.drawingTitle, 'All dimensions in mm unless noted.', 'Checked / Sealed', 'PE SEAL',
      'Drawing No.', 'Scale', 'Sheet', 'Issue date', 'Drawn by', 'Status'];
    for (const w of wanted) {
      const hits = items.filter((it) => it.str.trim().toLowerCase() === w.toLowerCase());
      expect(hits.length, `title-block text "${w}"`).toBeGreaterThan(0);
      for (const it of hits) expect(within(it, titleBlock, 0.5), `"${w}" at (${it.x}, ${it.y})`).toBe(true);
    }
    // No schedule string is drawn inside the block (the block only carries the fields above).
    const scheduleStrings = new Set([
      ...(s01.bom ?? []).flatMap((r) => r.cells), ...(s01.electrical ?? []).flatMap((r) => r.cells), ...s01.notes,
    ].map((t) => t.trim()).filter(Boolean));
    for (const it of items) if (scheduleStrings.has(it.str.trim())) expect(within(it, titleBlock, 0.5), `"${it.str}"`).toBe(false);
  }, RENDER_TIMEOUT_MS);

  it('should fit every composed title in the measured block and keep the 144 pt seal box unshrunk', async () => {
    // A2/A5: the block height is the rendered content of the tallest composed title (the SLD continuation's
    // two-line drawing title) plus at most 8 pt. Measure every sheet this file composes — the cabinet, the rack
    // (S-03 is its continuation) and the distribution set (S-04 is the SLD continuation) — from the drawn
    // `PE SEAL` text, and read the `Checked / Sealed`→`PE SEAL` gap: Yoga shrinking the 144 pt box moves the
    // seal text up towards the label, which is exactly the EBATT-808 review defect.
    const measuredSheets: DrawingSheet[] = [
      ...set.floor, ...set.elevation, ...rackSet.floor, ...rackSet.elevation,
      ...distributionSet.floor, ...distributionSet.elevation,
    ];
    let worst = 0;
    let worstAt = '';
    for (const sheet of measuredSheets) {
      const items = await itemsOf(sheet);
      const seal = items.find((it) => it.str.trim() === 'PE SEAL') as Item;
      const checked = items.find((it) => it.str.trim().toLowerCase() === 'checked / sealed') as Item;
      expect(seal, `${sheet.sheetNo} PE SEAL`).toBeDefined();
      expect(checked, `${sheet.sheetNo} CHECKED / SEALED`).toBeDefined();
      expect(seal.y - checked.y, `${sheet.sheetNo} (${sheet.title}) seal gap`).toBeCloseTo(SEAL_GAP_PT, 1);
      // The seal box is 144 pt (72 below the text's centre), then its 8 pt margin and the block's 6 pt padding.
      const content = seal.y + 72 + 8 + 6 - TITLE_BLOCK_TOP_PT;
      expect(content, `${sheet.sheetNo} (${sheet.title}) content ${content.toFixed(2)} pt`)
        .toBeLessThanOrEqual(TITLE_BLOCK_HEIGHT_PT + 0.5);
      expect(seal.y + 72, `${sheet.sheetNo} seal box foot`).toBeLessThanOrEqual(FRAME_FOOT_PT);
      if (content > worst) { worst = content; worstAt = `${sheet.sheetNo} ${sheet.title}`; }
    }
    // The tallest composed content is the constant, and the block is that content plus at most 8 pt (A2).
    expect(worst, `tallest ${worstAt}`).toBeCloseTo(TITLE_BLOCK_CONTENT_HEIGHT_PT, 1);
    expect(TITLE_BLOCK_HEIGHT_PT - TITLE_BLOCK_CONTENT_HEIGHT_PT).toBeGreaterThanOrEqual(0);
    expect(TITLE_BLOCK_HEIGHT_PT - TITLE_BLOCK_CONTENT_HEIGHT_PT).toBeLessThanOrEqual(8);
    // The tallest sheet is the SLD continuation whose two-line title set the constant.
    expect(distributionSet.floor[3].title).toBe('DC Distribution — Single-Line Diagram (continued)');
    expect(worstAt).toContain('(continued)');
  }, RENDER_TIMEOUT_MS);

  it('should keep the 144 pt seal box and the frame foot when a long project name wraps', async () => {
    // Pinned behaviour for user input (EBATT-808 review finding 1): the project name wraps within its own
    // bounded column, the code prints beside it in full, the block is not shrunk and the seal box keeps its
    // 144 pt. A two-line name on the worst sheet (the SLD continuation) grows the content into the block's 6 pt
    // bottom padding and the seal's 8 pt margin, and the seal box still ends above the frame line. No font
    // shrink; a name longer than two lines is elided (PROJECT_NAME_MAX_LINES).
    const longBase = composeDrawingSet({ ...baseInput, projectName: LONG_PROJECT_NAME });
    const longDist = composeDrawingSet({ ...baseInput, projectName: LONG_PROJECT_NAME, distribution: TWO_STRING_TWO_BUS });
    const cases: Array<[string, DrawingSheet]> = [
      ['cabinet S-01', longBase.floor[0]], ['SLD continuation S-04', longDist.floor[3]],
    ];
    for (const [at, sheet] of cases) {
      const items = await textItems(sheet);
      const seal = items.find((it) => it.str.trim() === 'PE SEAL') as Item;
      const checked = items.find((it) => it.str.trim().toLowerCase() === 'checked / sealed') as Item;
      // The name wrapped to two lines (one 8 pt text line apart); the code is a separate, complete field.
      const projectLabel = items.find((it) => it.str.trim().toLowerCase() === 'project') as Item;
      const nameX = SCHEDULE_COLUMN_LEFT_PT + TITLE_BLOCK_PAD_PT;
      const nameLines = items.filter((it) => Math.abs(it.x - nameX) < 0.5
        && it.y > projectLabel.y && it.y < projectLabel.y + 22)
        .sort((a, b) => a.y - b.y);
      expect(nameLines.length, `${at} project name lines`).toBe(2);
      expect(nameLines.map((it) => it.str).join(' '), `${at} project name text`).toBe(LONG_PROJECT_NAME);
      expect(nameLines[1].y - nameLines[0].y, `${at} project line wrap`).toBeCloseTo(8.8, 0);
      expect(items.some((it) => it.str.includes('(EB-001)')), `${at} project code`).toBe(true);
      // The seal box did not shrink: the gap is the composed one, not the 87-89.4 pt a shrink produces.
      expect(seal.y - checked.y, `${at} seal gap`).toBeCloseTo(SEAL_GAP_PT, 1);
      // The seal box's foot (the text's centre + 72 pt) still sits above the frame line.
      expect(seal.y + 72, `${at} seal box foot`).toBeLessThanOrEqual(FRAME_FOOT_PT);
    }
  }, RENDER_TIMEOUT_MS);

  it('should keep the seal box above the frame at the schema-maximum project name and code', async () => {
    // EBATT-808 review 2026-11-24 finding 1: the project line is schema-valid user input up to 200 characters
    // (project-context/schemas.ts:231) plus a 20-character code (PROJECT_CODE_REGEX, :227). Unbounded it wrapped
    // to three or more lines, and the absolutely positioned body pushed the 144 pt seal box through the frame
    // line (+18.4 pt on the SLD continuation, +7.4 pt on S-01, measured by the reviewer). The name is now capped
    // at two rendered lines with an ellipsis and the code stays in full, so the worst content stays inside the
    // frame on both sheets.
    const maxBase = composeDrawingSet({ ...baseInput, projectName: MAX_PROJECT_NAME, projectCode: MAX_PROJECT_CODE });
    const maxDist = composeDrawingSet({
      ...baseInput, projectName: MAX_PROJECT_NAME, projectCode: MAX_PROJECT_CODE, distribution: TWO_STRING_TWO_BUS,
    });
    expect(MAX_PROJECT_NAME).toHaveLength(200);
    expect(MAX_PROJECT_CODE).toHaveLength(20);
    const cases: Array<[string, DrawingSheet]> = [
      ['S-01', maxBase.floor[0]], ['SLD continuation S-04', maxDist.floor[3]],
    ];
    for (const [at, sheet] of cases) {
      const items = await textItems(sheet);
      const seal = items.find((it) => it.str.trim() === 'PE SEAL') as Item;
      const checked = items.find((it) => it.str.trim().toLowerCase() === 'checked / sealed') as Item;
      expect(seal, `${at} PE SEAL`).toBeDefined();
      expect(checked, `${at} CHECKED / SEALED`).toBeDefined();
      // The seal box keeps its 144 pt: the gap is the composed 91.1 pt, not the 87–89.4 pt a shrink produces.
      expect(seal.y - checked.y, `${at} seal gap`).toBeCloseTo(SEAL_GAP_PT, 1);
      // The bounded project line keeps the seal box's foot at or above the frame line.
      expect(seal.y + 72, `${at} seal box foot`).toBeLessThanOrEqual(FRAME_FOOT_PT);
      // The project code is not elided with the name: it prints in full.
      expect(items.some((it) => it.str.includes(MAX_PROJECT_CODE)), `${at} project code`).toBe(true);
    }
  }, RENDER_TIMEOUT_MS);

  it('should keep every schedule row above the title block on S-01, E-01 and the rack continuation', async () => {
    for (const sheet of [set.floor[0], set.elevation[0], rackSet.floor[2]]) {
      expect(sheet.sheetNo, sheet.title).toBeTruthy();
      const block = titleBlockStrings(sheet);
      const inColumn = (await textItems(sheet)).filter((it) => it.str.trim() !== '' && it.x >= SCHEDULE_COLUMN_LEFT_PT - 0.5);
      expect(inColumn.length, sheet.sheetNo).toBeGreaterThan(0);
      for (const it of inColumn) {
        if (block.has(it.str.trim().toLowerCase())) continue;
        expect(it.y, `${sheet.sheetNo} "${it.str}" at y ${it.y.toFixed(1)}`).toBeLessThan(TITLE_BLOCK_TOP_PT);
      }
    }
  }, RENDER_TIMEOUT_MS);

  it('should draw the projection symbol inside the title block header', () => {
    const x0 = SCHEDULE_COLUMN_LEFT_PT + SCHEDULE_COLUMN_INSET_PT;
    const y0 = TITLE_BLOCK_TOP_PT + SCHEDULE_COLUMN_INSET_PT;
    const children = propsOf(projectionSymbol()).children as React.ReactElement[];
    expect(children).toHaveLength(3);
    expect(propsOf(children[0])).toMatchObject({ x: x0, y: y0, width: 16, height: 16 });
    expect(propsOf(children[1]).d).toBe(`M${x0 + 16} ${y0} L${x0 + 32} ${y0 + 8} L${x0 + 16} ${y0 + 16} Z`);
    expect(propsOf(children[2])).toMatchObject({ x1: x0 + 16, y1: y0 + 8, x2: x0 + 32, y2: y0 + 8 });
  });

  it('should keep every view text inside the frame, clear of the title block and the schedules column', async () => {
    for (const original of sheets()) {
      const zones = sheetZonesPt(original);
      const bare: DrawingSheet = { ...original, bom: [], electrical: [], notes: [], revisions: [] };
      const viewStrings = new Set<string>([
        ...dimsOf(original).map((pd) => pd.text),
        ...original.views.flatMap((v) => v.labels.map((l) => l.text)),
        ...(original.views.some((v) => v.symbols.some((s) => s.kind === 'datum')) ? ['+'] : []),
      ]);
      const hits = (await textItems(bare)).filter((it) => viewStrings.has(it.str.trim()));
      expect(hits.length).toBeGreaterThan(0);
      for (const it of hits) {
        const at = `${original.sheetNo} "${it.str}" at (${it.x.toFixed(1)}, ${it.y.toFixed(1)})`;
        expect(within(it, zones.inner, 0), at).toBe(true);
        expect(within(it, zones.titleBlock, 0), at).toBe(false);
        if (zones.column) expect(within(it, zones.column, 0), at).toBe(false);
      }
    }
  }, RENDER_TIMEOUT_MS);
});
