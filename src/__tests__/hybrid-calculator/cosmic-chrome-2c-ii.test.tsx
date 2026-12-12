// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import { PVInputPanel } from '@/components/hybrid/PVInputPanel';
import { BatteryInputPanel } from '@/components/hybrid/BatteryInputPanel';
import { GeneratorInputPanel } from '@/components/hybrid/GeneratorInputPanel';
import { SystemConfigPanel } from '@/components/hybrid/SystemConfigPanel';
import { CountryOverrideSelect } from '@/components/hybrid/CountryOverrideSelect';

import { DEFAULT_PV, DEFAULT_BATTERY, DEFAULT_GENERATOR } from '@/lib/hybrid-calculator/form-defaults';
import type { ControlMode } from '@/lib/hybrid-calculator/engine/types';

afterEach(cleanup);

describe('Sprint 2c-ii cosmic chrome hooks', () => {
  it('PVInputPanel renders hybrid-pv-input-panel hook class and section hook', () => {
    const { container } = render(
      <PVInputPanel pv={DEFAULT_PV} onUpdate={vi.fn()} latitude="" longitude="" />
    );
    expect(container.querySelector('.hybrid-pv-input-panel')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-pv-input-panel__section[data-section="system"]')).toBeInTheDocument();
  });

  it('BatteryInputPanel renders hybrid-battery-input-panel hook class and add-row button', () => {
    const { container } = render(
      <BatteryInputPanel battery={DEFAULT_BATTERY} controlMode={1 as ControlMode} onUpdate={vi.fn()} />
    );
    expect(container.querySelector('.hybrid-battery-input-panel')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-battery-input-panel__add-row[data-state]')).toBeInTheDocument();
  });

  it('GeneratorInputPanel renders hybrid-generator-input-panel hook class', () => {
    const { container } = render(
      <GeneratorInputPanel generator={DEFAULT_GENERATOR} onUpdate={vi.fn()} />
    );
    expect(container.querySelector('.hybrid-generator-input-panel')).toBeInTheDocument();
  });

  it('SystemConfigPanel renders hybrid-system-config-panel hook class and search button', () => {
    const { container } = render(
      <SystemConfigPanel
        latitude=""
        longitude=""
        controlMode={1 as ControlMode}
        isControlModeEnabled={true}
        onLatitudeChange={vi.fn()}
        onLongitudeChange={vi.fn()}
        onControlModeChange={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-system-config-panel')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-system-config-panel__search-btn[data-state]')).toBeInTheDocument();
  });

  it('CountryOverrideSelect renders hybrid-country-override hook class and select hook', () => {
    const { container } = render(
      <CountryOverrideSelect
        resolvedCountry={null}
        resolvedRegion={null}
        detectedFromProjectContext={false}
        setCountry={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-country-override')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-country-override__select')).toBeInTheDocument();
  });
});
