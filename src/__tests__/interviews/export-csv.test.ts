/**
 * EBATT-726 Sprint 3 (SPEC §4.3, Decision 7, A8): `csvCell`, `csvDocument` and `csvAttachment`.
 * Plain vitest over plain strings: no D1, no mocks, no snapshot (A9). Pins the RFC 4180 quoting, the
 * formula/inert-prefix neutralisation (including the number-vs-string distinction), the CRLF
 * document shape and the attachment headers.
 */
import { describe, expect, it } from "vitest";
import { csvAttachment, csvCell, csvDocument } from "@/lib/interviews/export-csv";

describe("EBATT-726 csvCell", () => {
  it("renders empty cells, numbers and booleans without neutralising a number", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(42)).toBe("42");
    expect(csvCell(-1)).toBe("-1");
    expect(csvCell(true)).toBe("true");
  });

  it("quotes commas, quotes, LF and CR per RFC 4180", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(csvCell("line one\nline two")).toBe('"line one\nline two"');
    expect(csvCell("line one\rline two")).toBe('"line one\rline two"');
  });

  it("neutralises a formula lead, a leading TAB or CR, and a leading string minus", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell("\tvalue")).toBe("'\tvalue");
    // A leading CR is neutralised first and then RFC 4180-quoted, because CR opens a new record.
    expect(csvCell("\rvalue")).toBe("\"'\rvalue\"");
    expect(csvCell("  =SUM(A1)")).toBe("'  =SUM(A1)");
  });

  it("prefixes before quoting, so a neutralised comma-bearing cell stays inert", () => {
    expect(csvCell("=A,B")).toBe("\"'=A,B\"");
    expect(csvCell("  +SUM(A1),x")).toBe("\"'  +SUM(A1),x\"");
  });
});

describe("EBATT-726 csvDocument", () => {
  it("joins the header and rows with CRLF and ends in CRLF", () => {
    expect(csvDocument(["answerText", "disposition"], [["x,y", "answered"], [null, "declined"]]))
      .toBe('answerText,disposition\r\n"x,y",answered\r\n,declined\r\n');
    expect(csvDocument(["a", "b"], [])).toBe("a,b\r\n");
  });
});

describe("EBATT-726 csvAttachment", () => {
  it("returns a 200 text/csv attachment with no-store and nosniff", () => {
    const response = csvAttachment("a\r\n", "interview-export.csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="interview-export.csv"');
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
