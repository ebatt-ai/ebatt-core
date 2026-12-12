// sheet-assembly.ts — EBATT-808 (P05) Sprint 2
// Pure assembly: numbers a document's drafts, paginates each draft's schedule above the title block and
// builds every title block from one TitleContext. The composer builds `SheetDraft`s, not `DrawingSheet`s;
// this module is the seam between them. No @react-pdf import and relative imports only, because the §8.A
// probe imports these modules under tsx (spec §7 "Worker constraint").
import type { DrawingSheet, DrawingView, RevisionEntry, SheetTableRow } from './sheet-model';
import { BOM_TABLE_TITLE } from './sheet-table';
import { paginateSchedule, type ScheduleBlock } from './schedule-pagination';
import { scheduleColumnHeightPt } from './sheet-layout';

/** One register document before numbering: the composer's output (spec §4.3). */
export interface SheetDraft {
  title: string;
  views: DrawingView[];
  scaleDenominator: number;
  scaleNotation: string;
  bom?: SheetTableRow[];
  bomTitle?: string;
  electrical?: SheetTableRow[];
  notes: string[];
  image?: { dataUrl: string; caption?: string };
}

/** The one title-block context a composed set's documents share (docNumber/drawnBy are stamped later). */
export interface TitleContext {
  projectName: string;
  projectCode: string | null;
  revisionLetter: string;
  issueDate: string;
  docNumber: string | null;
  drawnBy: string | null;
  revisions: RevisionEntry[];
}

/** The schedule blocks one draft draws, in the renderer's order (bom, electrical, notes, revisions). */
function scheduleBlocks(draft: SheetDraft, revisions: RevisionEntry[]): ScheduleBlock[] {
  const blocks: ScheduleBlock[] = [];
  if (draft.bom?.length) {
    blocks.push({ kind: 'bom', title: draft.bomTitle ?? BOM_TABLE_TITLE, rows: draft.bom, repeatFirstRow: true });
  }
  if (draft.electrical?.length) {
    blocks.push({ kind: 'electrical', title: 'Electrical', rows: draft.electrical, repeatFirstRow: true });
  }
  if (draft.notes.length > 0) {
    blocks.push({ kind: 'notes', title: 'Notes', rows: draft.notes.map((n) => ({ cells: [n] })), repeatFirstRow: false });
  }
  if (revisions.length > 0) {
    blocks.push({
      kind: 'revisions', title: 'Revisions', repeatFirstRow: false,
      rows: revisions.map((r) => ({ cells: [r.letter, r.date, r.description, r.by] })),
    });
  }
  return blocks;
}

/** The inverse of the revisions block: the renderer draws `sheet.revisions` as four cells. */
const toRevision = (row: SheetTableRow): RevisionEntry => ({
  letter: row.cells[0] ?? '', date: row.cells[1] ?? '', description: row.cells[2] ?? '', by: row.cells[3] ?? '',
});

/**
 * Number a document's drafts in order, paginate each draft's schedule above the title block, and return the
 * DrawingSheet[] the renderer draws. A continuation page copies the title block and scale, appends " (continued)"
 * to the title, carries no views and no image, and takes the next sheet number; later sheets shift. `sheetCount`
 * is the final page count. Sheet key order is frozen (the composer's pins and the §8.A probe read it):
 * sheetNo, title, scaleDenominator, views, titleBlock, bom, bomTitle, electrical, notes, revisions, image.
 */
export function assembleDocument(
  drafts: readonly SheetDraft[], prefix: 'S' | 'E' | '3D', ctx: TitleContext,
): DrawingSheet[] {
  const heightPt = scheduleColumnHeightPt();
  const pages: { draft: SheetDraft; first: boolean; blocks: ScheduleBlock[] }[] = [];
  for (const draft of drafts) {
    paginateSchedule(scheduleBlocks(draft, ctx.revisions), heightPt)
      .forEach((page, i) => pages.push({ draft, first: i === 0, blocks: page.blocks }));
  }
  const sheetCount = pages.length;
  return pages.map((page, i) => {
    const title = page.first ? page.draft.title : `${page.draft.title} (continued)`;
    const block = (kind: ScheduleBlock['kind']): ScheduleBlock | undefined =>
      page.blocks.find((b) => b.kind === kind);
    const bom = block('bom');
    const electrical = block('electrical');
    const notes = block('notes');
    const revisions = block('revisions');
    return {
      sheetNo: `${prefix}-${String(i + 1).padStart(2, '0')}`,
      title,
      scaleDenominator: page.draft.scaleDenominator,
      views: page.first ? page.draft.views : [],
      titleBlock: {
        projectName: ctx.projectName,
        projectCode: ctx.projectCode,
        drawingTitle: title,
        docNumber: ctx.docNumber,
        revisionLetter: ctx.revisionLetter,
        scaleNotation: page.draft.scaleNotation,
        sheetIndex: i + 1,
        sheetCount,
        issueDate: ctx.issueDate,
        drawnBy: ctx.drawnBy,
      },
      bom: bom ? [...bom.rows] : undefined,
      bomTitle: page.draft.bomTitle,
      electrical: electrical ? [...electrical.rows] : undefined,
      notes: notes ? notes.rows.map((r) => r.cells[0] ?? '') : [],
      revisions: revisions ? revisions.rows.map(toRevision) : [],
      image: page.first ? page.draft.image : undefined,
    };
  });
}
