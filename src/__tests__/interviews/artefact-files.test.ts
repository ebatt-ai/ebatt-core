/**
 * EBATT-727 Sprint 1 (SPEC §5 cases 1-8, plan Phase 5): the pure file rules. Every fixture is built
 * here as bytes — no file on disk — so the case that matters most (HTML bytes named `fake.pdf`) can
 * never pass because of a fixture the tree happens to hold. Synthetic content only (`ra727`, A8).
 */
import { describe, expect, it } from "vitest";
import {
  ARTEFACT_SNIFF_BYTES,
  INTERVIEW_ARTEFACT_ACCEPT,
  INTERVIEW_ARTEFACT_KINDS,
  INTERVIEW_ARTEFACT_MAX_BYTES,
  INTERVIEW_ARTEFACT_MAX_FILES,
  artefactExtension,
  artefactFileName,
  classifyArtefactFile,
  type ArtefactFileFacts,
} from "@/lib/interviews/artefact-files";

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
const bytes = (list: number[]): Uint8Array => Uint8Array.from(list);

const PDF = bytes(ascii("%PDF-1.7\nra727 synthetic page\n"));
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x0d]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP = bytes([...ascii("RIFF"), 0x24, 0x00, 0x00, 0x00, ...ascii("WEBP")]);
const CSV = bytes(ascii("name,price\nra727,1200\nra727,2400\n"));
const ZIP = bytes([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
const HTML = bytes(ascii("<html><body>ra727</body></html>"));

const facts = (name: string, type: string, body: Uint8Array, size = body.length): ArtefactFileFacts =>
  ({ name, type, size, head: body });

describe("EBATT-727 Sprint 1 — artefact file rules", () => {
  it("case 1: accepts one fixture per kind and returns the canonical type and extension", () => {
    const accepted: [string, string, Uint8Array, string, string, string][] = [
      ["quote.pdf", "application/pdf", PDF, "pdf", "application/pdf", "pdf"],
      ["site.png", "image/png", PNG, "png", "image/png", "png"],
      ["panel.jpg", "image/jpeg", JPEG, "jpeg", "image/jpeg", "jpg"],
      ["panel.jpeg", "image/jpeg", JPEG, "jpeg", "image/jpeg", "jpeg"],
      ["bom.webp", "image/webp", WEBP, "webp", "image/webp", "webp"],
      ["prices.csv", "text/csv", CSV, "csv", "text/csv", "csv"],
      ["line.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ZIP, "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
      ["terms.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ZIP,
        "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
    ];
    for (const [name, type, body, kind, contentType, extension] of accepted) {
      expect(classifyArtefactFile(facts(name, type, body)), name).toEqual({
        ok: true, kind, contentType, extension, fileName: name,
      });
    }
  });

  it("case 2: a .csv declared with the Excel type, text/plain or no type is accepted as text/csv", () => {
    for (const type of ["application/vnd.ms-excel", "text/plain", "", "text/csv; charset=utf-8"]) {
      expect(classifyArtefactFile(facts("prices.csv", type, CSV)), type).toMatchObject({
        ok: true, kind: "csv", contentType: "text/csv",
      });
    }
  });

  it("case 3: an HTML page, and bytes or types that disagree with the name, are refused", () => {
    expect(classifyArtefactFile(facts("page.html", "text/html", HTML))).toEqual({
      ok: false, problem: "file_type_not_accepted",
    });
    // The magic check: HTML bytes named `fake.pdf` and declared as a PDF.
    expect(classifyArtefactFile(facts("fake.pdf", "application/pdf", HTML))).toEqual({
      ok: false, problem: "file_type_not_accepted",
    });
    // A real PDF whose declared type names another kind.
    expect(classifyArtefactFile(facts("x.pdf", "image/png", PDF))).toEqual({
      ok: false, problem: "file_type_not_accepted",
    });
    // A NUL byte disqualifies the CSV branch's "no NUL in the head" rule.
    expect(classifyArtefactFile(facts("prices.csv", "text/csv", bytes([0x61, 0x00, 0x62])))).toEqual({
      ok: false, problem: "file_type_not_accepted",
    });
  });

  it("case 4: size 0 is empty, the cap is accepted and one byte more is too large", () => {
    expect(classifyArtefactFile(facts("quote.pdf", "application/pdf", PDF, 0))).toEqual({
      ok: false, problem: "file_empty",
    });
    expect(classifyArtefactFile(facts("quote.pdf", "application/pdf", PDF, INTERVIEW_ARTEFACT_MAX_BYTES)))
      .toMatchObject({ ok: true, kind: "pdf" });
    expect(
      classifyArtefactFile(facts("quote.pdf", "application/pdf", PDF, INTERVIEW_ARTEFACT_MAX_BYTES + 1)),
    ).toEqual({ ok: false, problem: "file_too_large" });
    expect(INTERVIEW_ARTEFACT_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(INTERVIEW_ARTEFACT_MAX_FILES).toBe(20);
    expect(ARTEFACT_SNIFF_BYTES).toBe(1024);
  });

  it("case 5: no extension and .HEIC are refused, an upper-case .PDF is accepted as pdf", () => {
    expect(classifyArtefactFile(facts("quote", "application/pdf", PDF))).toEqual({
      ok: false, problem: "file_type_not_accepted",
    });
    expect(classifyArtefactFile(facts("photo.heic", "image/heic", bytes([0x00, 0x00, 0x00, 0x18])))).toEqual({
      ok: false, problem: "file_type_not_accepted",
    });
    expect(classifyArtefactFile(facts("QUOTE.PDF", "application/pdf", PDF))).toMatchObject({
      ok: true, kind: "pdf", extension: "pdf",
    });
  });

  it("case 6: the stored name is the last segment, cleaned, cut to 200 chars and never empty", () => {
    expect(artefactFileName("C:\\a\\b\\quote.pdf", "pdf")).toBe("quote.pdf");
    expect(artefactFileName("/tmp/dir/quote.pdf", "pdf")).toBe("quote.pdf");
    expect(artefactFileName("quo\u0000te\u001f.pdf", "pdf")).toBe("quote.pdf");
    expect(artefactFileName("q".repeat(300) + ".pdf", "pdf")).toHaveLength(200);
    expect(artefactFileName("   ", "pdf")).toBe("upload.pdf");
    expect(artefactFileName("", "png")).toBe("upload.png");
  });

  it("case 7: the accept list is exactly the table's extensions, in order", () => {
    expect(INTERVIEW_ARTEFACT_ACCEPT).toBe(".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx,.docx");
    expect(INTERVIEW_ARTEFACT_KINDS.map((entry) => entry.kind)).toEqual([
      "pdf", "png", "jpeg", "webp", "csv", "xlsx", "docx",
    ]);
  });

  it("case 8: a canonical type maps to its first extension, an unknown type to null", () => {
    expect(artefactExtension("application/pdf")).toBe("pdf");
    expect(artefactExtension("image/jpeg")).toBe("jpg");
    expect(artefactExtension("text/csv")).toBe("csv");
    expect(artefactExtension("text/html")).toBeNull();
  });
});
