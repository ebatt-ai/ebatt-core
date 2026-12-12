/**
 * EBATT-547 (P15, PRD D6, #1135): compose the project package PDF with pdf-lib.
 * A cover sheet (included, not included, missing, not applicable) is followed by
 * every readable source PDF, in the order given. Bytes in, bytes out: no D1, no
 * R2, no `@react-pdf/renderer` (its renderToBuffer cannot run on Workers).
 * A source pdf-lib cannot load (encrypted, corrupt) is listed on the cover sheet
 * instead of failing the package. The standard fonts encode WinAnsi only, so every
 * cover string passes through `toWinAnsi` ("H₂" → "H2"); an unencodable character
 * would otherwise throw inside drawText.
 */
import { PDFDocument, StandardFonts, type PDFFont } from 'pdf-lib';

export interface PackageSourcePdf {
  docNumber: string;
  title: string;
  revisionLetter: string;
  bytes: Uint8Array;
}

export interface PackageSkippedDoc {
  docNumber: string;
  title: string;
  reason: 'not a PDF' | 'file missing from storage' | 'encrypted PDF' | 'unreadable PDF';
}

export interface PackageCover {
  projectName: string;
  projectCode: string | null;
  /** ISO-8601; printed to the minute, UTC. */
  assembledAt: string;
  /** E6 checklist slot labels with no filed document. */
  missing: readonly string[];
  /** E6 checklist slot labels the owner marked N/A. */
  notApplicable: readonly string[];
  /** Filed documents the caller could not pass as sources (not a PDF, missing object). */
  notMerged: readonly PackageSkippedDoc[];
}

export interface ComposedPackage {
  bytes: Uint8Array;
  pageCount: number;
  coverPageCount: number;
  /** docNumbers merged, in order. */
  merged: string[];
  skipped: PackageSkippedDoc[];
}

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;
const SIZE = 10;
const LEADING = 14;
/** Length of an ISO-8601 prefix to the minute: 'YYYY-MM-DDTHH:MM'. */
const MINUTE_PRECISION = 16;
/** Characters the checklist labels use that WinAnsi lacks; anything else unencodable becomes '?'. */
const SUBSTITUTES: Record<string, string> = { '₂': '2', '≤': '<=', '≥': '>=', '→': '->', '−': '-' };

/** Maps `text` onto characters `font` can encode, substituting or writing '?' for the rest. */
export function toWinAnsi(text: string, font: PDFFont): string {
  let out = '';
  for (const ch of text) {
    const candidate = SUBSTITUTES[ch] ?? ch;
    try {
      font.encodeText(candidate);
      out += candidate;
    } catch {
      // pdf-lib throws for a code point outside WinAnsi; substitute rather than fail the cover.
      out += '?';
    }
  }
  return out;
}

/** Merges the readable sources behind a cover sheet; unloadable sources are listed, not fatal. */
export async function composeProjectPackage(
  cover: PackageCover,
  sources: readonly PackageSourcePdf[],
): Promise<ComposedPackage> {
  const out = await PDFDocument.create();
  const merged: PackageSourcePdf[] = [];
  const skipped: PackageSkippedDoc[] = [...cover.notMerged];
  for (const src of sources) {
    try {
      // pdf-lib ships ES5, so its EncryptedPDFError fails `instanceof`; read isEncrypted instead.
      const doc = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
      if (doc.isEncrypted) {
        skipped.push({ docNumber: src.docNumber, title: src.title, reason: 'encrypted PDF' });
        continue;
      }
      for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
      merged.push(src);
    } catch {
      // A parse or copy failure lists the source on the cover sheet instead of failing the package.
      skipped.push({ docNumber: src.docNumber, title: src.title, reason: 'unreadable PDF' });
    }
  }
  const coverPageCount = await drawCover(out, coverLines(cover, merged, skipped));
  out.setTitle(`${cover.projectName} project package`);
  const bytes = await out.save();
  return { bytes, pageCount: out.getPageCount(), coverPageCount, merged: merged.map((s) => s.docNumber), skipped };
}

type CoverLine = { text: string; bold?: boolean };

function coverLines(cover: PackageCover, merged: PackageSourcePdf[], skipped: PackageSkippedDoc[]): CoverLine[] {
  const section = (heading: string, items: string[]): CoverLine[] => [
    { text: '' },
    { text: `${heading} (${items.length})`, bold: true },
    ...(items.length ? items : ['None']).map((text) => ({ text: `- ${text}` })),
  ];
  const assembled = cover.assembledAt.slice(0, MINUTE_PRECISION).replace('T', ' ');
  return [
    { text: `Project package: ${cover.projectName}${cover.projectCode ? ` (${cover.projectCode})` : ''}`, bold: true },
    { text: `Assembled ${assembled} UTC by eBatt.ai` },
    ...section('Included', merged.map((s) => `${s.docNumber} rev ${s.revisionLetter}: ${s.title}`)),
    ...section('Filed but not included', skipped.map((s) => `${s.docNumber}: ${s.title} (${s.reason})`)),
    ...section('Missing', [...cover.missing]),
    ...section('Marked not applicable', [...cover.notApplicable]),
  ];
}

/** Draws the lines on A4 pages inserted at the front; returns how many pages it used. */
async function drawCover(out: PDFDocument, lines: CoverLine[]): Promise<number> {
  const regular = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  let index = 0;
  let page = out.insertPage(index, A4);
  let y = A4[1] - MARGIN;
  for (const line of lines) {
    const font = line.bold ? bold : regular;
    for (const chunk of wrap(toWinAnsi(line.text, font), font)) {
      if (y < MARGIN) {
        index += 1;
        page = out.insertPage(index, A4);
        y = A4[1] - MARGIN;
      }
      page.drawText(chunk, { x: MARGIN, y, size: SIZE, font });
      y -= LEADING;
    }
  }
  return index + 1;
}

/** Greedy word wrap to the text width; a single word wider than the width stays on one line. */
function wrap(text: string, font: PDFFont): string[] {
  const width = A4[0] - 2 * MARGIN;
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    const next = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(next, SIZE) > width) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  return [...lines, current];
}
