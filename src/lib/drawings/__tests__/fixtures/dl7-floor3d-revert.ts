// EBATT-758 test helper: restores the FLOOR3D group composeDrawingSet emitted before DL-7, one 3D-01 sheet framing
// the not-captured note, built field for field as makeSheet built it (key order sheetNo, title, scaleDenominator,
// views, titleBlock, bom, electrical, notes, revisions, image). Applying it to a post-change set must recover the
// pre-change bytes, which proves the dropped sheet is the only delta. Relative imports only.
import type { ComposeDrawingSetInput, ComposedDrawingSet } from '../../sheet-composer';
import type { DrawingSheet } from '../../sheet-model';

const PRE_DL7_NOTE = 'Snapshot not captured — 3D image wired in P08.';

/** The pre-EBATT-758 3D-01 sheet for an input with no snapshot (views [], so NTS and scaleDenominator 0). */
export function preDl7Floor3d(input: ComposeDrawingSetInput): DrawingSheet[] {
  const lastRev = input.revisions[input.revisions.length - 1];
  return [{
    sheetNo: '3D-01',
    title: '3D Snapshot',
    scaleDenominator: 0,
    views: [],
    titleBlock: {
      projectName: input.projectName, projectCode: input.projectCode, drawingTitle: '3D Snapshot',
      docNumber: null, revisionLetter: lastRev?.letter ?? '-', scaleNotation: 'NTS',
      sheetIndex: 1, sheetCount: 1, issueDate: input.issueDate, drawnBy: null,
    },
    bom: undefined,
    electrical: undefined,
    notes: [PRE_DL7_NOTE],
    revisions: input.revisions,
    image: undefined,
  }];
}

/** `set` with the pre-EBATT-758 FLOOR3D group put back when the set has none. */
export function revertDl7Set<T extends ComposedDrawingSet>(set: T, input: ComposeDrawingSetInput): T {
  return { ...set, floor3d: set.floor3d.length > 0 ? set.floor3d : preDl7Floor3d(input) };
}
