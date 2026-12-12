/**
 * SheetText — react-pdf `Text` for drawing-sheet prose, with hyphenation off (EBATT-759, DL-8, Decision point 3 (a)).
 * react-pdf hyphenates by default and printed "oth-ers" in S-02's floor-loading row; a line now breaks only between
 * words. Scoped to the drawing sheets: no global Font.registerHyphenationCallback.
 */
import React from 'react';
import { Text } from '@react-pdf/renderer';

/** react-pdf HyphenationCallback: each word is a single syllable, so it is never split. */
export function keepWordWhole(word: string): string[] {
  return [word];
}

/** react-pdf `Text` with `keepWordWhole` as its hyphenation callback; every other prop passes through. */
export function SheetText(props: React.ComponentProps<typeof Text>): React.ReactElement {
  return <Text hyphenationCallback={keepWordWhole} {...props} />;
}
