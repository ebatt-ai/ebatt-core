// @vitest-environment jsdom
/**
 * CyclingInputs — the CYC-1 cycling panel and its parser (EBATT-952 Sprint 2).
 *
 * Cases 1–3 of the plan's amendment 1(a): the panel reveal and placeholders,
 * the default body staying `{ chemistry }` only, and the omit-never-clamp
 * parsing rules (including `"0"` and `"150"`).
 */
import React, { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

import {
  CyclingInputs,
  DEFAULT_CYCLING_SELECTION,
  toCyclingBody,
  type CyclingSelection,
} from '@/components/hybrid/quick-design/CyclingInputs';

afterEach(() => {
  cleanup();
});

function ControlledPanel(): React.ReactElement {
  const [value, setValue] = useState<CyclingSelection>(DEFAULT_CYCLING_SELECTION);
  return <CyclingInputs value={value} onChange={setValue} />;
}

function selection(overrides: Partial<CyclingSelection>): CyclingSelection {
  return { ...DEFAULT_CYCLING_SELECTION, ...overrides };
}

describe('CyclingInputs panel', () => {
  it('reveals the 100 h field and required placeholders when VRLA is chosen', () => {
    render(<ControlledPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Cycling details (optional)' }));

    expect(screen.getByRole('button', { name: 'LFP (lithium)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByLabelText('100 h capacity (Ah)')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Maximum depth of discharge (%)')).toHaveAttribute(
      'placeholder',
      '80 (method default)',
    );
    expect(screen.getByLabelText('Daily depth of discharge (%)')).toHaveAttribute(
      'placeholder',
      '80 (method default)',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Lead-acid (VRLA)' }));

    expect(screen.getByLabelText('100 h capacity (Ah)')).toBeInTheDocument();
    expect(screen.getByLabelText('Maximum depth of discharge (%)')).toHaveAttribute(
      'placeholder',
      'required',
    );
    expect(screen.getByLabelText('Daily depth of discharge (%)')).toHaveAttribute(
      'placeholder',
      'required',
    );
  });
});

describe('toCyclingBody', () => {
  it('omits cycling entirely for the default selection', () => {
    const body = toCyclingBody(DEFAULT_CYCLING_SELECTION);

    expect(body).toEqual({ chemistry: 'lithium' });
    expect('cycling' in body).toBe(false);
  });

  it('converts entered depths and a complete cycle-life group', () => {
    const body = toCyclingBody(
      selection({
        maxDepthOfDischarge: '60',
        dailyDepthOfDischargeLimit: '60',
        cycleLifeCycles: '4000',
        cycleLifeRateC: '1',
        cycleLifeTemperatureC: '25',
        cycleLifeDepth: '80',
        cycleLifeEndOfHealth: '80',
        designLifeYears: '10',
      }),
    );

    expect(body.cycling?.maxDepthOfDischarge).toBe(0.6);
    expect(body.cycling?.dailyDepthOfDischargeLimit).toBe(0.6);
    expect(body.cycling?.cycleLife).toEqual({
      cycles: 4000,
      rateC: 1,
      temperatureC: 25,
      depthOfDischarge: 0.8,
      endOfHealthFraction: 0.8,
    });
    expect(body.cycling?.designLifeYears).toBe(10);
  });

  it('omits a blank depth and a partial cycle-life group', () => {
    const body = toCyclingBody(
      selection({
        maxDepthOfDischarge: '',
        dailyDepthOfDischargeLimit: '50',
        cycleLifeCycles: '4000',
        cycleLifeRateC: '1',
        cycleLifeTemperatureC: '25',
        cycleLifeDepth: '80',
      }),
    );

    expect(body.cycling?.maxDepthOfDischarge).toBeUndefined();
    expect(body.cycling?.dailyDepthOfDischargeLimit).toBe(0.5);
    expect(body.cycling?.cycleLife).toBeUndefined();
  });

  it('omits zero and over-100 percents instead of clamping or defaulting', () => {
    const body = toCyclingBody(
      selection({ maxDepthOfDischarge: '0', dailyDepthOfDischargeLimit: '150' }),
    );

    expect(body).toEqual({ chemistry: 'lithium' });
    expect('cycling' in body).toBe(false);
  });

  it('emits the 100 h basis for lead-acid and omits it for lithium (F1)', () => {
    const vrla = toCyclingBody(selection({ chemistry: 'vrla', ratedAh100h: '1200' }));
    expect(vrla.cycling?.ratedAh100h).toBe(1200);

    const vla = toCyclingBody(selection({ chemistry: 'vla', ratedAh100h: '1200' }));
    expect(vla.cycling?.ratedAh100h).toBe(1200);

    const lithium = toCyclingBody(selection({ chemistry: 'lithium', ratedAh100h: '1200' }));
    expect(lithium).toEqual({ chemistry: 'lithium' });
    expect('cycling' in lithium).toBe(false);
  });
});

describe('CyclingInputs input modes', () => {
  it('offers a minus sign on the cycle-life temperature but stays decimal on depths (F2)', () => {
    render(<ControlledPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Cycling details (optional)' }));

    expect(screen.getByLabelText('Cycle life temperature (°C)')).toHaveAttribute(
      'inputmode',
      'text',
    );
    expect(screen.getByLabelText('Maximum depth of discharge (%)')).toHaveAttribute(
      'inputmode',
      'decimal',
    );
  });
});
