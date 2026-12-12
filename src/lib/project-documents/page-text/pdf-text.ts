/**
 * Per-page text extraction for an uploaded PDF (EBATT-925 W1-4).
 * Server-only by use: this module imports `unpdf`, which is why it is loaded
 * through `await import(...)` by its callers so a module-load failure on the
 * Workers runtime is caught and logged instead of breaking an unrelated route.
 */
import { getDocumentProxy } from "unpdf";

export interface PdfPageText {
  /** 1-based page number. */
  page: number;
  /** Text reconstructed from pdf.js text items; line breaks follow `hasEOL`. */
  text: string;
  /** True when the reconstructed page has any non-whitespace text. */
  hasTextLayer: boolean;
  /** Wall time spent reading this page, in whole milliseconds (probe data). */
  elapsedMs: number;
}

export interface PdfTextResult {
  pageCount: number;
  pages: PdfPageText[];
  /** Wall time for the whole document, in whole milliseconds (probe data). */
  elapsedMs: number;
}

/**
 * Reads every page's text from a PDF buffer. Throws when pdf.js cannot open the
 * buffer or read a page; callers choose whether that is fatal (the Sprint-1
 * probe) or logged and ignored (upload intake).
 */
export async function extractPdfPageText(buffer: ArrayBuffer): Promise<PdfTextResult> {
  const started = performance.now();
  // pdf.js transfers the bytes it is handed to its worker, which detaches the
  // caller's ArrayBuffer. The upload route reuses that buffer for AI extraction,
  // so copy it here and keep every caller's buffer intact (#EBATT-925 review 3).
  const pdf = await getDocumentProxy(new Uint8Array(buffer.slice(0)));
  const pages: PdfPageText[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const pageStarted = performance.now();
    const page = await pdf.getPage(pageNumber);
    const { items } = await page.getTextContent();
    let text = "";
    for (const item of items) {
      if (!("str" in item) || typeof item.str !== "string") continue;
      text += item.str;
      text += item.hasEOL ? "\n" : " ";
    }
    const trimmed = text.trim();
    pages.push({
      page: pageNumber,
      text: trimmed,
      hasTextLayer: trimmed.length > 0,
      elapsedMs: Math.round(performance.now() - pageStarted),
    });
  }

  // unpdf 1.8.1's PDFDocumentProxy has no destroy(); the loading task owns teardown
  // (unpdf's own withDocument() uses the same call).
  await pdf.loadingTask.destroy();
  return { pageCount: pdf.numPages, pages, elapsedMs: Math.round(performance.now() - started) };
}
