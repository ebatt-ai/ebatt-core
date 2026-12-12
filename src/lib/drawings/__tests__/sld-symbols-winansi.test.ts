/**
 * EBATT-754 (DL-1): the calculator single-line-diagram symbols print without `toWinAnsiText`, so
 * their literals must be characters Helvetica (WinAnsi) has. On 4c7d06f4f the negative terminals
 * were U+2212 and the gap between cell groups U+22EE. Cases S1–S2 of SPEC §5, read from the element
 * tree (no render).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { BatteryCellBlock, BatteryString, SvgLabel } from '../sld-symbols';
import { isWinAnsiText } from '../winansi-text';

/** The string children of every `SvgLabel` in `node`'s element tree, in tree order. */
function labelStrings(node: React.ReactNode, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((n) => labelStrings(n, out));
    return out;
  }
  if (!React.isValidElement(node)) return out;
  const children = (node.props as { children?: React.ReactNode }).children;
  if (node.type === SvgLabel) {
    React.Children.toArray(children).forEach((c) => {
      if (typeof c === 'string') out.push(c);
    });
  }
  labelStrings(children, out);
  return out;
}

describe('SLD symbols print WinAnsi literals (EBATT-754)', () => {
  it('S1: should label a battery cell block "+" and "-"', () => {
    const strings = labelStrings(BatteryCellBlock(0, 0, 20, 40));
    expect(strings).toEqual(['+', '-']);
    expect(strings.every(isWinAnsiText)).toBe(true);
  });

  it('S2: should draw a long battery string with ":" between the cell groups and "-" at the bottom', () => {
    const strings = labelStrings(BatteryString(0, 0, 20, 10, 8));
    expect(strings).toEqual(expect.arrayContaining([':', '-', '+', '20 cells']));
    expect(strings.filter((s) => !isWinAnsiText(s))).toEqual([]);
  });
});
