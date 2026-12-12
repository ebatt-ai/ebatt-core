// EBATT-749 (DF-2) test helper: the pre-change label placement. Applying it to a post-change GA plan
// view must restore the pre-change bytes; that proves the label points and anchors are the only delta.
import type { DrawingSheet, DrawingView, Label } from '../../sheet-model';

/** Pre-EBATT-749 DOOR label y (mm): below the south wall (project-room-plan.ts:208 at 24d5e39fc). */
const PRE_DF2_DOOR_Y_MM = -150;
/** The GA plan view id (project-room-plan.ts). */
const GA_PLAN_VIEW_ID = 'ga-plan';

/** Each V<n> label back on its vent symbol's point (anchor middle); DOOR back to y = −150. */
export function revertDf2Labels(view: DrawingView): DrawingView {
  const vents = view.symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
  const labels = view.labels.map((l): Label => {
    const n = /^V(\d+) /.exec(l.text);
    if (n) {
      const at = vents[Number(n[1]) - 1].at;
      return { ...l, at: { x: at.x, y: at.y }, anchor: 'middle' };
    }
    return l.text === 'DOOR' ? { ...l, at: { x: l.at.x, y: PRE_DF2_DOOR_Y_MM }, anchor: 'middle' } : l;
  });
  return { ...view, labels };
}

/** revertDf2Labels applied to the GA plan view of every sheet. */
export function revertDf2Sheets(sheets: DrawingSheet[]): DrawingSheet[] {
  return sheets.map((s) => ({ ...s, views: s.views.map((v) => (v.id === GA_PLAN_VIEW_ID ? revertDf2Labels(v) : v)) }));
}
