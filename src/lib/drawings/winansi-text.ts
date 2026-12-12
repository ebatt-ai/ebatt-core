/**
 * EBATT-754 (DL-1, owner ruling OD-1): drawing-sheet text made safe for the PDF's standard fonts.
 *
 * The drawing PDF prints in Helvetica, unembedded, encoded as WinAnsi (Windows-1252). A character
 * outside that set prints as another one: "19″ floor cabinet 24U" printed "193floor cabinet 24U"
 * on the live E-01. Every string DrawingSheetPDF and TitleBlock print passes through `toWinAnsiText`,
 * the one choke point OD-1 asks for. Known characters map to their nearest WinAnsi form; any other
 * character outside the set prints as "?", the EBATT-547 `toWinAnsi` precedent (that one is bound
 * to pdf-lib, so it is not reused here). Stored data and the DXF are not touched.
 */

/** The 27 code points Windows-1252 assigns to bytes 0x80–0x9F (the other five bytes are unused). */
const WINANSI_C1: ReadonlySet<number> = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d,
  0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e,
  0x0178,
]);
/** Tab, line feed and carriage return are layout, not glyphs: passed through unchanged. */
const LAYOUT_CONTROLS: ReadonlySet<number> = new Set([0x09, 0x0a, 0x0d]);
const ASCII_PRINTABLE_FIRST = 0x20;
const ASCII_PRINTABLE_LAST = 0x7e;
const LATIN1_FIRST = 0xa0;
const LATIN1_LAST = 0xff;

/** What a character outside WinAnsi with no mapping prints as (EBATT-547 precedent). */
export const WINANSI_UNMAPPED = '?';

/** OD-1's known characters and EBATT-547's set, each mapped to WinAnsi text. Escapes, so the
 *  literal guard sees the keys as mapped characters and nothing else in this file. */
export const WINANSI_SUBSTITUTES: Readonly<Record<string, string>> = {
  '\u2033': '"', // double prime (inch)
  '\u2032': "'", // prime (foot)
  '\u2212': '-', // minus sign
  '\u0101': 'a', '\u0113': 'e', '\u012b': 'i', '\u014d': 'o', '\u016b': 'u', // macron vowels
  '\u0100': 'A', '\u0112': 'E', '\u012a': 'I', '\u014c': 'O', '\u016a': 'U',
  '\u2082': '2', // subscript two
  '\u2264': '<=', '\u2265': '>=', '\u2192': '->', // less/greater-or-equal, rightwards arrow
};

/** True when Helvetica's WinAnsi encoding has a glyph (or a layout control) for `cp`. */
export function isWinAnsiCodePoint(cp: number): boolean {
  return (cp >= ASCII_PRINTABLE_FIRST && cp <= ASCII_PRINTABLE_LAST)
    || (cp >= LATIN1_FIRST && cp <= LATIN1_LAST)
    || WINANSI_C1.has(cp)
    || LAYOUT_CONTROLS.has(cp);
}

/** True when every character of `text` is WinAnsi-safe. Iterates code points, not UTF-16 units. */
export function isWinAnsiText(text: string): boolean {
  for (const ch of text) if (!isWinAnsiCodePoint(ch.codePointAt(0) as number)) return false;
  return true;
}

/** `text` with every character Helvetica lacks replaced (OD-1); WinAnsi text is returned as is. */
export function toWinAnsiText(text: string): string {
  if (isWinAnsiText(text)) return text;
  let out = '';
  for (const ch of text) {
    out += isWinAnsiCodePoint(ch.codePointAt(0) as number) ? ch : (WINANSI_SUBSTITUTES[ch] ?? WINANSI_UNMAPPED);
  }
  return out;
}
