import { describe, it, expect } from 'vitest';
import {
  LOAD_PRESETS,
  getPresetById,
  getPresetOptions,
} from '@/lib/hybrid-calculator/load-presets';
import {
  DEFAULT_SUMMER_LOADS,
  DEFAULT_WINTER_LOADS,
} from '@/lib/hybrid-calculator/form-defaults';

describe('load-presets', () => {
  it('has exactly 19 named presets', () => {
    expect(LOAD_PRESETS).toHaveLength(19);
  });

  it.each(LOAD_PRESETS.map(p => [p.id, p]))('preset "%s" has 24 summer and 24 winter values', (_id, preset) => {
    expect(preset.summerLoads).toHaveLength(24);
    expect(preset.winterLoads).toHaveLength(24);
  });

  it.each(LOAD_PRESETS.map(p => [p.id, p]))('preset "%s" has all non-negative values', (_id, preset) => {
    for (const val of preset.summerLoads) {
      expect(val).toBeGreaterThanOrEqual(0);
    }
    for (const val of preset.winterLoads) {
      expect(val).toBeGreaterThanOrEqual(0);
    }
  });

  it('telecom preset matches DEFAULT_SUMMER_LOADS and DEFAULT_WINTER_LOADS', () => {
    const telecom = getPresetById('telecom');
    expect(telecom).toBeDefined();
    expect(telecom!.summerLoads).toEqual(DEFAULT_SUMMER_LOADS);
    expect(telecom!.winterLoads).toEqual(DEFAULT_WINTER_LOADS);
  });

  it('getPresetById returns correct preset for all 19 IDs', () => {
    const expectedIds = [
      'telecom', 'residential', 'commercial', 'industrial',
      'mining-camp', 'island-resort', 'rural-clinic',
      'edge-data-centre', 'agricultural', 'rural-community',
      'tiny-home', 'small-community', 'mid-community',
      'large-community', 'minimal-residential', 'large-residential',
      'small-raps', 'mid-raps', 'large-raps',
    ];
    for (const id of expectedIds) {
      expect(getPresetById(id)?.id).toBe(id);
    }
  });

  it('getPresetById returns undefined for "custom"', () => {
    expect(getPresetById('custom')).toBeUndefined();
  });

  it('getPresetById returns undefined for unknown IDs', () => {
    expect(getPresetById('nonexistent')).toBeUndefined();
    expect(getPresetById('')).toBeUndefined();
  });

  it('getPresetOptions includes all 19 presets plus custom', () => {
    const options = getPresetOptions();
    expect(options).toHaveLength(20);
    const ids = options.map(o => o.id);
    expect(ids).toContain('telecom');
    expect(ids).toContain('residential');
    expect(ids).toContain('commercial');
    expect(ids).toContain('industrial');
    expect(ids).toContain('mining-camp');
    expect(ids).toContain('island-resort');
    expect(ids).toContain('rural-clinic');
    expect(ids).toContain('edge-data-centre');
    expect(ids).toContain('agricultural');
    expect(ids).toContain('rural-community');
    expect(ids).toContain('tiny-home');
    expect(ids).toContain('small-community');
    expect(ids).toContain('mid-community');
    expect(ids).toContain('large-community');
    expect(ids).toContain('minimal-residential');
    expect(ids).toContain('large-residential');
    expect(ids).toContain('small-raps');
    expect(ids).toContain('mid-raps');
    expect(ids).toContain('large-raps');
    expect(ids).toContain('custom');
  });

  it('each preset has non-empty name and description', () => {
    for (const preset of LOAD_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
    }
  });

  it('all preset IDs are unique', () => {
    const ids = LOAD_PRESETS.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('mining camp peak load is between 50-70 kW', () => {
    const preset = getPresetById('mining-camp')!;
    const peak = Math.max(...preset.summerLoads, ...preset.winterLoads);
    expect(peak).toBeGreaterThanOrEqual(50);
    expect(peak).toBeLessThanOrEqual(70);
  });

  it('rural clinic base load is between 1-3 kW (vaccine refrigeration)', () => {
    const preset = getPresetById('rural-clinic')!;
    const nightMin = Math.min(...preset.summerLoads.slice(0, 5));
    expect(nightMin).toBeGreaterThanOrEqual(1);
    expect(nightMin).toBeLessThanOrEqual(3);
  });

  it('edge data centre has near-flat profile (min/max ratio > 0.65)', () => {
    const preset = getPresetById('edge-data-centre')!;
    const allValues = [...preset.summerLoads, ...preset.winterLoads];
    const min = Math.min(...allValues);
    const max = Math.max(...allValues);
    expect(min / max).toBeGreaterThan(0.65);
  });

  it('agricultural preset has strong daytime bias (nighttime < 15% of peak)', () => {
    const preset = getPresetById('agricultural')!;
    const peak = Math.max(...preset.summerLoads);
    const nightAvg = (preset.summerLoads[0] + preset.summerLoads[1] + preset.summerLoads[2] + preset.summerLoads[3]) / 4;
    expect(nightAvg / peak).toBeLessThan(0.15);
  });

  // BUG-FIX-65: each preset carries a sensible nominal DC voltage so that
  // selecting a use case applies the correct battery voltage automatically
  // (previously every preset defaulted to a lethal 400 VDC).
  const VOLTAGE_MAPPING: Array<[string, string]> = [
    ['telecom', '48'],
    ['residential', '48'],
    ['commercial', '48'],
    ['industrial', '220'],
    ['mining-camp', '48'],
    ['island-resort', '48'],
    ['rural-clinic', '48'],
    ['edge-data-centre', '400'],
    ['agricultural', '48'],
    ['rural-community', '48'],
    ['tiny-home', '48'],
    ['small-community', '48'],
    ['mid-community', '48'],
    ['large-community', '48'],
    ['minimal-residential', '48'],
    ['large-residential', '48'],
    ['small-raps', '48'],
    ['mid-raps', '48'],
    ['large-raps', '48'],
  ];

  it.each(VOLTAGE_MAPPING)(
    'preset "%s" has nominalVoltage "%s"',
    (id, expectedVoltage) => {
      const preset = getPresetById(id);
      expect(preset).toBeDefined();
      expect(preset!.nominalVoltage).toBe(expectedVoltage);
    }
  );
});
