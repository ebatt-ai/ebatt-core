/**
 * Unit tests for the project package composer (EBATT-547 Sprint 1).
 * Fixtures are built in memory with pdf-lib; nothing is read from disk.
 */
import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  composeProjectPackage,
  toWinAnsi,
  type PackageCover,
  type PackageSourcePdf,
} from '@/lib/packages/project-package-pdf';

const A4_WIDTH = 595;

function cover(overrides: Partial<PackageCover> = {}): PackageCover {
  return {
    projectName: 'Substation 7',
    projectCode: 'ZR-108',
    assembledAt: '2026-09-30T12:34:56Z',
    missing: [],
    notApplicable: [],
    notMerged: [],
    ...overrides,
  };
}

async function pdf(pages: number, side: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([side, side]);
  return doc.save();
}

function source(docNumber: string, bytes: Uint8Array): PackageSourcePdf {
  return { docNumber, title: `${docNumber} title`, revisionLetter: 'A', bytes };
}

async function pageWidths(bytes: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => Math.round(p.getWidth()));
}

describe('composeProjectPackage', () => {
  it('should produce a loadable one-page cover sheet when there are no sources', async () => {
    const result = await composeProjectPackage(cover(), []);
    expect(result.pageCount).toBe(1);
    expect(result.coverPageCount).toBe(1);
    expect(result.merged).toEqual([]);
    expect(Buffer.from(result.bytes.slice(0, 5)).toString('latin1')).toBe('%PDF-');
    await expect(PDFDocument.load(result.bytes)).resolves.toBeInstanceOf(PDFDocument);
  });

  it('should merge sources in the given order behind the cover sheet', async () => {
    const result = await composeProjectPackage(cover(), [source('A', await pdf(2, 200)), source('B', await pdf(3, 300))]);
    expect(result.pageCount).toBe(6);
    expect(await pageWidths(result.bytes)).toEqual([A4_WIDTH, 200, 200, 300, 300, 300]);
    expect(result.merged).toEqual(['A', 'B']);
  });

  it('should list an unreadable source under skipped and still merge the others', async () => {
    const junk = new TextEncoder().encode('%PDF-1.4 not a pdf');
    const result = await composeProjectPackage(cover(), [source('BAD', junk), source('OK', await pdf(1, 200))]);
    expect(result.skipped).toEqual([{ docNumber: 'BAD', title: 'BAD title', reason: 'unreadable PDF' }]);
    expect(result.merged).toEqual(['OK']);
    expect(result.pageCount).toBe(2);
  });

  it('should list an encrypted source under skipped and still merge the others', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    doc.context.trailerInfo.Encrypt = doc.context.obj({});
    const encrypted = await doc.save({ useObjectStreams: false });
    const result = await composeProjectPackage(cover(), [source('ENC', encrypted), source('OK', await pdf(1, 200))]);
    expect(result.skipped).toEqual([{ docNumber: 'ENC', title: 'ENC title', reason: 'encrypted PDF' }]);
    expect(result.merged).toEqual(['OK']);
  });

  it('should put cover.notMerged entries first in skipped, in order', async () => {
    const notMerged = [
      { docNumber: 'N1', title: 'Upload', reason: 'not a PDF' as const },
      { docNumber: 'N2', title: 'Gone', reason: 'file missing from storage' as const },
    ];
    const junk = new TextEncoder().encode('%PDF-1.4 not a pdf');
    const result = await composeProjectPackage(cover({ notMerged }), [source('BAD', junk)]);
    expect(result.skipped.map((s) => s.docNumber)).toEqual(['N1', 'N2', 'BAD']);
    expect(result.skipped[2].reason).toBe('unreadable PDF');
  });

  it('should continue the cover sheet onto a second page when the lines overflow', async () => {
    // 103 cover lines at 53 lines per A4 page (MARGIN 56, LEADING 14) need 2 pages.
    const missing = Array.from({ length: 90 }, (_, i) => `Missing slot ${i + 1}`);
    const result = await composeProjectPackage(cover({ missing }), []);
    expect(result.coverPageCount).toBe(2);
    expect(result.pageCount).toBe(2);
  });
});

describe('toWinAnsi', () => {
  it('should substitute or replace characters Helvetica cannot encode', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    expect(toWinAnsi('H₂ Venting (EN 50272-2)', font)).toBe('H2 Venting (EN 50272-2)');
    expect(toWinAnsi('15–30 °C', font)).toBe('15–30 °C');
    expect(toWinAnsi('変電所', font)).toBe('???');
  });

  it('should compose a package whose project name has no WinAnsi encoding', async () => {
    const result = await composeProjectPackage(cover({ projectName: '変電所 H₂' }), []);
    expect(result.pageCount).toBe(1);
  });
});
