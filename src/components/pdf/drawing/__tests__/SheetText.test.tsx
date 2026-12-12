/**
 * EBATT-759 (DL-8) Sprint 2, case 4: SheetText is react-pdf's Text with a hyphenation callback that never splits a
 * word, and passes every other prop through.
 */
import { describe, it, expect } from 'vitest';
import { Text, StyleSheet } from '@react-pdf/renderer';
import { SheetText, keepWordWhole } from '../SheetText';

describe('SheetText (EBATT-759)', () => {
  it('case 4: should return each word whole and render react-pdf Text with keepWordWhole and the given style', () => {
    expect(keepWordWhole('others')).toEqual(['others']);
    const s = StyleSheet.create({ cell: { fontSize: 6 } }).cell;
    const el = SheetText({ style: s, children: 'x' });
    expect(el.type).toBe(Text);
    const props = el.props as { hyphenationCallback: unknown; style: unknown; children: unknown };
    expect(props.hyphenationCallback).toBe(keepWordWhole);
    expect(props.style).toBe(s);
    expect(props.children).toBe('x');
  });
});
