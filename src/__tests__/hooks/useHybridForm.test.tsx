// @vitest-environment jsdom
/**
 * Tests for BUG-FIX-65 — useHybridForm preset → battery.nominalVoltage wiring.
 *
 * Pins behaviour: switching the load-profile preset applies the preset's
 * nominal DC voltage to the battery form state. Selecting "custom" must NOT
 * mutate battery.nominalVoltage (custom signals user-edited cells, not a
 * voltage change).
 */
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';

import { useHybridForm } from '@/hooks/useHybridForm';

describe('useHybridForm — preset applies battery.nominalVoltage (BUG-FIX-65)', () => {
  it('initial formState.battery.nominalVoltage is "48" (telecom default)', () => {
    const { result } = renderHook(() => useHybridForm());
    expect(result.current.formState.battery.nominalVoltage).toBe('48');
  });

  it('handlePresetChange("industrial") sets battery.nominalVoltage to "220"', () => {
    const { result } = renderHook(() => useHybridForm());
    act(() => {
      result.current.handlePresetChange('industrial');
    });
    expect(result.current.formState.battery.nominalVoltage).toBe('220');
  });

  it('handlePresetChange("edge-data-centre") sets battery.nominalVoltage to "400"', () => {
    const { result } = renderHook(() => useHybridForm());
    act(() => {
      result.current.handlePresetChange('edge-data-centre');
    });
    expect(result.current.formState.battery.nominalVoltage).toBe('400');
  });

  it('handlePresetChange("rural-community") sets battery.nominalVoltage to "48"', () => {
    const { result } = renderHook(() => useHybridForm());
    // First switch away to confirm it actually changes back
    act(() => {
      result.current.handlePresetChange('industrial');
    });
    act(() => {
      result.current.handlePresetChange('rural-community');
    });
    expect(result.current.formState.battery.nominalVoltage).toBe('48');
  });

  it('handlePresetChange("custom") does NOT mutate battery.nominalVoltage', () => {
    const { result } = renderHook(() => useHybridForm());
    // Set a non-default voltage first via "industrial"
    act(() => {
      result.current.handlePresetChange('industrial');
    });
    expect(result.current.formState.battery.nominalVoltage).toBe('220');

    // Switching to "custom" must leave the voltage untouched
    act(() => {
      result.current.handlePresetChange('custom');
    });
    expect(result.current.formState.battery.nominalVoltage).toBe('220');
    expect(result.current.formState.loadPreset).toBe('custom');
  });
});
