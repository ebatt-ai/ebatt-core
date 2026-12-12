/**
 * EBATT-546 (#1132): openDcConfiguratorForm maps a project record to the DC
 * system configurator's voltage, temperature, design margin and load rows.
 */
import { describe, it, expect } from 'vitest';
import { openDcConfiguratorForm } from '@/lib/project-context/calculator-hydrate';
import type { ProjectContext, SizingInputs } from '@/lib/project-context/types';

/** Only the fields the helper reads; a partial record also exercises the never-throws contract. */
const project = (fields: Partial<ProjectContext>): ProjectContext =>
  ({ id: 'p1', name: 'ZR-108', ...fields }) as ProjectContext;
const sizing = (s: Partial<SizingInputs>): SizingInputs => ({
  agingFactor: null, endOfDischargeVpc: null, designMarginFactor: null,
  designLifeYears: null, sizingTemperatureC: null, ...s,
});
/** The #1141 seed's values (scripts/seed-zero-reentry-e2e.ts:32-49) plus a D8 margin. */
const STEPS = [
  { durationMinutes: 1, loadKw: 7.9, label: 'Standing + breaker trip' },
  { durationMinutes: 478, loadKw: 2.5, label: 'Standing load' },
  { durationMinutes: 1, loadKw: 13.3, label: 'Standing + breaker close' },
];
const ZR_108 = project({
  systemVoltageV: 108,
  temperatureRangeC: { min: 15, max: 30 },
  loadProfile: { presetId: null, steps: STEPS },
  sizingInputs: sizing({ designMarginFactor: 1.15 }),
});
const EMPTY_OPEN = { patch: {}, fields: [], voltageFrom: null, temperatureFrom: null, marginFromIeee485: false };
const OTHER_FIELDS = ['nominalBatteryVoltage', 'batteryTemperatureDegreesC', 'designMarginPercent'];
const MINUTES_PER_HOUR = 60;
const WATTS_PER_KW = 1000;

describe('openDcConfiguratorForm — no held values', () => {
  it('should return an empty open state for a null project', () => {
    expect(openDcConfiguratorForm(null)).toEqual(EMPTY_OPEN);
  });

  it('should return an empty open state for a project holding none of the four fields', () => {
    expect(openDcConfiguratorForm(project({}))).toEqual(EMPTY_OPEN);
  });
});

describe('openDcConfiguratorForm — ZR-108 audit project', () => {
  it('should pre-fill 108 V, 15 °C, 15 % and three rows with the 478-minute row continuous', () => {
    const open = openDcConfiguratorForm(ZR_108);
    expect(open.patch).toEqual({
      nominalBatteryVoltage: 108,
      batteryTemperatureDegreesC: 15,
      designMarginPercent: 15,
      loads: [
        { id: 1, isContinuous: false, powerWatts: 7900, durationMinutes: 1 },
        { id: 2, isContinuous: true, powerWatts: 2500, durationMinutes: 478 },
        { id: 3, isContinuous: false, powerWatts: 13300, durationMinutes: 1 },
      ],
    });
    expect(open.fields).toEqual(['nominalBatteryVoltage', 'batteryTemperatureDegreesC', 'designMarginPercent', 'loads']);
    expect(open.voltageFrom).toBeNull();
    expect(open.temperatureFrom).toBeNull();
    expect(open.marginFromIeee485).toBe(false);
  });

  it('should preserve the project step energy of 20 270 Wh in the pre-filled rows', () => {
    const rows = openDcConfiguratorForm(ZR_108).patch.loads ?? [];
    const rowWh = rows.reduce((sum, r) => sum + (Number(r.powerWatts) * Number(r.durationMinutes)) / MINUTES_PER_HOUR, 0);
    const stepWh = STEPS.reduce((sum, s) => sum + (s.loadKw * WATTS_PER_KW * s.durationMinutes) / MINUTES_PER_HOUR, 0);
    expect(rowWh).toBeCloseTo(20270, 9);
    expect(stepWh).toBeCloseTo(20270, 9);
  });
});

describe('openDcConfiguratorForm — continuous row', () => {
  it('should mark only the earliest of two equally long steps as continuous', () => {
    const open = openDcConfiguratorForm(project({
      loadProfile: {
        presetId: null,
        steps: [
          { durationMinutes: 60, loadKw: 1, label: 'a' },
          { durationMinutes: 60, loadKw: 2, label: 'b' },
          { durationMinutes: 30, loadKw: 3, label: 'c' },
        ],
      },
    }));
    const continuous = (open.patch.loads ?? []).filter((r) => r.isContinuous);
    expect(continuous).toHaveLength(1);
    expect(continuous[0].id).toBe(1);
  });
});

describe('openDcConfiguratorForm — voltage (D-2)', () => {
  it.each([
    [110, 108, 110],
    [125, 108, 125],
    [12, 24, 12],
    [36, 24, 36],
    [48, 48, null],
  ])('should snap a %d V project to %d V and record voltageFrom %s', (held, catalog, from) => {
    const open = openDcConfiguratorForm(project({ systemVoltageV: held }));
    expect(open.patch.nominalBatteryVoltage).toBe(catalog);
    expect(open.voltageFrom).toBe(from);
    expect(open.fields).toEqual(['nominalBatteryVoltage']);
  });

  it.each([null, 0])('should leave the voltage unset when systemVoltageV is %s', (held) => {
    const open = openDcConfiguratorForm(project({ systemVoltageV: held }));
    expect(open.patch).not.toHaveProperty('nominalBatteryVoltage');
    expect(open.fields).not.toContain('nominalBatteryVoltage');
    expect(open.voltageFrom).toBeNull();
  });
});

describe('openDcConfiguratorForm — temperature (D-3)', () => {
  it.each([
    ['D8 sizing 20 wins over range min 15', 20, 15, 20, null],
    ['range min 15 when D8 sizing is null', null, 15, 15, null],
    ['D8 sizing 17 rounded down to 15', 17, undefined, 15, 17],
    ['range min -20 floored at -5', null, -20, -5, -20],
    ['range min 40 rounded down to 35', null, 40, 35, 40],
  ])('should select %s', (_label, sizingC, minC, tabulated, from) => {
    const open = openDcConfiguratorForm(project({
      sizingInputs: sizing({ sizingTemperatureC: sizingC }),
      temperatureRangeC: minC === undefined ? null : { min: minC, max: 45 },
    }));
    expect(open.patch.batteryTemperatureDegreesC).toBe(tabulated);
    expect(open.temperatureFrom).toBe(from);
    expect(open.fields).toEqual(['batteryTemperatureDegreesC']);
  });

  it('should leave the temperature unset when neither a D8 basis nor a range is held', () => {
    const open = openDcConfiguratorForm(project({ sizingInputs: sizing({}), temperatureRangeC: null }));
    expect(open.patch).not.toHaveProperty('batteryTemperatureDegreesC');
    expect(open.fields).not.toContain('batteryTemperatureDegreesC');
    expect(open.temperatureFrom).toBeNull();
  });
});

describe('openDcConfiguratorForm — design margin (D-4)', () => {
  it.each([
    ['D8 1.25', 1.25, null, 25, false],
    ['the IEEE 485 result 1.2 when D8 is null', null, { designMargin: 1.2 }, 20, true],
    ['D8 1.1 over the IEEE 485 result 1.3', 1.1, { designMargin: 1.3 }, 10, false],
  ])('should take %s', (_label, d8, ieee, percent, fromIeee) => {
    const open = openDcConfiguratorForm(project({
      sizingInputs: sizing({ designMarginFactor: d8 }),
      ieee485Result: ieee,
    }));
    expect(open.patch.designMarginPercent).toBe(percent);
    expect(open.marginFromIeee485).toBe(fromIeee);
    expect(open.fields).toEqual(['designMarginPercent']);
  });

  it('should convert a D8 factor of 1.15 to exactly 15 with no float noise', () => {
    const open = openDcConfiguratorForm(project({ sizingInputs: sizing({ designMarginFactor: 1.15 }) }));
    expect(open.patch.designMarginPercent).toBe(15);
  });

  it.each([
    ['designMargin 0.9', { designMargin: 0.9 }],
    ['designMargin 2.5', { designMargin: 2.5 }],
    ['designMargin as the string 1.2', { designMargin: '1.2' }],
    ['designMargin NaN', { designMargin: Number.NaN }],
    ['a null IEEE 485 result', null],
  ])('should leave the margin unset for %s with no D8 margin', (_label, ieee) => {
    const open = openDcConfiguratorForm(project({ sizingInputs: sizing({}), ieee485Result: ieee }));
    expect(open.patch).not.toHaveProperty('designMarginPercent');
    expect(open.fields).not.toContain('designMarginPercent');
    expect(open.marginFromIeee485).toBe(false);
  });
});

describe('openDcConfiguratorForm — loads not pre-filled (D-5)', () => {
  const withSteps = (steps: ProjectContext['loadProfile']['steps']): ProjectContext =>
    ({ ...ZR_108, loadProfile: { presetId: null, steps } });

  it.each([
    ['no steps', withSteps([])],
    ['51 steps, over the form limit of 50', withSteps(
      Array.from({ length: 51 }, (_, i) => ({ durationMinutes: 1, loadKw: 1, label: `s${i}` })),
    )],
    ['a 20 MW step, over the 10 MW row bound', withSteps([{ durationMinutes: 1, loadKw: 20_000, label: 'big' }])],
    ['a legacy record with no load profile', { ...ZR_108, loadProfile: undefined } as unknown as ProjectContext],
  ])('should keep the default rows for %s while pre-filling the other fields', (_label, held) => {
    let open: ReturnType<typeof openDcConfiguratorForm> | undefined;
    expect(() => { open = openDcConfiguratorForm(held); }).not.toThrow();
    expect(open?.patch.loads).toBeUndefined();
    expect(open?.fields).toEqual(OTHER_FIELDS);
  });
});

describe('openDcConfiguratorForm — backup-time load duration (EBATT-554 D-5)', () => {
  const withBackup = (steps: ProjectContext['loadProfile']['steps'], backupTimeMinutes: number): ProjectContext =>
    ({ ...ZR_108, loadProfile: { presetId: null, steps }, backupTimeMinutes }) as ProjectContext;
  const BACKUP_ROW = [{ id: 1, isContinuous: true, powerWatts: '', durationMinutes: 480 }];

  it('should open the continuous row at the backup time with a blank power when the project holds no steps', () => {
    const open = openDcConfiguratorForm(withBackup([], 480));
    expect(open.patch.loads).toEqual(BACKUP_ROW);
    expect(open.fields).toEqual([...OTHER_FIELDS, 'loadDuration']);
  });

  it('should pre-fill the rows from the steps and ignore the backup time when steps are held', () => {
    const open = openDcConfiguratorForm(withBackup(STEPS, 480));
    expect(open.fields.at(-1)).toBe('loads');
    expect(open.fields).not.toContain('loadDuration');
    expect(open.patch.loads).toHaveLength(3);
    expect(open.patch.loads?.[1].durationMinutes).toBe(478);
  });

  it('should keep the default rows when the held steps are unusable, not fall back to the backup time', () => {
    const steps = Array.from({ length: 51 }, (_, i) => ({ durationMinutes: 1, loadKw: 1, label: `s${i}` }));
    const open = openDcConfiguratorForm(withBackup(steps, 480));
    expect(open.patch.loads).toBeUndefined();
    expect(open.fields).toEqual(OTHER_FIELDS);
  });

  it('should keep the default rows when the backup time is over the 99,999-minute row bound', () => {
    const open = openDcConfiguratorForm(withBackup([], 100_000));
    expect(open.patch.loads).toBeUndefined();
    expect(open.fields).toEqual(OTHER_FIELDS);
  });

  it('should open the backup-time row for a legacy record with no load profile', () => {
    const legacy = { ...ZR_108, loadProfile: undefined, backupTimeMinutes: 480 } as unknown as ProjectContext;
    const open = openDcConfiguratorForm(legacy);
    expect(open.patch.loads).toEqual(BACKUP_ROW);
    expect(open.fields).toEqual([...OTHER_FIELDS, 'loadDuration']);
  });
});
