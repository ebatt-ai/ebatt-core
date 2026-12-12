/**
 * EBATT-754 (DL-1, OD-1): `toWinAnsiText`, the one choke point every drawing-sheet string passes
 * through before Helvetica (WinAnsi) prints it. Cases U1–U7 of SPEC §5.
 *
 * The 221 in U5 is derived by hand (SPEC §2): printable ASCII 0x20–0x7E (95), Latin-1 0xA0–0xFF (96),
 * the 27 code points Windows-1252 assigns to 0x80–0x9F, and tab/LF/CR (3).
 */
import { describe, it, expect } from 'vitest';
import {
  isWinAnsiCodePoint, isWinAnsiText, toWinAnsiText, WINANSI_SUBSTITUTES, WINANSI_UNMAPPED,
} from '../winansi-text';

const WINANSI_CODE_POINT_COUNT = 221;
const BMP_LAST = 0xffff;
const SURROGATE_FIRST = 0xd800;
const SURROGATE_LAST = 0xdfff;

describe('toWinAnsiText (EBATT-754)', () => {
  it('U1: should print the 19-inch cabinet caption with a straight quote and keep the em dash', () => {
    expect(toWinAnsiText('19″ floor cabinet 24U — 20 of 24 RU free'))
      .toBe('19" floor cabinet 24U — 20 of 24 RU free');
  });

  it('U2: should map primes, the minus sign, macron vowels, subscript two, comparisons and the arrow', () => {
    expect(toWinAnsiText('6′ 2″')).toBe('6\' 2"');
    expect(toWinAnsiText('−5 °C')).toBe('-5 °C');
    expect(toWinAnsiText('Ōtāhuhu Māori ĒĪŪ ēīū'))
      .toBe('Otahuhu Maori EIU eiu');
    expect(toWinAnsiText('H₂ ≤ 4 % → vent')).toBe('H2 <= 4 % -> vent');
    expect(toWinAnsiText('≥')).toBe('>=');
  });

  it('U3: should return WinAnsi text as the same string', () => {
    for (const s of [
      'Equipment Rack — Front Elevation – 1:50 • 25 °C × 2 é € µ ™',
      'tab\there\nnew line\r\n',
      '',
    ]) {
      expect(toWinAnsiText(s)).toBe(s);
    }
  });

  it('U4: should write one "?" per unmapped code point, a surrogate pair counting once', () => {
    expect(toWinAnsiText('変電所')).toBe('???');
    expect(toWinAnsiText('\u{1F50B} bank')).toBe(`${WINANSI_UNMAPPED} bank`);
  });

  it('U5: should make every BMP code point WinAnsi-safe and accept exactly 221 code points as is', () => {
    let accepted = 0;
    const unsafe: string[] = [];
    for (let cp = 0; cp <= BMP_LAST; cp++) {
      if (cp >= SURROGATE_FIRST && cp <= SURROGATE_LAST) continue;
      if (isWinAnsiCodePoint(cp)) accepted++;
      if (!isWinAnsiText(toWinAnsiText(String.fromCodePoint(cp)))) unsafe.push(cp.toString(16));
    }
    expect(unsafe).toEqual([]);
    expect(accepted).toBe(WINANSI_CODE_POINT_COUNT);
  });

  it('U6: should key the substitutes on non-WinAnsi characters and map them to WinAnsi text', () => {
    const entries = Object.entries(WINANSI_SUBSTITUTES);
    expect(entries.length).toBeGreaterThan(0);
    for (const [from, to] of entries) {
      expect([...from]).toHaveLength(1);
      expect(isWinAnsiCodePoint(from.codePointAt(0) as number)).toBe(false);
      expect(isWinAnsiText(to)).toBe(true);
    }
  });

  it('U7: should reject the unassigned C1 bytes and accept the em dash', () => {
    expect(isWinAnsiCodePoint(0x81)).toBe(false);
    expect(isWinAnsiCodePoint(0x9d)).toBe(false);
    expect(isWinAnsiCodePoint(0x2014)).toBe(true);
  });
});
