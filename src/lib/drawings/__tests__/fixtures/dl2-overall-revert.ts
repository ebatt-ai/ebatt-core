// EBATT-756 test helper: re-inserts the overall DimLine that buildDimensionChains appended to a one-span axis
// before DL-2. Applying it to a post-change view must restore the pre-change bytes, which proves the dropped
// repeat is the only delta. Pre-change, a startTier-1 axis with two ticks emitted its feature span (tier 1) and
// then an overall span (tier 2) with the same from, to and valueMm, immediately after it (spec order, overall
// last per spec). Post-change such an axis has exactly one DimLine. Relative imports only.
import type { DimLine, DrawingView } from '../../sheet-model';

/** The view with a tier-2 copy of each axis's only (tier-1) DimLine inserted right after it. */
export function revertDl2View(view: DrawingView): DrawingView {
  const onAxis = (axis: DimLine['axis']): number => view.dimLines.filter((d) => d.axis === axis).length;
  const dimLines = view.dimLines.flatMap((d) => (onAxis(d.axis) === 1 && d.tier === 1 ? [d, { ...d, tier: 2 }] : [d]));
  return { ...view, dimLines };
}
