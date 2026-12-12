// EBATT-750 (DF-3) test helper: the pre-change vent symbols. Applying it to a post-change view must
// restore the pre-change bytes; that proves the added inwardNormal key is the only delta.
import type { DrawingSheet, DrawingSymbol, DrawingView } from '../../sheet-model';

/** Every symbol without its inwardNormal key; the remaining keys keep their order. */
export function revertDf3Symbols(view: DrawingView): DrawingView {
  const symbols = view.symbols.map((s): DrawingSymbol => {
    const rest: DrawingSymbol = { ...s };
    delete rest.inwardNormal;
    return rest;
  });
  return { ...view, symbols };
}

/** revertDf3Symbols applied to every view of every sheet. */
export function revertDf3Sheets(sheets: DrawingSheet[]): DrawingSheet[] {
  return sheets.map((s) => ({ ...s, views: s.views.map(revertDf3Symbols) }));
}
