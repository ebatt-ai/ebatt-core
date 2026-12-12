/**
 * EBATT-806 (PRD S4-7 / OD-6) §8.A runtime acceptance, browser-free.
 *
 *   RA-806a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with cabinetBody() plus the reproduction
 *            room PRJ_27569B_SET4_ROOM (the room is in the request body, so nothing is seeded) → 200, and every
 *            returned FLOOR / ELEVATION_2D / FLOOR3D sheet has sheetViolations() === [] (df1-paper-acceptance.ts):
 *            no dimension line, figure, tick or extension line touches a primitive, another figure, the frame, the
 *            title strip, the schedules column or the 5 mm view pad.
 *   RA-806b  on the set-4 S-01 ga-plan, every layoutViewDimensions() figure box is DIM_FIGURE_HEIGHT_PT (9.869936 pt,
 *            not the old 5 pt) thick in its perpendicular direction; DIM_FIGURE_HEIGHT_PT ∈ [9.86, 9.88]; and
 *            |DIM_FIGURE_FONT_PT × 0.718 × 25.4/72 − 2.5| ≤ 0.01 mm (the ISO 3098-1 capital height).
 *
 * prepare is side-effect free (no save, no R2 put) and takes the room in the body: no seed() and no D1 write.
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts).
 * Imports the pure layout modules through relative paths (no @ alias, no @react-pdf).
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-806-figure-height
 */
import { createProbe, errorText } from './lib/probe-kit';
import { probeFetch } from './lib/probe-fetch';
import { FIXTURE } from './seed-design-studio-e2e';
import { cabinetBody } from './lib/ebatt-627-distswmodel-fixtures';
import {
  DIM_FIGURE_FONT_PT, DIM_FIGURE_HEIGHT_PT, layoutViewDimensions,
} from '../src/lib/drawings/dimension-layout';
import { sheetViolations } from '../src/lib/drawings/__tests__/fixtures/df1-paper-acceptance';
import { PRJ_27569B_SET4_ROOM } from '../src/lib/drawings/__tests__/fixtures/prj-27569b-set4-room';
import type { DrawingSheet, DrawingView } from '../src/lib/drawings/sheet-model';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8788';
const PREPARE_URL = `${BASE_URL}/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
/** A figure box's perpendicular extent must equal the constant to this tolerance (pt). */
const EPS_PT = 1e-9;
/** Helvetica's AFM CapHeight (Adobe standard-14, 718/1000 em). */
const HELVETICA_CAP_HEIGHT_EM = 0.718;

interface SheetsByType { FLOOR?: DrawingSheet[]; ELEVATION_2D?: DrawingSheet[]; FLOOR3D?: DrawingSheet[] }
interface PrepareReply { status: number; text: string }

/** One authenticated POST to prepare; no retries (probeFetch's non-idempotent default). */
async function prepare(): Promise<PrepareReply> {
  const res = await probeFetch(PREPARE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: COOKIE },
    body: JSON.stringify({ ...cabinetBody(), room: PRJ_27569B_SET4_ROOM }),
  }, { retries: 0, label: 'ebatt-806 POST drawings/prepare' });
  return { status: res.status, text: res.text };
}

/** The three served groups flattened, with the group name kept for the failure detail. */
function groupsOf(sheets: SheetsByType): Array<[string, DrawingSheet[]]> {
  return [['FLOOR', sheets.FLOOR ?? []], ['ELEVATION_2D', sheets.ELEVATION_2D ?? []], ['FLOOR3D', sheets.FLOOR3D ?? []]];
}

const planOf = (sheets: SheetsByType): DrawingView | undefined =>
  (sheets.FLOOR ?? []).find((s) => s.sheetNo === 'S-01')?.views.find((v) => v.id === 'ga-plan');

const probe = createProbe('EBATT-806 figure height');

await probe.leg('806a', async () => {
  const reply = await prepare();
  if (reply.status !== 200) return `prepare returned status ${reply.status}`;
  let sheets: SheetsByType;
  try {
    const parsed = JSON.parse(reply.text) as { result?: { sheetsByType?: SheetsByType } };
    sheets = parsed.result?.sheetsByType ?? {};
  } catch (err) {
    return `prepare body is not JSON: ${errorText(err)}`;
  }
  const groups = groupsOf(sheets);
  const total = groups.reduce((n, [, sheetsOfGroup]) => n + sheetsOfGroup.length, 0);
  if (total === 0) return `prepare returned no sheets (groups ${groups.map(([g, s]) => `${g}:${s.length}`).join(', ')})`;
  for (const [group, sheetsOfGroup] of groups) {
    for (const sheet of sheetsOfGroup) {
      const violations = sheetViolations(sheet);
      if (violations.length > 0) {
        return `${group} ${sheet.sheetNo} (${total} sheets): ${violations[0]}`;
      }
    }
  }
  return null;
});

await probe.leg('806b', async () => {
  const reply = await prepare();
  if (reply.status !== 200) return `prepare returned status ${reply.status}`;
  let sheets: SheetsByType;
  try {
    const parsed = JSON.parse(reply.text) as { result?: { sheetsByType?: SheetsByType } };
    sheets = parsed.result?.sheetsByType ?? {};
  } catch (err) {
    return `prepare body is not JSON: ${errorText(err)}`;
  }
  const plan = planOf(sheets);
  if (!plan) return 'no set-4 S-01 ga-plan view in the FLOOR group';
  if (!(DIM_FIGURE_HEIGHT_PT >= 9.86 && DIM_FIGURE_HEIGHT_PT <= 9.88)) {
    return `DIM_FIGURE_HEIGHT_PT ${DIM_FIGURE_HEIGHT_PT} outside [9.86, 9.88] pt`;
  }
  const capitalMm = DIM_FIGURE_FONT_PT * HELVETICA_CAP_HEIGHT_EM * 25.4 / 72;
  if (Math.abs(capitalMm - 2.5) > 0.01) return `capital height ${capitalMm} mm outside 2.5 ± 0.01 mm`;
  const dims = layoutViewDimensions(plan);
  if (dims.length === 0) return 'the set-4 S-01 ga-plan has no dimension figures';
  for (const d of dims) {
    const perpendicular = d.axis === 'horizontal' ? d.figureBox.h : d.figureBox.w;
    if (Math.abs(perpendicular - DIM_FIGURE_HEIGHT_PT) > EPS_PT) {
      return `dim ${d.axis} t${d.tier} "${d.text}" perpendicular ${perpendicular} pt != ${DIM_FIGURE_HEIGHT_PT} pt`;
    }
  }
  return null;
});

probe.finish();
