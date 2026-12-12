import { describe, it, expect } from 'vitest';
import {
  buildDutyCycleProfile,
  buildRequirementsFromExtraction,
  normaliseStandard,
} from '../extraction-to-requirements';
import { STANDARD_CODES } from '@/lib/project-context/schemas';

/** SPEC §8.A.1 ORACLE_EXTRACTION — a correct extraction of the sample spec. */
const ORACLE_EXTRACTION = {
  projectType: 'substation',
  systemVoltage: 108,
  backupDuration: 8,
  preferredChemistry: 'VRLA',
  complianceStandards: ['IEEE 485-2020', 'IEEE 1188 (latest)', 'IEEE 1375 (latest)'],
  agingFactor: 1.25,
  designMarginPercent: 15,
  designLifeYears: 10,
  ambientTemperature: 15,
  totalContinuousLoad: 23.15,
};
/** SPEC §8.A.1 ORACLE_EXPECTED. */
const ORACLE_EXPECTED = {
  application: 'substation', systemVoltageV: 108, backupTimeMinutes: 480, chemistryPreference: 'VRLA',
  standards: ['IEEE-485', 'IEEE-1375'], agingFactor: 1.25, designMarginFactor: 1.15,
  designLifeYears: 10, sizingTemperatureC: 15,
  loadProfile: { presetId: null, steps: [{ durationMinutes: 480, loadKw: 2.5002, label: 'Total continuous load' }] },
};

describe('buildRequirementsFromExtraction', () => {
  it('T4-1: maps the oracle extraction to the expected values with the card upload as source', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({ params: ORACLE_EXTRACTION, uploadId: 'up-1' });
    expect(body?.values).toEqual(ORACLE_EXPECTED);
    expect(body?.source).toBe('spec:up-1');
    expect(body?.fieldSources).toBeUndefined();
    expect(unmapped).toContainEqual({ key: 'complianceStandards', value: 'IEEE 1188 (latest)' });
    expect(unmapped.map((u) => u.key)).not.toContain('totalContinuousLoad');
  });

  it('T4-2: maps ambientTemperature to sizingTemperatureC and never to temperatureRangeC', () => {
    const { body } = buildRequirementsFromExtraction({ params: { ambientTemperature: 25 }, uploadId: 'up-1' });
    expect(body?.values.sizingTemperatureC).toBe(25);
    expect(body?.values).not.toHaveProperty('temperatureRangeC');
  });

  it('T4-4: reports an out-of-bounds agingFactor as unmapped instead of writing it', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { agingFactor: 3, systemVoltage: 108 }, uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('agingFactor');
    expect(unmapped).toContainEqual({ key: 'agingFactor', value: '3' });
  });

  it('T4-5: sets a field source only for fields that came from another upload', () => {
    const { body } = buildRequirementsFromExtraction({
      params: { agingFactor: 1.25, systemVoltage: 108 },
      uploadId: 'up-1',
      sourceMap: { agingFactor: { uploadId: 'up-2' }, systemVoltage: { uploadId: 'up-1' } },
    });
    expect(body?.fieldSources).toEqual({ agingFactor: 'spec:up-2' });
  });

  it('T4-6: resolves a conflict to the last source by default and to the chosen source otherwise', () => {
    const conflicts = [{ field: 'systemVoltage', sources: [{ value: 108, uploadId: 'up-1' }, { value: 110, uploadId: 'up-2' }] }];
    const params = { systemVoltage: 108 };
    const byDefault = buildRequirementsFromExtraction({ params, uploadId: 'up-1', conflicts });
    expect(byDefault.body?.values.systemVoltageV).toBe(110);
    expect(byDefault.body?.fieldSources).toEqual({ systemVoltageV: 'spec:up-2' });
    const chosen = buildRequirementsFromExtraction({ params, uploadId: 'up-1', conflicts, resolutions: { systemVoltage: 0 } });
    expect(chosen.body?.values.systemVoltageV).toBe(108);
    expect(chosen.body?.fieldSources).toBeUndefined();
  });

  it.each([
    ['T4-7', { totalContinuousLoad: 2500 }, 'totalContinuousLoad'],
    ['T4-8', { projectType: 'renewable' }, 'projectType'],
  ])('%s: returns no body when nothing maps, and lists the key as unmapped', (_id, params, key) => {
    const { body, unmapped } = buildRequirementsFromExtraction({ params, uploadId: 'up-1' });
    expect(body).toBeNull();
    expect(unmapped.map((u) => u.key)).toContain(key);
  });
});

describe('EBATT-554 continuous load → loadProfile', () => {
  it.each([
    ['without a backup duration', { systemVoltage: 108, totalContinuousLoad: 23.15 }],
    ['without a system voltage', { backupDuration: 8, totalContinuousLoad: 23.15 }],
  ])('T4-9: lists the load as not saved, exactly once, %s', (_case, params) => {
    const { body, unmapped } = buildRequirementsFromExtraction({ params, uploadId: 'up-1' });
    expect(body?.values).not.toHaveProperty('loadProfile');
    expect(unmapped).toContainEqual({ key: 'totalContinuousLoad', value: '23.15' });
    expect(unmapped.filter((u) => u.key === 'totalContinuousLoad')).toHaveLength(1);
  });

  it('T4-10: cites the load\'s upload as the loadProfile source when it came from another upload', () => {
    const { body } = buildRequirementsFromExtraction({
      params: ORACLE_EXTRACTION, uploadId: 'up-1', sourceMap: { totalContinuousLoad: { uploadId: 'up-2' } },
    });
    expect(body?.fieldSources).toEqual({ loadProfile: 'spec:up-2' });
  });

  it.each([
    ['a zero load', { ...ORACLE_EXTRACTION, totalContinuousLoad: 0 }, '0'],
    ['a backup that rounds to 0 minutes', { systemVoltage: 108, backupDuration: 0.001, totalContinuousLoad: 23.15 }, '23.15'],
  ])('T4-11: lists %s as not saved instead of writing an invalid step', (_case, params, value) => {
    const { body, unmapped } = buildRequirementsFromExtraction({ params, uploadId: 'up-1' });
    expect(body?.values).not.toHaveProperty('loadProfile');
    expect(unmapped).toContainEqual({ key: 'totalContinuousLoad', value });
  });

  it('T4-12: lists a string load as not saved', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { systemVoltage: 108, backupDuration: 8, totalContinuousLoad: '23.15' }, uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('loadProfile');
    expect(unmapped).toContainEqual({ key: 'totalContinuousLoad', value: '23.15' });
  });
});

describe('EBATT-544 range and EODV', () => {
  it('maps a stated range to temperatureRangeC, keeps the sizing basis and maps EODV', () => {
    const params = { ...ORACLE_EXTRACTION, ambientTemperatureMin: 15, ambientTemperatureMax: 30, endOfDischargeVpc: 1.85 };
    const { body, unmapped } = buildRequirementsFromExtraction({ params, uploadId: 'up-1' });
    expect(body?.values.temperatureRangeC).toEqual({ min: 15, max: 30 });
    expect(body?.values.sizingTemperatureC).toBe(15);
    expect(body?.values.endOfDischargeVpc).toBe(1.85);
    const keys = unmapped.map((u) => u.key);
    for (const k of ['ambientTemperatureMin', 'ambientTemperatureMax', 'endOfDischargeVpc']) expect(keys).not.toContain(k);
  });

  it('lists a half range as not saved, exactly once, and never completes it', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { systemVoltage: 108, ambientTemperatureMin: 15 }, uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('temperatureRangeC');
    expect(unmapped).toContainEqual({ key: 'ambientTemperatureMin', value: '15' });
    expect(unmapped.filter((u) => u.key === 'ambientTemperatureMin')).toHaveLength(1);
  });

  it('lists both keys of an inverted range as not saved', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { systemVoltage: 108, ambientTemperatureMin: 30, ambientTemperatureMax: 15 }, uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('temperatureRangeC');
    expect(unmapped).toContainEqual({ key: 'ambientTemperatureMin', value: '30' });
    expect(unmapped).toContainEqual({ key: 'ambientTemperatureMax', value: '15' });
  });

  it('lists an out-of-bounds end-of-discharge voltage as not saved', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { systemVoltage: 108, endOfDischargeVpc: 99.9 }, uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('endOfDischargeVpc');
    expect(unmapped).toContainEqual({ key: 'endOfDischargeVpc', value: '99.9' });
  });

  it('cites the min key\'s upload as the range source when it came from another upload', () => {
    const { body } = buildRequirementsFromExtraction({
      params: { ambientTemperatureMin: 15, ambientTemperatureMax: 30 },
      uploadId: 'up-1',
      sourceMap: { ambientTemperatureMin: { uploadId: 'up-2' } },
    });
    expect(body?.fieldSources).toEqual({ temperatureRangeC: 'spec:up-2' });
  });

  it('EBATT-778: lists acceptable chemistries as not saved and writes no chemistry', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { systemVoltage: 125, acceptableChemistries: ['VRLA', 'VLA', 'NiCd'] }, uploadId: 'u1',
    });
    expect(body?.values).not.toHaveProperty('chemistryPreference');
    expect(unmapped).toContainEqual({ key: 'acceptableChemistries', value: 'VRLA, VLA, NiCd' });
  });
});

describe('normaliseStandard', () => {
  it.each([
    ['IEEE 485-2020', 'IEEE-485'],
    ['IEEE Std 1375 (latest)', 'IEEE-1375'],
    ['EN 50272-2', 'EN-50272-2'],
  ])('T4-3: normalises %s to %s', (raw, code) => {
    expect(normaliseStandard(raw)).toBe(code);
  });

  it('T4-3: leaves IEC 62485-2 outside the standard codes', () => {
    expect(STANDARD_CODES as readonly string[]).not.toContain(normaliseStandard('IEC 62485-2'));
  });
});

describe('EBATT-962 duty-cycle profile', () => {
  const T1_SCHEDULE = '0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A';

  it('T4-13: flattens the T1 schedule into the three sequential steps', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { loadScheduleSummary: T1_SCHEDULE, systemVoltage: 108 }, uploadId: 'up-1',
    });
    const profile = body?.values.loadProfile;
    expect(profile?.presetId).toBeNull();
    expect(profile?.steps.map((s) => s.label)).toEqual(['0-1min', '1-479min', '479-480min']);
    expect(profile?.steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(profile?.steps[0].loadKw).toBeCloseTo(7.9002);
    expect(profile?.steps[1].loadKw).toBeCloseTo(2.5002);
    expect(profile?.steps[2].loadKw).toBeCloseTo(13.3002);
    expect(unmapped.map((u) => u.key)).not.toContain('loadScheduleSummary');
  });

  it('T4-14: cites the schedule upload as the loadProfile source', () => {
    const { body } = buildRequirementsFromExtraction({
      params: { loadScheduleSummary: T1_SCHEDULE, systemVoltage: 108 },
      uploadId: 'up-1',
      sourceMap: { loadScheduleSummary: { uploadId: 'up-2' } },
    });
    expect(body?.fieldSources?.loadProfile).toBe('spec:up-2');
  });

  it('T4-15: does not add the continuous fallback beside a schedule (no double count)', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: {
        loadScheduleSummary: T1_SCHEDULE, systemVoltage: 108, totalContinuousLoad: 23.15, backupDuration: 8,
      },
      uploadId: 'up-1',
    });
    const steps = body?.values.loadProfile?.steps ?? [];
    expect(steps).toHaveLength(3);
    expect(steps.map((s) => s.label)).not.toContain('Total continuous load');
    expect(unmapped.map((u) => u.key)).not.toContain('totalContinuousLoad');
  });

  it('T4-16: lists an invalid schedule as not saved instead of writing a profile', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { loadScheduleSummary: '0-480min: 0A', systemVoltage: 108, totalContinuousLoad: 23.15 },
      uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('loadProfile');
    expect(unmapped).toContainEqual({ key: 'loadScheduleSummary', value: '0-480min: 0A' });
    expect(unmapped).toContainEqual({ key: 'totalContinuousLoad', value: '23.15' });
  });

  it('T4-17: lists a leading-gap schedule as not saved and invents no step', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { loadScheduleSummary: '1-2min: 50A', systemVoltage: 108 }, uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('loadProfile');
    expect(unmapped).toContainEqual({ key: 'loadScheduleSummary', value: '1-2min: 50A' });
  });

  it('T4-18: lists a schedule without a voltage as not saved', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { loadScheduleSummary: T1_SCHEDULE }, uploadId: 'up-1',
    });
    expect(body).toBeNull();
    expect(unmapped).toContainEqual({ key: 'loadScheduleSummary', value: T1_SCHEDULE });
  });

  it('T4-19: buildDutyCycleProfile returns null for a schedule without a voltage or with a gap', () => {
    expect(buildDutyCycleProfile({ loadScheduleSummary: T1_SCHEDULE })).toBeNull();
    expect(buildDutyCycleProfile({ loadScheduleSummary: '1-2min: 50A', systemVoltage: 108 })).toBeNull();
  });
});

describe('EBATT-971 summary → duty-cycle profile', () => {
  const T1_971 = 'Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479';
  const T1_971_AMPS = 'Standing load, continuous, 23.15A, 480min; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479';
  const T1_971_WRAPPED = '0-1min: 2500W standing + 50A (10x5A) trip; 1-479min: 2500W standing; 479-480min: 2500W standing + 100A (10x10A) close';
  const LABELS_971 = ['Standing load + Breaker trip', 'Standing load', 'Standing load + Breaker close'];

  it('T4-20: flattens the T1 summary into the three sequential steps (watts)', () => {
    const profile = buildDutyCycleProfile({ loadSummary: T1_971, systemVoltage: 108 });
    expect(profile?.presetId).toBeNull();
    expect(profile?.steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(profile?.steps.map((s) => s.label)).toEqual(LABELS_971);
    expect(profile?.steps[0].loadKw).toBeCloseTo(7.9);
    expect(profile?.steps[1].loadKw).toBeCloseTo(2.5);
    expect(profile?.steps[2].loadKw).toBeCloseTo(13.3);
  });

  it('T4-21: an amps-denominated summary produces the same windows as the watts form', () => {
    const profile = buildDutyCycleProfile({ loadSummary: T1_971_AMPS, systemVoltage: 108 });
    expect(profile?.steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(profile?.steps.map((s) => s.label)).toEqual(LABELS_971);
    expect(profile?.steps[0].loadKw).toBeCloseTo(7.9002);
    expect(profile?.steps[1].loadKw).toBeCloseTo(2.5002);
    expect(profile?.steps[2].loadKw).toBeCloseTo(13.3002);
  });

  it('T4-22: the mapper saves the summary profile, not the one-step fallback', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { loadSummary: T1_971, totalContinuousLoad: 23.15, backupDuration: 8, systemVoltage: 108 },
      uploadId: 'up-1',
    });
    const steps = body?.values.loadProfile?.steps ?? [];
    expect(steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(steps.map((s) => s.label)).toEqual(LABELS_971);
    expect(steps[0].loadKw).toBeCloseTo(7.9);
    expect(steps[1].loadKw).toBeCloseTo(2.5);
    expect(steps[2].loadKw).toBeCloseTo(13.3);
    const keys = unmapped.map((u) => u.key);
    expect(keys).not.toContain('loadSummary');
    expect(keys).not.toContain('totalContinuousLoad');
    expect(steps.some((s) => s.label === 'Total continuous load')).toBe(false);
  });

  it('T4-23: cites the summary upload as the loadProfile source', () => {
    const { body } = buildRequirementsFromExtraction({
      params: { loadSummary: T1_971, totalContinuousLoad: 23.15, backupDuration: 8, systemVoltage: 108 },
      uploadId: 'up-1',
      sourceMap: { loadSummary: { uploadId: 'up-2' } },
    });
    expect(body?.fieldSources?.loadProfile).toBe('spec:up-2');
  });

  it('T4-24: a momentary entry without a start minute invents no position', () => {
    const summary = 'Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min';
    expect(buildDutyCycleProfile({ loadSummary: summary, systemVoltage: 108 })).toBeNull();
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: { loadSummary: summary, totalContinuousLoad: 23.15, backupDuration: 8, systemVoltage: 108 },
      uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('loadProfile');
    expect(unmapped.filter((u) => u.key === 'loadSummary')).toHaveLength(1);
    expect(unmapped.filter((u) => u.key === 'totalContinuousLoad')).toHaveLength(1);
  });

  it('T4-25: a usable period schedule wins over the summary', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: {
        loadScheduleSummary: '0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A',
        loadSummary: T1_971,
        systemVoltage: 108,
      },
      uploadId: 'up-1',
    });
    const steps = body?.values.loadProfile?.steps ?? [];
    expect(steps.map((s) => s.label)).toEqual(['0-1min', '1-479min', '479-480min']);
    expect(steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    const keys = unmapped.map((u) => u.key);
    expect(keys).not.toContain('loadScheduleSummary');
    expect(keys).not.toContain('loadSummary');
  });

  it('T4-26: an unreadable schedule beside the summary falls back to the summary (A1)', () => {
    const { body, unmapped } = buildRequirementsFromExtraction({
      params: {
        loadSummary: T1_971,
        loadScheduleSummary: T1_971_WRAPPED,
        totalContinuousLoad: 23.15,
        backupDuration: 8,
        systemVoltage: 108,
      },
      uploadId: 'up-1',
      sourceMap: { loadSummary: { uploadId: 'up-9' } },
    });
    const steps = body?.values.loadProfile?.steps ?? [];
    expect(steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(steps[0].loadKw).toBeCloseTo(7.9);
    expect(steps[1].loadKw).toBeCloseTo(2.5);
    expect(steps[2].loadKw).toBeCloseTo(13.3);
    const keys = unmapped.map((u) => u.key);
    for (const k of ['loadSummary', 'loadScheduleSummary', 'totalContinuousLoad']) expect(keys).not.toContain(k);
    expect(body?.fieldSources?.loadProfile).toBe('spec:up-9');
  });

  it('T4-27: a standing load with no duration saves no profile and no lone trip', () => {
    const summary = 'Standing load, continuous, 2500 W; Breaker trip, momentary, 50A, 1min, 0';
    expect(buildDutyCycleProfile({ loadSummary: summary, systemVoltage: 108 })).toBeNull();
    const { body } = buildRequirementsFromExtraction({
      params: { loadSummary: summary, systemVoltage: 108 }, uploadId: 'up-1',
    });
    expect(body?.values).not.toHaveProperty('loadProfile');
  });
});
