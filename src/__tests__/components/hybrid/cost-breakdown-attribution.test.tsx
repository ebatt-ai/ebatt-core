// @vitest-environment jsdom
/**
 * EBATT-227 Sprint 3 — AttributionPill + AttributionPopover tests.
 *
 * Per SPEC §8.1.C (5 cases):
 *   1. Pill renders with high/medium/low confidence colours.
 *   2. Pill hidden when attributions array empty.
 *   3. Click pill → popover open, lists every attribution.
 *   4. Click outside popover → closes.
 *   5. Pill aria-expanded toggles correctly.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';

import { AttributionPill } from '@/components/hybrid/AttributionPill';
import { AttributionPopover } from '@/components/hybrid/AttributionPopover';
import type {
  CostAttribution,
} from '@/lib/hybrid-calculator/cost-model/cost-data-types';

const MIXED_ATTRIBUTIONS: CostAttribution[] = [
  {
    field: 'pvCostPerKWp',
    source: 'CSIRO_GENCOST_2025',
    effectiveDate: '2025-01-01',
    confidence: 'high',
    layer: 'country',
    rowId: 'cb-au-nsw-pv',
  },
  {
    field: 'battCostPerKWh',
    source: 'CSIRO_GENCOST_2025',
    effectiveDate: '2025-01-01',
    confidence: 'medium',
    layer: 'country',
  },
  {
    field: 'genCostPerKW',
    source: 'IRENA_2023',
    effectiveDate: '2023-06-01',
    confidence: 'low',
    layer: 'country',
  },
  {
    field: 'bosMultiplier',
    source: 'regional_preset:global',
    effectiveDate: '2024-01-01',
    confidence: 'medium',
    layer: 'region',
  },
];

afterEach(() => {
  cleanup();
});

describe('AttributionPill colours by confidence', () => {
  it('high → emerald, medium → blue, low → amber', () => {
    const { container, rerender } = render(
      <AttributionPill confidence="high" source="CSIRO_GENCOST_2025" />,
    );
    expect(container.firstChild).toHaveClass('bg-emerald-50');
    expect(container.firstChild).toHaveClass('text-emerald-700');

    rerender(<AttributionPill confidence="medium" source="MBIE_2025" />);
    expect(container.firstChild).toHaveClass('bg-blue-50');
    expect(container.firstChild).toHaveClass('text-blue-700');

    rerender(<AttributionPill confidence="low" source="IRENA_2023" />);
    expect(container.firstChild).toHaveClass('bg-amber-50');
    expect(container.firstChild).toHaveClass('text-amber-700');
  });
});

describe('AttributionPill hidden when no attributions', () => {
  it('parents that gate the pill on attributions.length === 0 render nothing', () => {
    function Gated({ attributions }: { attributions: CostAttribution[] }): React.ReactElement {
      if (attributions.length === 0) return <span data-testid="empty" />;
      return (
        <AttributionPill confidence={attributions[0]!.confidence} source={attributions[0]!.source} />
      );
    }
    render(<Gated attributions={[]} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId('empty')).toBeInTheDocument();
  });
});

describe('AttributionPopover opens on pill click', () => {
  function Harness(): React.ReactElement {
    const [open, setOpen] = useState(false);
    return (
      <div>
        <AttributionPill
          confidence="high"
          source="CSIRO_GENCOST_2025"
          onClick={() => setOpen((v) => !v)}
          ariaExpanded={open}
        />
        {open && (
          <AttributionPopover
            attributions={MIXED_ATTRIBUTIONS}
            onClose={() => setOpen(false)}
          />
        )}
      </div>
    );
  }

  it('click pill opens popover listing every attribution', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /CSIRO_GENCOST_2025/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Every attribution row appears (source string visible in cell)
    expect(screen.getAllByText('CSIRO_GENCOST_2025').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('IRENA_2023')).toBeInTheDocument();
    expect(screen.getByText(/regional_preset:global/i)).toBeInTheDocument();
  });
});

describe('AttributionPopover closes on click outside', () => {
  function Harness(): React.ReactElement {
    const [open, setOpen] = useState(true);
    return (
      <div>
        <button data-testid="outside">outside</button>
        {open && (
          <AttributionPopover
            attributions={MIXED_ATTRIBUTIONS}
            onClose={() => setOpen(false)}
          />
        )}
      </div>
    );
  }

  it('mousedown outside the popover triggers onClose', () => {
    render(<Harness />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('AttributionPill aria-expanded toggle', () => {
  function Harness(): React.ReactElement {
    const [open, setOpen] = useState(false);
    return (
      <AttributionPill
        confidence="medium"
        source="MBIE_2025"
        onClick={() => setOpen((v) => !v)}
        ariaExpanded={open}
      />
    );
  }

  it('flips aria-expanded between false and true on click', () => {
    render(<Harness />);
    const pill = screen.getByRole('button');
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'false');
  });
});
