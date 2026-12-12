// @vitest-environment jsdom
/**
 * EBATT-952 Sprint 4 — the CYC-1 sizing is cleared by exactly the edits that
 * change the battery bank: a battery-field update and a load-preset change.
 * PV, generator and topology edits leave it alone.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useHybridForm } from '@/hooks/useHybridForm';
import { createDefaultFormState } from '@/lib/hybrid-calculator/form-defaults';
import type { QuickDesignBatterySizing } from '@/lib/hybrid-calculator/auto-sizer/types';

const SIZING: QuickDesignBatterySizing = {
  methodVersion: 'CYC-1',
  standard: 'AS/NZS 4509.2:2010',
  governingCheck: 'energy-storage',
  designTemperatureC: 29.2,
  systemVoltage: 48,
  installedAh: 500,
  batteryKWh: 24,
  nBatt: 5,
  socMin: 0.2,
  batteryShare: 0.5,
  designMarginNote: null,
  provisional: null,
  warnings: [],
  notChecked: [],
  chemistry: 'lithium',
  autonomyHours: 12,
  ratedAh100h: null,
};

afterEach(() => {
  cleanup();
});

describe('useHybridForm cyclingSizing clearing (EBATT-952)', () => {
  it('defaults cyclingSizing to null', () => {
    expect(createDefaultFormState().cyclingSizing).toBeNull();
  });

  it('clears the carried sizing on a battery-field update', () => {
    const { result } = renderHook(() => useHybridForm());

    act(() => result.current.updateField('cyclingSizing', SIZING));
    expect(result.current.formState.cyclingSizing).toBe(SIZING);

    act(() => result.current.handleBatteryUpdate('nominalCapacity', '900'));
    expect(result.current.formState.cyclingSizing).toBeNull();
  });

  it('clears the carried sizing on a load-preset change', () => {
    const { result } = renderHook(() => useHybridForm());

    act(() => result.current.updateField('cyclingSizing', SIZING));
    act(() => result.current.handlePresetChange('residential'));
    expect(result.current.formState.cyclingSizing).toBeNull();
  });

  it('leaves the carried sizing on PV and generator edits', () => {
    const { result } = renderHook(() => useHybridForm());

    act(() => result.current.updateField('cyclingSizing', SIZING));
    act(() => result.current.handlePVUpdate('tilt', '20'));
    expect(result.current.formState.cyclingSizing).toBe(SIZING);

    act(() => result.current.handleGeneratorUpdate('nominalCapacity', '70'));
    expect(result.current.formState.cyclingSizing).toBe(SIZING);
  });
});
