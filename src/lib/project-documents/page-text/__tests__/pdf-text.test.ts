/**
 * EBATT-925 Sprint 1: per-page text extraction on the T1 fixture (SPEC tests 1–4).
 * Runs under Node with the real unpdf/pdf.js; the Worker-runtime question is
 * answered by the preview probe, not by this test.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { extractPdfPageText } from "../pdf-text";

const T1_URL = new URL(
  "../../../../../e2e/fixtures/zero-reentry/2026-09-21-remote-substation-108vdc-dc-power-spec.pdf",
  import.meta.url,
);

function t1Buffer(): ArrayBuffer {
  const bytes = readFileSync(T1_URL);
  return new Uint8Array(bytes).buffer;
}

describe("extractPdfPageText", () => {
  it("reads the 8 pages of T1", async () => {
    const result = await extractPdfPageText(t1Buffer());

    expect(result.pageCount).toBe(8);
    expect(result.pages).toHaveLength(8);
  });

  it("finds a text layer on every page and the literal 108 somewhere", async () => {
    const result = await extractPdfPageText(t1Buffer());

    for (const page of result.pages) {
      expect(page.hasTextLayer).toBe(true);
    }
    expect(result.pages.some((page) => page.text.includes("108"))).toBe(true);
  });

  it("rejects a non-PDF buffer instead of swallowing the error", async () => {
    const notPdf = new TextEncoder().encode("not a pdf").buffer;

    await expect(extractPdfPageText(notPdf)).rejects.toThrow();
  });

  it("does not detach the caller's buffer, which the upload route reuses for extraction", async () => {
    const buffer = t1Buffer();
    expect(buffer.byteLength).toBe(71807);

    await extractPdfPageText(buffer);

    // pdf.js transfers the bytes it is handed; a detached 0-byte buffer here
    // would leave the upload route's AI extraction with nothing to read.
    expect(buffer.byteLength).toBe(71807);
  });

  it("returns pages ordered 1..8 with 1-based positions", async () => {
    const result = await extractPdfPageText(t1Buffer());

    result.pages.forEach((page, index) => {
      expect(page.page).toBe(index + 1);
    });
  });
});
