/**
 * CSV helpers for the interview export (EBATT-726 Sprint 3; SPEC §4.3, Decision 7, A8).
 * RFC 4180 quoting plus spreadsheet-formula neutralisation: a cell whose first non-whitespace
 * character is = + - @, or whose first character is a TAB or CR, gains a leading apostrophe so a
 * spreadsheet treats it as text. Only strings are neutralised, so the number -1 stays a number's
 * rendering while the string "-1" is inert. The helpers live here rather than in
 * `src/lib/api/csv.ts` because Decision 8 declines the lift for this spec; nothing here logs, reads
 * a database or knows an interview record.
 */

export type CsvCell = string | number | boolean | null | undefined;

/** Leading characters a spreadsheet evaluates; TAB and CR open a cell too (Decision 7). */
const FORMULA_LEAD = "=+-@";

/** A8: a leading TAB or CR, or a first non-whitespace character in = + - @, needs a leading '. */
function needsNeutralising(value: string): boolean {
  if (value.startsWith("\t") || value.startsWith("\r")) return true;
  const lead = value.trimStart().charAt(0);
  return lead !== "" && FORMULA_LEAD.includes(lead);
}

/** RFC 4180 quoting; only a STRING is neutralised, so a number -1 stays -1 (SPEC §5 S2 case 3). */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return String(value);
  const cell = needsNeutralising(value) ? `'${value}` : value;
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/** Header line plus one line per row, CRLF-separated, ending in CRLF (RFC 4180). */
export function csvDocument(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [header, ...rows].map((cells) => cells.map(csvCell).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** A8: 200 attachment, text/csv; charset=utf-8, private no-store and nosniff. */
export function csvAttachment(body: string, fileName: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
