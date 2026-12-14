/**
 * Tests for parseLoadSchedule (EBATT-249, Sprint 1) — the 8 spec test cases
 * plus the zero/negative-duration period skip rule. Fixtures use the
 * extraction schema's own documented examples (extraction-schemas.ts:21,62).
 */
import { describe, it, expect } from 'vitest';
import { parseLoadSchedule } from '@/lib/project-documents/load-bridge';

const step = (
  durationMinutes: number,
  loadKw: number,
  label: string,
  extra: { startMinute?: number; kind?: 'continuous' | 'non_continuous' | 'momentary' } = {},
) =>
  ({ durationMinutes, loadKw, label, source: 'extracted', ...extra }) as const;

describe('parseLoadSchedule — loadScheduleSummary period format', () => {
  it('1. parses periods with voltage: kW = A·V/1000, duration = end - start', () => {
    expect(parseLoadSchedule('0-1min: 350A; 1-60min: 150A', 125)).toEqual({
      status: 'ok',
      skippedCount: 0,
      steps: [
        step(1, 43.75, '0-1min', { startMinute: 0 }),
        step(59, 18.75, '1-60min', { startMinute: 1 }),
      ],
    });
  });

  it('2. returns needsVoltage with ampsOnlyCount when voltage is null', () => {
    expect(parseLoadSchedule('0-1min: 350A; 1-60min: 150A', null)).toEqual({
      status: 'needsVoltage',
      steps: [],
      ampsOnlyCount: 2,
      skippedCount: 0,
    });
  });

  it('skips zero/negative-duration periods (end <= start), never emits a 0-duration step', () => {
    expect(parseLoadSchedule('5-5min: 100A; 10-3min: 50A; 0-1min: 350A', 125)).toEqual({
      status: 'ok',
      skippedCount: 2,
      steps: [step(1, 43.75, '0-1min', { startMinute: 0 })],
      skipped: [
        { entry: '5-5min: 100A', reason: 'invalid_period' },
        { entry: '10-3min: 50A', reason: 'invalid_period' },
      ],
    });
  });

  it('T-981-10: a period with end > start and zero amps is zero_or_negative, not invalid_period', () => {
    expect(parseLoadSchedule('0-5min: 0A', 125)).toEqual({
      status: 'ok',
      steps: [],
      skippedCount: 1,
      skipped: [{ entry: '0-5min: 0A', reason: 'zero_or_negative' }],
    });
  });

  it('records every period’s absolute start minute (T1 duty cycle)', () => {
    expect(parseLoadSchedule('0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A', 108)).toEqual({
      status: 'ok',
      skippedCount: 0,
      steps: [
        step(1, (73.15 * 108) / 1000, '0-1min', { startMinute: 0 }),
        step(478, (23.15 * 108) / 1000, '1-479min', { startMinute: 1 }),
        step(1, (123.15 * 108) / 1000, '479-480min', { startMinute: 479 }),
      ],
    });
  });
});

describe('parseLoadSchedule — loadSummary name/type/rating format', () => {
  it('3. resolves W and kW ratings without voltage', () => {
    expect(
      parseLoadSchedule('Inverter, continuous, 4kW, 60min; Lighting, continuous, 500W, 30min', null),
    ).toEqual({
      status: 'ok',
      skippedCount: 0,
      steps: [
        step(60, 4, 'Inverter', { kind: 'continuous' }),
        step(30, 0.5, 'Lighting', { kind: 'continuous' }),
      ],
    });
  });

  it('4. counts an amps entry in ampsOnlyCount when voltage is null', () => {
    expect(parseLoadSchedule('CB tripping, momentary, 200A, 0.1min', null)).toEqual({
      status: 'needsVoltage',
      steps: [],
      ampsOnlyCount: 1,
      skippedCount: 0,
    });
  });

  it('5. mixed watts + amps with null voltage: watt steps present AND needsVoltage', () => {
    expect(
      parseLoadSchedule('Inverter, continuous, 4kW, 60min; CB tripping, momentary, 200A, 0.1min', null),
    ).toEqual({
      status: 'needsVoltage',
      steps: [step(60, 4, 'Inverter', { kind: 'continuous' })],
      ampsOnlyCount: 1,
      skippedCount: 0,
    });
  });

  it('T-981-8: mixed entries yield the parsed step and each skip with its reason', () => {
    expect(
      parseLoadSchedule(
        'Standing load, continuous, 2500W, 8h; CT, continuous, 5A; UPS, continuous, 5kVA, 60min',
        110,
      ),
    ).toEqual({
      status: 'ok',
      skippedCount: 2,
      steps: [step(480, 2.5, 'Standing load', { kind: 'continuous' })],
      skipped: [
        { entry: 'CT, continuous, 5A', reason: 'no_duration' },
        { entry: 'UPS, continuous, 5kVA, 60min', reason: 'unparseable' },
      ],
    });
  });

  it('keeps a stated start minute and the entry kind', () => {
    expect(
      parseLoadSchedule(
        'CB tripping, momentary, 50A, 1min, 0; Standing load, continuous, 2500W, 480min',
        108,
      ),
    ).toEqual({
      status: 'ok',
      skippedCount: 0,
      steps: [
        step(1, 5.4, 'CB tripping', { startMinute: 0, kind: 'momentary' }),
        step(480, 2.5, 'Standing load', { kind: 'continuous' }),
      ],
    });
  });

  it.each(['later', '-1', '1.5.2'])(
    'skips an entry whose 5th start-minute token is malformed (%s), inventing nothing',
    (token) => {
      expect(parseLoadSchedule(`CB tripping, momentary, 50A, 1min, ${token}`, 108)).toEqual({
        status: 'ok',
        steps: [],
        skippedCount: 1,
        skipped: [{ entry: `CB tripping, momentary, 50A, 1min, ${token}`, reason: 'invalid_start' }],
      });
    },
  );

  it('7. skips a duration-less entry (the canonical schema example), no invented duration', () => {
    expect(parseLoadSchedule('Protection relays, continuous, 5A', 125)).toEqual({
      status: 'ok',
      steps: [],
      skippedCount: 1,
      skipped: [{ entry: 'Protection relays, continuous, 5A', reason: 'no_duration' }],
    });
  });

  it('8. mixed parseable + duration-less: ok with parsed steps and skippedCount', () => {
    expect(
      parseLoadSchedule('Protection relays, continuous, 5A; CB tripping, momentary, 200A, 0.1min', 125),
    ).toEqual({
      status: 'ok',
      skippedCount: 1,
      steps: [step(0.1, 25, 'CB tripping', { kind: 'momentary' })],
      skipped: [{ entry: 'Protection relays, continuous, 5A', reason: 'no_duration' }],
    });
  });
});

describe('parseLoadSchedule — duration spellings (EBATT-BUGFIX-3272)', () => {
  it.each([
    ['1min', 1],
    ['1 min', 1],
    ['1 minute', 1],
    ['1 minutes', 1],
    ['8 h', 480],
    ['8 hr', 480],
    ['8 hours', 480],
    ['30 s', 0.5],
  ])('should parse the duration %s as %d minutes', (duration, minutes) => {
    const result = parseLoadSchedule(`Heater, continuous, 500W, ${duration}`, 125);
    if (result.status !== 'ok') throw new Error(`expected ok, got ${result.status}`);
    expect(result.steps[0].durationMinutes).toBe(minutes);
  });

  it('should give run 2 the same skippedCount whether the model writes 1min or 1 min', () => {
    const withTight = 'Standing load (protection/control/comms), continuous, 2500 W; Breaker trip (10 breakers x 5A), momentary, 50A, 1min; Breaker close (10 breakers x 10A), momentary, 100A, 1min';
    const withSpaced = withTight.replace(/, 1min/g, ', 1 min');
    const a = parseLoadSchedule(withTight, 108);
    const b = parseLoadSchedule(withSpaced, 108);
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected ok on both runs');
    expect(a.skippedCount).toBe(1);
    expect(b.skippedCount).toBe(1);
    expect(a.skippedCount).toBe(b.skippedCount);
  });
});

describe('parseLoadSchedule — empty and garbage input', () => {
  it('6a. empty, whitespace-only and separator-only input → empty', () => {
    expect(parseLoadSchedule('', 125)).toEqual({ status: 'empty' });
    expect(parseLoadSchedule('   \n\t ', null)).toEqual({ status: 'empty' });
    expect(parseLoadSchedule(' ; ; ;', 125)).toEqual({ status: 'empty' });
  });

  it('6b. all-garbage entries → ok with empty steps and skippedCount > 0', () => {
    expect(parseLoadSchedule('hello world; ### not a load ###', 125)).toEqual({
      status: 'ok',
      steps: [],
      skippedCount: 2,
      skipped: [
        { entry: 'hello world', reason: 'unparseable' },
        { entry: '### not a load ###', reason: 'unparseable' },
      ],
    });
  });

  it('skips unknown rating units, zero ratings and empty names without guessing', () => {
    expect(
      parseLoadSchedule(
        'UPS, continuous, 5kVA, 60min; Heater, continuous, 0kW, 60min; , continuous, 2kW, 60min',
        125,
      ),
    ).toEqual({
      status: 'ok',
      steps: [],
      skippedCount: 3,
      skipped: [
        { entry: 'UPS, continuous, 5kVA, 60min', reason: 'unparseable' },
        { entry: 'Heater, continuous, 0kW, 60min', reason: 'zero_or_negative' },
        { entry: ', continuous, 2kW, 60min', reason: 'unparseable' },
      ],
    });
  });
});
