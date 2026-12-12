// @vitest-environment jsdom
/**
 * EBATT-227 Sprint 3 — CountryOverrideSelect tests.
 *
 * Per SPEC §8.1.D (4 cases):
 *   1. Renders ≥21 options (12 countries + 7 AU states + 2 NZ islands + "Other").
 *   2. onChange fires with (countryCode, regionCode) tuple matching selection.
 *   3. Defaults to resolvedCountry+resolvedRegion when detectedFromProjectContext=true.
 *   4. sessionStorage round-trip on remount.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import { CountryOverrideSelect } from '@/components/hybrid/CountryOverrideSelect';

const STORAGE_KEY = 'ebatt:cost-country-override';

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe('CountryOverrideSelect option set', () => {
  it('renders at least 21 options covering 12 countries + AU states + NZ islands + Other', () => {
    render(
      <CountryOverrideSelect
        resolvedCountry={null}
        resolvedRegion={null}
        detectedFromProjectContext={false}
        setCountry={vi.fn()}
      />,
    );
    const select = screen.getByLabelText('Country override') as HTMLSelectElement;
    expect(select.options.length).toBeGreaterThanOrEqual(21);

    const values = Array.from(select.options).map((o) => o.value);
    // 12 country codes
    for (const c of ['AU', 'NZ', 'FJ', 'TO', 'WS', 'VU', 'SB', 'PG', 'PH', 'ID', 'TH', 'VN']) {
      expect(values).toContain(c);
    }
    // 7 AU states
    for (const s of ['AU:NSW', 'AU:VIC', 'AU:QLD', 'AU:WA', 'AU:SA', 'AU:TAS', 'AU:NT']) {
      expect(values).toContain(s);
    }
    // 2 NZ islands
    for (const i of ['NZ:NI', 'NZ:SI']) {
      expect(values).toContain(i);
    }
    // "Other" sentinel (empty string value)
    expect(values).toContain('');
  });
});

describe('CountryOverrideSelect onChange tuple', () => {
  it('AU:NSW selection fires setCountry("AU", "NSW")', () => {
    const setCountry = vi.fn();
    render(
      <CountryOverrideSelect
        resolvedCountry={null}
        resolvedRegion={null}
        detectedFromProjectContext={false}
        setCountry={setCountry}
      />,
    );
    const select = screen.getByLabelText('Country override') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'AU:NSW' } });
    expect(setCountry).toHaveBeenCalledWith('AU', 'NSW');
  });

  it('FJ (national) selection fires setCountry("FJ", null)', () => {
    const setCountry = vi.fn();
    render(
      <CountryOverrideSelect
        resolvedCountry={null}
        resolvedRegion={null}
        detectedFromProjectContext={false}
        setCountry={setCountry}
      />,
    );
    const select = screen.getByLabelText('Country override') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'FJ' } });
    expect(setCountry).toHaveBeenCalledWith('FJ', null);
  });
});

describe('CountryOverrideSelect default value from auto-detect', () => {
  it('defaults to resolvedCountry+resolvedRegion when detectedFromProjectContext=true', () => {
    render(
      <CountryOverrideSelect
        resolvedCountry="NZ"
        resolvedRegion="NI"
        detectedFromProjectContext={true}
        setCountry={vi.fn()}
      />,
    );
    const select = screen.getByLabelText('Country override') as HTMLSelectElement;
    expect(select.value).toBe('NZ:NI');
  });

  it('shows "Pick a country" caption when not auto-detected', () => {
    render(
      <CountryOverrideSelect
        resolvedCountry={null}
        resolvedRegion={null}
        detectedFromProjectContext={false}
        setCountry={vi.fn()}
      />,
    );
    expect(screen.getByText(/Pick a country/i)).toBeInTheDocument();
  });
});

describe('CountryOverrideSelect sessionStorage persistence', () => {
  it('stores choice and restores on remount', () => {
    const { unmount } = render(
      <CountryOverrideSelect
        resolvedCountry={null}
        resolvedRegion={null}
        detectedFromProjectContext={false}
        setCountry={vi.fn()}
      />,
    );
    const select = screen.getByLabelText('Country override') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'AU:VIC' } });
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBe('AU:VIC');
    unmount();

    render(
      <CountryOverrideSelect
        resolvedCountry={null}
        resolvedRegion={null}
        detectedFromProjectContext={false}
        setCountry={vi.fn()}
      />,
    );
    const restored = screen.getByLabelText('Country override') as HTMLSelectElement;
    expect(restored.value).toBe('AU:VIC');
  });
});
