// @vitest-environment node
/**
 * EBATT-719 Sprint 2 (spec §4.5, §2.7 cases 1–3) — the DV-8 caveat block both package
 * templates mount. No renderer here: the component is a plain function, so its element
 * tree and its null return are asserted directly. Wording itself lives in
 * `batteryReviewCaveat` (Sprint 1, already pinned by its own module test).
 */
import { describe, expect, it } from 'vitest';
import React from 'react';
import { Text, View } from '@react-pdf/renderer';
import type { BatteryReviewState } from '@/lib/batteries/review-caveat';
import { BatteryReviewCaveatPDF } from '../BatteryReviewCaveatPDF';

type TextElement = React.ReactElement<{ children: string }>;
type ViewElement = React.ReactElement<{ children: TextElement }>;

function printedText(state: BatteryReviewState | null | undefined): string {
  const element = BatteryReviewCaveatPDF({ state }) as ViewElement | null;
  expect(element).not.toBeNull();
  const view = element as ViewElement;
  expect(view.type).toBe(View);
  expect(view.props.children.type).toBe(Text);
  return view.props.children.props.children;
}

describe('BatteryReviewCaveatPDF (EBATT-719 Sprint 2)', () => {
  it('should print the caveat for an unreviewed battery', () => {
    expect(printedText('unreviewed')).toBe(
      'Battery data review status: unreviewed - verify against the manufacturer datasheet',
    );
  });

  it('should print the caveat for a flagged battery', () => {
    expect(printedText('flagged')).toBe(
      'Battery data review status: flagged - verify against the manufacturer datasheet',
    );
  });

  it('should map the unavailable state to "not available"', () => {
    expect(printedText('unavailable')).toBe(
      'Battery data review status: not available - verify against the manufacturer datasheet',
    );
  });

  it('should render nothing for a verified battery', () => {
    expect(BatteryReviewCaveatPDF({ state: 'verified' })).toBeNull();
  });

  it('should render nothing when no state was supplied', () => {
    expect(BatteryReviewCaveatPDF({})).toBeNull();
    expect(BatteryReviewCaveatPDF({ state: null })).toBeNull();
  });
});
